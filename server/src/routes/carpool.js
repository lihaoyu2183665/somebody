// 拼车 / 同行招募：一键加入（用本人会员档案信息）与报名人员头像墙（仅发起人/管理员可读）。
const express = require('express');
const { pool } = require('../db');
const { requireActive } = require('../auth');
const achievements = require('../achievements');

const router = express.Router();
const ok = data => ({ data, error: null });
const fail = message => ({ data: null, error: { message } });

// 昵称打码：中文保留首字 + **，英文/数字保留首字符 + ***，空值给通用称呼。
// 头像墙只用于展示，脱敏后不暴露完整昵称；点开详情：管理员看完整档案，发起人只看性别/昵称/手机号。
function maskNickname(name) {
    const s = String(name || '').trim();
    if (!s) return '雪友';
    const zh = s.match(/[\u4e00-\u9fa5]/);
    if (zh) return `${zh[0]}**`;
    return `${s.slice(0, 1)}***`;
}

// POST /api/carpool/:id/join —— 一键加入：服务端用登录会员本人档案报名，禁止重复与自报名。
// 姓名/性别/联系方式全部来自 members 表，前端不传，避免伪造他人信息。
router.post('/:id/join', requireActive, async (req, res) => {
    try {
        const postId = Number(req.params.id);
        if (!postId) return res.json(fail('信息不存在'));
        const [posts] = await pool.execute(
            'SELECT id, owner_id, status, depart_time, seats FROM carpool_posts WHERE id = ? LIMIT 1', [postId]);
        const post = posts[0];
        if (!post) return res.json(fail('信息不存在'));
        if (post.status !== 'open') return res.json(fail('这条信息已停止报名'));
        // 报名截止：出发时刻已过（按北京时间，与前端同口径）或拼车人数已满，不再接受报名。
        const departRaw = String(post.depart_time || '');
        const departFull = departRaw.length <= 10 ? `${departRaw} 23:59` : departRaw.slice(0, 16);
        const d = new Date(Date.now() + 8 * 3600 * 1000);
        const pad = n => String(n).padStart(2, '0');
        const now = `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())} ${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}`;
        if (departFull && departFull < now) {
            return res.json(fail('报名已截止'));
        }
        const seats = Number(post.seats) || 0;
        if (seats > 0) {
            const [counts] = await pool.execute(
                'SELECT COALESCE(SUM(GREATEST(1, COALESCE(seats, 0))),0) AS n FROM carpool_signups WHERE post_id = ?',
                [postId]);
            const enrolled = Number(counts[0] && counts[0].n) || 0;
            if (enrolled >= seats) return res.json(fail('拼车人数已满，报名已截止'));
        }
        const openid = req.openid;
        if (post.owner_id === openid) return res.json(fail('不能报名自己发起的信息'));
        const [dup] = await pool.execute(
            'SELECT id FROM carpool_signups WHERE post_id = ? AND owner_id = ? LIMIT 1', [postId, openid]);
        if (dup.length) return res.json(fail('你已经报名过了'));
        const [members] = await pool.execute(
            'SELECT display_name, real_name, gender, phone, id_card_no FROM members WHERE owner_id = ? LIMIT 1', [openid]);
        const m = members[0] || {};
        const name = m.display_name || m.real_name || '雪友';
        const gender = m.gender === 'male' ? 'male' : m.gender === 'female' ? 'female' : '';
        const phone = m.phone || '';
        const participants = [{ name, gender, idCardNo: m.id_card_no || '', phone }];
        await pool.execute(
            `INSERT INTO carpool_signups (owner_id, owner_name, post_id, seats, contact, status, participants_json)
             VALUES (?, ?, ?, 1, ?, 'joined', ?)`,
            [openid, name, postId, phone, JSON.stringify(participants)],
        );
        return res.json(ok({ joined: true }));
    } catch (e) {
        return res.json(fail(e.message));
    }
});

// GET /api/carpool/:id/roster —— 报名人员头像墙与名单，仅发起人或管理员可读。
// 普通会员调用会被拒绝，拿不到任何报名人员信息（前端也不展示入口）。
router.get('/:id/roster', async (req, res) => {
    try {
        const postId = Number(req.params.id);
        if (!postId) return res.json(fail('信息不存在'));
        const [posts] = await pool.execute(
            'SELECT id, owner_id FROM carpool_posts WHERE id = ? LIMIT 1', [postId]);
        const post = posts[0];
        if (!post) return res.json(fail('信息不存在'));
        const openid = req.openid || '';
        const isAdmin = !!(req.access && req.access.isAdmin);
        const isHost = !!openid && post.owner_id === openid;
        if (!isAdmin && !isHost) return res.json(fail('仅发起人或管理员可查看报名人员'));

        // 实名/证件/角色/滑雪水平仅在管理员分支读取并附带；发起人（非管理员）拿不到这些字段。
        const [rows] = await pool.execute(
            `SELECT s.id, s.owner_id, s.seats, s.contact, s.note, s.created_at,
                    m.display_name, m.avatar, m.gender, m.phone, m.active_frame,
                    m.real_name, m.id_card_no, m.role, m.snow_level, m.status
             FROM carpool_signups s
             LEFT JOIN members m ON m.owner_id = s.owner_id
             WHERE s.post_id = ?
             ORDER BY s.created_at ASC
             LIMIT 100`,
            [postId],
        );
        const list = rows.map((row, i) => {
            const nickname = row.display_name || '雪友';
            const gender = row.gender === 'male' || row.gender === 'female' ? row.gender : '';
            const item = {
                key: `r${i}`,
                // 头像墙展示打码昵称；本接口已限定发起人/管理员可读，
                // 故同时给出完整昵称供点开详情展示性别/昵称/手机号，但不返回实名/证件/身份证。
                nickname: maskNickname(nickname),
                fullNickname: nickname,
                avatar: row.avatar || '',
                // 头像框只取会员正在使用的成就 key；管理员框卸任后自动收回。
                frame: achievements.effectiveFrame(row.active_frame, row.role, row.status),
                gender,
                // 发起人与管理员均可查看报名人的手机号（联系方式即报名时从会员档案写入的手机号）。
                phone: row.contact || row.phone || '',
                contact: row.contact || row.phone || '',
                people: Math.max(1, Number(row.seats) || 1),
            };
            // 仅管理员可看完整会员档案（实名/证件/角色/滑雪水平/资料状态）；
            // 发起人（非管理员）只拿上面的性别/昵称/手机号，拿不到实名与证件字段。
            if (isAdmin) {
                item.ownerId = row.owner_id || '';
                item.fullProfile = {
                    realName: row.real_name || '',
                    nickname,
                    gender,
                    phone: row.phone || item.phone || '',
                    idCardNo: row.id_card_no || '',
                    role: row.role || '',
                    snowLevel: row.snow_level || '',
                    status: row.status || '',
                    hasProfile: !!row.owner_id,
                };
            }
            return item;
        });
        return res.json(ok({
            list,
            totalPeople: list.reduce((sum, row) => sum + row.people, 0),
            isAdmin,
            isHost,
        }));
    } catch (e) {
        return res.json(fail(e.message));
    }
});

module.exports = router;
