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

// GET /api/trips/:id/roster —— 报名者头像墙：仅统计支付成功的报名（payment_status='paid'），
// 只报名未支付的不显示也不计入人数；按报名用户聚合，人数含代报名总人数。
// 只返回头像与昵称（昵称不脱敏），绝不返回实名、身份证、手机号、openid。
router.get('/:id/roster', async (req, res) => {
    try {
        const tripId = Number(req.params.id);
        if (!tripId) return res.json(fail('活动不存在'));
        const [rows] = await pool.execute(
            `SELECT o.owner_id,
                    SUM(o.quantity) AS people,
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
             WHERE o.trip_id = ? AND o.payment_status = 'paid'
             GROUP BY o.owner_id
             ORDER BY first_at ASC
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
