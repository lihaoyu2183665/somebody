const express = require('express');
const { pool, normalizeRows, normalizeRow, toDbDatetime, DATETIME_COLUMNS } = require('../db');
const policy = require('../policy');
const { requireActive } = require('../auth');
const seccheck = require('../seccheck');
const achievements = require('../achievements');
const capacity = require('../capacity');

const router = express.Router();

// 各表需要内容安全检测的用户生成文本字段（只检测用户可自由输入的展示型内容）。
// 不含：owner_name/联系人/身份证/电话等实名隐私字段（这些是结构化信息且需入库留档，
// 交给审核流程而非内容安全；对它们做微信检测没有意义且可能误伤真实姓名）。
const UGC_TEXT_FIELDS = {
    members: ['display_name'],
    carpool_posts: ['title', 'itinerary', 'fee_rule', 'resort', 'depart_place', 'return_place', 'contact'],
    carpool_signups: ['note', 'contact'],
    coaches: ['name', 'title', 'bio', 'specialties', 'certificates', 'resort', 'contact'],
    gear_items: ['title', 'description', 'trade_place', 'contact'],
    trip_activities: ['title', 'resort', 'depart_place', 'note'],
    trip_orders: ['note'],
};

// 对待写入的 payload 做文本安全检测。返回 null 表示通过；返回错误文案表示命中违规需拦截。
// 逐字段检测，只拦截明确 risky 的字段；接口异常一律放行（见 seccheck.fail-open）。
async function scanTextFields(table, payload, openid) {
    const fields = UGC_TEXT_FIELDS[table] || [];
    for (const key of fields) {
        const value = payload[key];
        if (typeof value !== 'string' || !value.trim()) continue;
        const result = await seccheck.checkText(value, openid, 2);
        if (result.checked && !result.pass) {
            return `「${key}」包含不符合规范的内容，请修改后重试`;
        }
    }
    return null;
}

// 允许通过通用接口访问的表白名单（防止任意表读写）。
const ALLOWED_TABLES = [
    'members', 'carpool_posts', 'carpool_signups', 'carpool_signup_contacts',
    'coaches', 'coach_slots', 'coach_bookings', 'gear_items',
    'trip_activities', 'trip_price_options', 'trip_orders', 'ski_resorts',
];
const SAFE_COLUMNS = /^[a-zA-Z_][a-zA-Z0-9_]*$/;

function ok(data) { return { data, error: null }; }
function fail(message) { return { data: null, error: { message } }; }

// 返程时间不得早于出发时间：活动与滑雪同行招募共用 depart_time / return_time，
// 防止绕过前端直接调通用接口写入时间倒挂的数据。
function validateReturnTime(table, payload, existing) {
    if (table !== 'trip_activities' && table !== 'carpool_posts') return null;
    const depart = payload.depart_time !== undefined ? payload.depart_time : (existing && existing.depart_time);
    const back = payload.return_time !== undefined ? payload.return_time : (existing && existing.return_time);
    if (!depart || !back) return null;
    const norm = value => String(value).replace('T', ' ').slice(0, 16);
    return norm(back) < norm(depart) ? '返程时间不能早于出发时间' : null;
}

// 雪票等活动「报名人需填写信息」配置：仅管理员可写，最多 15 项，key/label 合法去重。
function normalizeSignupFields(value) {
    if (value === null || value === undefined || value === '') return '';
    let list = value;
    if (typeof value === 'string') {
        try { list = JSON.parse(value); } catch (e) { return ''; }
    }
    if (!Array.isArray(list)) return '';
    const seen = new Set();
    const clean = [];
    for (const item of list) {
        if (!item || typeof item !== 'object') continue;
        const key = String(item.key || '').trim();
        const label = String(item.label || '').trim().slice(0, 30);
        if (!/^[a-z][a-z0-9_]{0,31}$/.test(key) || !label || seen.has(key)) continue;
        seen.add(key);
        clean.push({ key, label });
        if (clean.length >= 15) break;
    }
    return JSON.stringify(clean);
}

// 下单兜底校验：活动配置的报名字段必须全部有值；顺带把实名四要素回填订单兼容列。
async function validateOrderSignupFields(tripId, payload) {
    if (!tripId) return null;
    const [rows] = await pool.execute('SELECT signup_fields FROM trip_activities WHERE id = ? LIMIT 1', [tripId]);
    const normalized = normalizeSignupFields(rows[0] && rows[0].signup_fields);
    if (!normalized || normalized === '[]') return null;
    const config = JSON.parse(normalized);
    let snapshot = payload.signup_fields_json;
    if (typeof snapshot === 'string') {
        try { snapshot = JSON.parse(snapshot); } catch (e) { snapshot = []; }
    }
    if (!Array.isArray(snapshot) || !snapshot.length) return '请补全活动要求的报名信息后提交';
    // 兼容单人扁平快照与多人「每人一个快照」的嵌套结构；每个报名人都必须补齐配置字段。
    const people = Array.isArray(snapshot[0]) ? snapshot : [snapshot];
    const orderColumnMap = {
        real_name: 'participant_name',
        id_card_no: 'participant_id_card',
        phone: 'participant_phone',
        gender: 'participant_gender',
    };
    for (let i = 0; i < people.length; i++) {
        if (!Array.isArray(people[i])) return '请补全活动要求的报名信息后提交';
        const byKey = {};
        people[i].forEach(item => {
            if (item && item.key) {
                byKey[item.key] = String(item.value === undefined || item.value === null ? '' : item.value).trim();
            }
        });
        const missing = config.filter(item => !byKey[item.key]);
        if (missing.length) {
            const prefix = people.length > 1 ? `报名人员 ${i + 1}：` : '';
            return `${prefix}请补全：${missing.map(item => item.label).join('、')}`;
        }
        if (i === 0) {
            Object.keys(orderColumnMap).forEach(key => {
                if (byKey[key] && !payload[orderColumnMap[key]]) payload[orderColumnMap[key]] = byKey[key];
            });
        }
    }
    return null;
}

// 活动分类置顶：每个分类（俱乐部参团 / 户外 / 青少年儿童 / 雪票）最多只允许一个置顶活动。
// 老数据 category 为空时归入 club，查询范围需一并覆盖，避免同一分类出现两个置顶。
function normalizePinned(value) {
    return value === 1 || value === true || value === '1' || value === 'true' ? 1 : 0;
}
function normalizeActivityCategory(value) {
    return String(value || '').trim() || 'club';
}
async function enforcePinnedUnique(table, payload, existing) {
    if (table !== 'trip_activities' || !Object.prototype.hasOwnProperty.call(payload, 'pinned')) return;
    const pinned = normalizePinned(payload.pinned);
    payload.pinned = pinned;
    if (!pinned) return;
    const category = normalizeActivityCategory(
        payload.category !== undefined ? payload.category : (existing && existing.category)
    );
    const excludeId = (existing && existing.id) || 0;
    if (category === 'club') {
        await pool.execute(
            "UPDATE trip_activities SET pinned = 0 WHERE pinned <> 0 AND (category = 'club' OR category IS NULL OR category = '') AND id <> ?",
            [excludeId],
        );
    } else {
        await pool.execute(
            'UPDATE trip_activities SET pinned = 0 WHERE pinned <> 0 AND category = ? AND id <> ?',
            [category, excludeId],
        );
    }
}

// 教练头像统一取会员档案头像：教练资料表里的 avatar 可能与会员头像不同步，
// 读取教练数据时按 owner_id 关联 members.avatar 覆盖，前端展示的就是会员真实头像；
// 会员没有头像则置空，头像墙/列表回退到昵称首字。写库仍落在 members.avatar，教练端不单独改头像。
async function syncCoachAvatars(rows) {
    if (!rows || !rows.length) return rows;
    const ownerIds = Array.from(new Set(rows.map(r => r.owner_id).filter(Boolean)));
    if (!ownerIds.length) return rows;
    const placeholders = ownerIds.map(() => '?').join(',');
    const [members] = await pool.execute(
        `SELECT owner_id, avatar, active_frame, role, status FROM members WHERE owner_id IN (${placeholders})`,
        ownerIds,
    );
    const avatarByOwner = {};
    const frameByOwner = {};
    members.forEach(m => {
        avatarByOwner[m.owner_id] = m.avatar || '';
        frameByOwner[m.owner_id] = achievements.effectiveFrame(m.active_frame, m.role, m.status);
    });
    rows.forEach(r => {
        r.avatar = avatarByOwner[r.owner_id] || '';
        r.activeFrame = frameByOwner[r.owner_id] || '';
    });
    return rows;
}

// 内容列表/详情实时附带发布者头像、昵称与头像框（只投影展示型字段，不含实名/证件/手机）。
// 覆盖活动、滑雪同行招募与二手装备：按 owner_id 批量查 members，避免 N+1；
// 前端据此展示发布者真实头像与昵称，管理员再按需单独调 members 接口查看完整档案。
// 仅拼车单条详情（withPhone=true）额外附带发布者性别与手机号，供点击头像弹层展示三项。
async function attachOwnerProfiles(rows, table, withPhone) {
    if (!rows || !rows.length) return rows;
    const ownerIds = Array.from(new Set(rows.map(r => r.owner_id).filter(Boolean)));
    if (!ownerIds.length) return rows;
    const placeholders = ownerIds.map(() => '?').join(',');
    const [members] = await pool.execute(
        `SELECT owner_id, display_name, owner_name, avatar, active_frame, role, status, gender, phone
         FROM members WHERE owner_id IN (${placeholders})`,
        ownerIds,
    );
    const byOwner = {};
    (members || []).forEach(m => {
        byOwner[m.owner_id] = {
            ownerDisplayName: m.display_name || m.owner_name || '雪友',
            ownerAvatar: m.avatar || '',
            ownerFrame: achievements.effectiveFrame(m.active_frame, m.role, m.status) || '',
            ownerGender: m.gender === 'male' || m.gender === 'female' ? m.gender : '',
            ownerPhone: m.phone || '',
        };
    });
    rows.forEach(r => {
        const info = byOwner[r.owner_id] || {};
        r.ownerDisplayName = info.ownerDisplayName || r.owner_name || '雪友';
        r.ownerAvatar = info.ownerAvatar || '';
        r.ownerFrame = info.ownerFrame || '';
        if (withPhone && table === 'carpool_posts') {
            r.ownerGender = info.ownerGender || '';
            r.ownerPhone = info.ownerPhone || '';
        }
    });
    return rows;
}

// 活动列表/详情附带报名人数，供卡片人数进度条展示。
// 统计口径与 capacity.enrollment / 详情页完全一致：按 trip_orders 的 quantity 求和（建单即占位），
// capacity<=0 视为不限由前端处理；只返回数字，不泄露任何报名人隐私；批量查询避免 N+1。
async function syncTripEnrollment(rows) {
    if (!rows || !rows.length) return rows;
    const ids = Array.from(new Set(rows.map(r => r.id).filter(v => v !== undefined && v !== null)));
    if (!ids.length) return rows;
    const placeholders = ids.map(() => '?').join(',');
    const [counts] = await pool.execute(
        `SELECT trip_id, COALESCE(SUM(quantity),0) AS enrolled
         FROM trip_orders WHERE trip_id IN (${placeholders}) GROUP BY trip_id`,
        ids,
    );
    const enrolledByTrip = {};
    counts.forEach(c => { enrolledByTrip[c.trip_id] = Number(c.enrolled) || 0; });
    rows.forEach(r => { r.enrolled = enrolledByTrip[r.id] || 0; });
    return rows;
}

// 滑雪同行招募列表/详情附带报名人数，供卡片人数进度条展示。
// 统计口径与详情页头像墙 totalPeople 完全一致：每条报名的 seats 至少算 1 人后求和；
// 只返回数字，不泄露任何报名人隐私；批量查询避免 N+1。
async function syncCarpoolEnrollment(rows) {
    if (!rows || !rows.length) return rows;
    const ids = Array.from(new Set(rows.map(r => r.id).filter(v => v !== undefined && v !== null)));
    if (!ids.length) return rows;
    const placeholders = ids.map(() => '?').join(',');
    const [counts] = await pool.execute(
        `SELECT post_id, COALESCE(SUM(GREATEST(1, COALESCE(seats, 0))),0) AS enrolled
         FROM carpool_signups WHERE post_id IN (${placeholders}) GROUP BY post_id`,
        ids,
    );
    const enrolledByPost = {};
    counts.forEach(c => { enrolledByPost[c.post_id] = Number(c.enrolled) || 0; });
    rows.forEach(r => { r.enrolled = enrolledByPost[r.id] || 0; });
    return rows;
}

// 拼车报名详情关联信息：按 post_id 查询其所属滑雪同行招募活动。
// 只返回展示型字段（标题/雪场/出发返回/名额/费用/联系等），不返回发布者实名、证件、手机。
// 批量查询避免 N+1；管理员后台专用，前端公开接口不调用。
async function attachRelatedCarpoolPosts(rows) {
    if (!rows || !rows.length) return rows;
    const postIds = Array.from(new Set(rows.map(r => r.post_id).filter(v => v !== undefined && v !== null && v !== '')));
    if (!postIds.length) return rows;
    const placeholders = postIds.map(() => '?').join(',');
    const [posts] = await pool.execute(
        `SELECT id, title, owner_id, owner_name, kind, resort, depart_place, depart_time,
                return_place, return_time, seats, contact, transport, fee_rule,
                itinerary, review_status, created_at
         FROM carpool_posts WHERE id IN (${placeholders})`,
        postIds,
    );
    const byId = {};
    (posts || []).forEach(p => {
        byId[p.id] = {
            id: p.id,
            title: p.title || '',
            ownerId: p.owner_id || '',
            ownerName: p.owner_name || '',
            kind: p.kind || '',
            resort: p.resort || '',
            departPlace: p.depart_place || '',
            departTime: p.depart_time || '',
            returnPlace: p.return_place || '',
            returnTime: p.return_time || '',
            seats: p.seats,
            contact: p.contact || '',
            transport: p.transport || '',
            feeRule: p.fee_rule || '',
            itinerary: p.itinerary || '',
            reviewStatus: p.review_status || '',
            createdAt: p.created_at || '',
        };
    });
    rows.forEach(r => { r.relatedPost = byId[r.post_id] || null; });
    return rows;
}

// 把前端 filters 数组转成 SQL，列名白名单校验防注入。
function buildFilters(filters) {
    const clauses = [];
    const params = [];
    (filters || []).forEach(f => {
        if (!f || !SAFE_COLUMNS.test(f.column || '')) return;
        if (f.method === 'in' && Array.isArray(f.value)) {
            if (f.value.length === 0) { clauses.push('1 = 0'); return; }
            clauses.push(`\`${f.column}\` IN (${f.value.map(() => '?').join(',')})`);
            params.push(...f.value);
        } else {
            clauses.push(`\`${f.column}\` = ?`);
            params.push(f.value);
        }
    });
    return { clauses, params };
}

// GET /api/data/:table?filters=&order=&ascending=&limit=
router.get('/:table', async (req, res) => {
    const table = req.params.table;
    if (ALLOWED_TABLES.indexOf(table) < 0) return res.json(fail('未知数据表'));
    try {
        const filter = policy.readFilter(table, req.access);
        if (!filter || filter.where === '1 = 0') return res.json(ok([]));

        let options = {};
        try { options = req.query.options ? JSON.parse(req.query.options) : {}; } catch (e) { options = {}; }
        const { clauses, params } = buildFilters(options.filters);
        const whereParts = [`(${filter.where})`].concat(clauses);
        const allParams = filter.params.concat(params);

        const orderCol = options.order && SAFE_COLUMNS.test(options.order) ? options.order : 'created_at';
        const dir = options.ascending === true ? 'ASC' : 'DESC';
        const limit = Math.min(Number(options.limit) || 1000, 2000);

        // 活动列表置顶优先：同分类内按置顶标记降序，其余维持原排序。
        const orderSql = table === 'trip_activities'
            ? `ORDER BY \`pinned\` DESC, \`${orderCol}\` ${dir}`
            : `ORDER BY \`${orderCol}\` ${dir}`;
        const sql = `SELECT * FROM \`${table}\` WHERE ${whereParts.join(' AND ')} ${orderSql} LIMIT ${limit}`;
        const [rows] = await pool.execute(sql, allParams);
        let shaped = normalizeRows(rows).map(row => policy.projectRow(table, row, req.access));
        if (table === 'coaches') shaped = await syncCoachAvatars(shaped);
        if (['gear_items', 'carpool_posts', 'trip_activities'].indexOf(table) >= 0) {
            shaped = await attachOwnerProfiles(shaped, table);
        }
        if (table === 'trip_activities') shaped = await syncTripEnrollment(shaped);
        if (table === 'carpool_posts') shaped = await syncCarpoolEnrollment(shaped);
        if (table === 'carpool_signups') shaped = await attachRelatedCarpoolPosts(shaped);
        return res.json(ok(shaped));
    } catch (e) {
        return res.json(fail(e.message));
    }
});

// GET /api/data/:table/:id
router.get('/:table/:id', async (req, res) => {
    const table = req.params.table;
    if (ALLOWED_TABLES.indexOf(table) < 0) return res.json(fail('未知数据表'));
    try {
        const [rows] = await pool.execute(`SELECT * FROM \`${table}\` WHERE id = ? LIMIT 1`, [req.params.id]);
        const row = normalizeRow(rows[0]);
        if (!policy.canReadRow(table, row, req.access)) return res.json(ok(null));
        const shaped = policy.projectRow(table, row, req.access);
        if (table === 'coaches') await syncCoachAvatars([shaped]);
        if (['gear_items', 'carpool_posts', 'trip_activities'].indexOf(table) >= 0) {
            await attachOwnerProfiles([shaped], table, true);
        }
        if (table === 'trip_activities') await syncTripEnrollment([shaped]);
        if (table === 'carpool_posts') await syncCarpoolEnrollment([shaped]);
        if (table === 'carpool_signups') await attachRelatedCarpoolPosts([shaped]);
        return res.json(ok(shaped));
    } catch (e) {
        return res.json(fail(e.message));
    }
});

// POST /api/data/:table
router.post('/:table', requireActive, async (req, res) => {
    const table = req.params.table;
    if (ALLOWED_TABLES.indexOf(table) < 0) return res.json(fail('未知数据表'));
    if (table === 'carpool_signup_contacts') return res.json(fail('安全视图只读'));
    try {
        const perm = policy.canCreate(table, req.access);
        if (!perm.ok) return res.json(fail(perm.reason));

        const payload = Object.assign({}, req.body || {});
        delete payload.id;
        delete payload.super_admin_key;
        if (policy.forceOwner(table)) payload.owner_id = req.openid;
        // 内容表审核状态一律由服务端按身份裁决，忽略前端伪造的审核字段：
        // 可约时段与管理员发布的内容免审直发（approved），其余保持 pending 等待审核。
        if (policy.CONTENT_TABLES.indexOf(table) >= 0) {
            payload.review_status = (table === 'coach_slots' || req.access.isAdmin) ? 'approved' : 'pending';
            payload.review_note = null;
            payload.reviewed_at = null;
            payload.reviewed_by = null;
        }

        if (table === 'trip_activities' && Object.prototype.hasOwnProperty.call(payload, 'signup_fields')) {
            payload.signup_fields = req.access.isAdmin ? normalizeSignupFields(payload.signup_fields) : '';
        }
        await enforcePinnedUnique(table, payload);
        const keys = Object.keys(payload).filter(k => SAFE_COLUMNS.test(k));
        if (keys.length === 0) return res.json(fail('没有可保存的字段'));
        const timeError = validateReturnTime(table, payload);
        if (timeError) return res.json(fail(timeError));
        // 报名截止：过期活动禁止新建报名订单，防止绕过前端直接调通用接口下单。
        if (table === 'trip_orders' && payload.trip_id) {
            const open = await capacity.checkSignupOpen(payload.trip_id);
            if (!open.ok) return res.json(fail(open.reason));
            const signupError = await validateOrderSignupFields(payload.trip_id, payload);
            if (signupError) return res.json(fail(signupError));
        }
        const unsafe = await scanTextFields(table, payload, req.openid);
        if (unsafe) return res.json(fail(unsafe));
        const sql = `INSERT INTO \`${table}\` (${keys.map(k => `\`${k}\``).join(',')}) VALUES (${keys.map(() => '?').join(',')})`;
        const [result] = await pool.execute(sql, keys.map(k => payload[k]));
        const [rows] = await pool.execute(`SELECT * FROM \`${table}\` WHERE id = ?`, [result.insertId]);
        return res.json(ok(normalizeRow(rows[0])));
    } catch (e) {
        return res.json(fail(e.message));
    }
});

// PUT /api/data/:table/:id
router.put('/:table/:id', requireActive, async (req, res) => {
    const table = req.params.table;
    if (ALLOWED_TABLES.indexOf(table) < 0) return res.json(fail('未知数据表'));
    if (table === 'carpool_signup_contacts') return res.json(fail('安全视图只读'));
    try {
        const [rows] = await pool.execute(`SELECT * FROM \`${table}\` WHERE id = ? LIMIT 1`, [req.params.id]);
        const existing = normalizeRow(rows[0]);
        const patch = Object.assign({}, req.body || {});
        const perm = policy.canUpdate(table, existing, req.access, patch);
        if (!perm.ok) return res.json(fail(perm.reason));

        delete patch.id;
        delete patch.owner_id;
        delete patch.super_admin_key;
        // 教练资料由教练本人修改后必须重新进入审核：服务端强制打回待审核并清空审核痕迹，
        // 避免已通过的资料改动后绕过审核直接对外展示（前端只提示、不传审核字段，全靠这里兜底）。
        // 可约时段无需审核，修改后直接生效，不打回 pending。
        // 管理员通过审核中心改 review_status / review_note 时 isAdmin=true，不重置，审核动作不会被误伤。
        if (table === 'coaches' && !req.access.isAdmin) {
            patch.review_status = 'pending';
            patch.review_note = null;
            patch.reviewed_at = null;
            patch.reviewed_by = null;
        }
        // 管理员编辑自己发布的内容免审直发：未显式传审核字段时，历史 pending/rejected
        // 直接置为 approved；管理员在审核中心显式改 review_status（通过/驳回/重置）不受影响。
        if (policy.CONTENT_TABLES.indexOf(table) >= 0 && req.access.isAdmin
            && !Object.prototype.hasOwnProperty.call(patch, 'review_status')
            && (!existing.owner_id || existing.owner_id === req.openid)
            && existing.review_status !== 'approved') {
            patch.review_status = 'approved';
            patch.review_note = null;
            patch.reviewed_at = null;
            patch.reviewed_by = null;
        }
        if (table === 'trip_activities' && Object.prototype.hasOwnProperty.call(patch, 'signup_fields')) {
            patch.signup_fields = req.access.isAdmin ? normalizeSignupFields(patch.signup_fields) : existing.signup_fields;
        }
        await enforcePinnedUnique(table, patch, existing);
        const keys = Object.keys(patch).filter(k => SAFE_COLUMNS.test(k));
        if (keys.length === 0) return res.json(ok(existing));
        // ISO 8601 写入 MySQL DATETIME 会报错，时间列先归一化。
        keys.forEach(k => { if (DATETIME_COLUMNS.has(k)) patch[k] = toDbDatetime(patch[k]); });
        const timeError = validateReturnTime(table, patch, existing);
        if (timeError) return res.json(fail(timeError));
        if (table === 'trip_orders' && Object.prototype.hasOwnProperty.call(patch, 'signup_fields_json')) {
            const signupError = await validateOrderSignupFields(existing.trip_id, patch);
            if (signupError) return res.json(fail(signupError));
        }
        const unsafe = await scanTextFields(table, patch, req.openid);
        if (unsafe) return res.json(fail(unsafe));
        const sql = `UPDATE \`${table}\` SET ${keys.map(k => `\`${k}\` = ?`).join(',')} WHERE id = ?`;
        await pool.execute(sql, keys.map(k => patch[k]).concat([req.params.id]));
        // 管理员审核通过教练资料 / 拼车信息时补发对应成就；成就失败不影响审核本身。
        if (req.access.isAdmin && patch.review_status === 'approved' && existing.owner_id
            && (table === 'coaches' || table === 'carpool_posts')) {
            try { await require('../achievements').sync(existing.owner_id); } catch (e) { /* 成就补发失败不影响主流程 */ }
        }
        const [after] = await pool.execute(`SELECT * FROM \`${table}\` WHERE id = ?`, [req.params.id]);
        return res.json(ok(normalizeRow(after[0])));
    } catch (e) {
        return res.json(fail(e.message));
    }
});

// DELETE /api/data/:table/:id
router.delete('/:table/:id', requireActive, async (req, res) => {
    const table = req.params.table;
    if (ALLOWED_TABLES.indexOf(table) < 0) return res.json(fail('未知数据表'));
    if (table === 'carpool_signup_contacts') return res.json(fail('安全视图只读'));
    try {
        const [rows] = await pool.execute(`SELECT * FROM \`${table}\` WHERE id = ? LIMIT 1`, [req.params.id]);
        const existing = normalizeRow(rows[0]);
        const perm = policy.canDelete(table, existing, req.access);
        if (!perm.ok) return res.json(fail(perm.reason));
        await pool.execute(`DELETE FROM \`${table}\` WHERE id = ?`, [req.params.id]);
        return res.json(ok({ removed: 1 }));
    } catch (e) {
        return res.json(fail(e.message));
    }
});

module.exports = router;
// 导出给在线支付下单接口复用同一套报名信息校验与配置规范化。
module.exports.normalizeSignupFields = normalizeSignupFields;
module.exports.validateOrderSignupFields = validateOrderSignupFields;
