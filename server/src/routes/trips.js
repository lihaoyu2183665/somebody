// 活动公开信息：报名人数统计与报名者头像墙（不泄露报名人隐私，无需登录）。
const express = require('express');
const { pool } = require('../db');
const capacity = require('../capacity');
const achievements = require('../achievements');

const router = express.Router();
const ok = data => ({ data, error: null });
const fail = message => ({ data: null, error: { message } });

// 昵称完整展示：取会员昵称，无昵称时回退下单姓名，再无则通用称呼。不做脱敏。
function displayNickname(name) {
    const s = String(name || '').trim();
    return s || '雪友';
}

// 报名播报昵称打码：中文保留首字 + **，英文/数字保留首字符 + ***，与拼车头像墙口径一致。
// 公开播报只展示脱敏昵称，绝不返回实名、手机号、openid。
function maskNickname(name) {
    const s = String(name || '').trim();
    if (!s) return '雪友';
    const zh = s.match(/[\u4e00-\u9fa5]/);
    if (zh) return `${zh[0]}**`;
    return `${s.slice(0, 1)}***`;
}

// 出发时间播报文案：depart_time 形如 "2026-12-20 08:00"，取日期部分压成「周日（20号）」。
const WEEK_LABELS = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'];
function feedDateText(departTime) {
    const m = String(departTime || '').match(/(\d{4})-(\d{2})-(\d{2})/);
    if (!m) return '';
    const d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
    const week = WEEK_LABELS[d.getDay()] || '';
    return `${week}（${Number(m[3])}号）`;
}

// GET /api/trips/feed —— 活动页报名滚动播报：最近支付成功的报名，公开可读。
// 只取已审核通过且仍在报名中的活动，昵称脱敏、不含任何实名 / 联系方式 / openid。
// 每条带 tripId 供前端 GO 直接跳转活动详情。
router.get('/feed', async (req, res) => {
    try {
        const [rows] = await pool.execute(
            `SELECT o.trip_id AS tripId,
                    COALESCE(m.display_name, o.owner_name) AS nick,
                    a.title AS title,
                    a.depart_time AS departTime,
                    o.unit_price AS unitPrice,
                    (SELECT MIN(p.price) FROM trip_price_options p WHERE p.trip_id = a.id) AS minPrice
             FROM trip_orders o
             JOIN trip_activities a ON a.id = o.trip_id
             LEFT JOIN members m ON m.owner_id = o.owner_id
             WHERE o.payment_status = 'paid'
               AND a.review_status = 'approved'
               AND a.status = 'open'
             ORDER BY COALESCE(o.paid_at, o.created_at) DESC
             LIMIT 20`
        );
        const list = rows.map(row => {
            const price = Number(row.unitPrice) > 0 ? Number(row.unitPrice) : Number(row.minPrice);
            return {
                tripId: Number(row.tripId) || 0,
                nick: maskNickname(row.nick),
                title: String(row.title || '活动').slice(0, 24),
                dateText: feedDateText(row.departTime),
                priceText: Number.isFinite(price) && price > 0 ? `¥${price.toFixed(2)}` : '',
            };
        });
        return res.json(ok({ list }));
    } catch (e) {
        return res.json(fail(e.message));
    }
});

// GET /api/trips/:id/enrollment —— 报名界面展示「已报名 X / 限 Y 人」。
router.get('/:id/enrollment', async (req, res) => {
    try {
        const tripId = Number(req.params.id);
        if (!tripId) return res.json(fail('活动不存在'));
        const state = await capacity.enrollment(tripId);
        if (!state) return res.json(fail('活动不存在'));
        return res.json(ok(state));
    } catch (e) {
        return res.json(fail(e.message));
    }
});

// GET /api/trips/:id/roster —— 报名者头像墙：报名成功（含待支付）均展示，按报名用户聚合人数。
// 已支付显示彩色头像，仅报名未支付显示黑白头像；同名下只要有一笔已支付即视作已支付。
// 只返回头像、昵称与支付标记（昵称不脱敏），绝不返回实名、身份证、手机号、openid。
router.get('/:id/roster', async (req, res) => {
    try {
        const tripId = Number(req.params.id);
        if (!tripId) return res.json(fail('活动不存在'));
        const [rows] = await pool.execute(
            `SELECT o.owner_id,
                    SUM(o.quantity) AS people,
                    MAX(CASE WHEN o.payment_status = 'paid' THEN 1 ELSE 0 END) AS paid_flag,
                    MIN(o.created_at) AS first_at,
                    MAX(m.display_name) AS display_name,
                    MAX(o.owner_name) AS owner_name,
                    MAX(m.avatar) AS avatar,
                    MAX(m.gender) AS gender,
                    MAX(m.active_frame) AS active_frame,
                    MAX(m.role) AS role,
                    MAX(m.status) AS member_status
             FROM trip_orders o
             LEFT JOIN members m ON m.owner_id = o.owner_id
             WHERE o.trip_id = ? AND o.payment_status IN ('paid', 'unpaid')
             GROUP BY o.owner_id
             ORDER BY paid_flag DESC, first_at ASC
             LIMIT 60`,
            [tripId]
        );
        // 是否管理员：仅管理员请求才附带 owner_id，用于点头像查看该报名人名下的实名报名信息。
        // 普通访客 / 会员仍只拿到匿名头像墙，绝不泄露 owner_id 或任何实名数据。
        const isAdmin = !!(req.access && req.access.isAdmin);
        const list = rows.map((row, i) => {
            const item = {
                key: `r${i}`,
                nickname: displayNickname(row.display_name || row.owner_name),
                avatar: row.avatar || '',
                // 头像框只取会员正在使用且已解锁的成就 key；管理员框卸任后自动收回。
                frame: achievements.effectiveFrame(row.active_frame, row.role, row.member_status),
                // 性别仅用于头像修饰圈着色（男深蓝/女粉红），取值限定 male/female，非敏感实名信息。
                gender: row.gender === 'male' || row.gender === 'female' ? row.gender : '',
                people: Math.max(1, Number(row.people) || 1),
                // 已支付彩色、未支付黑白；不暴露订单号或金额。
                isPaid: Number(row.paid_flag) > 0,
            };
            if (isAdmin) item.ownerId = row.owner_id || '';
            return item;
        });
        return res.json(ok({ list, totalPeople: list.reduce((s, r) => s + r.people, 0) }));
    } catch (e) {
        return res.json(fail(e.message));
    }
});

module.exports = router;
