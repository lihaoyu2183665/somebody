// 活动报名人数容量：公开统计 + 服务端下单上限校验。
// 计数口径：trip_orders 按 quantity 求和（建单即占位，取消订单为物理删除即释放）。
// 只返回数字，不泄露任何报名人隐私。
const { pool } = require('./db');

// 读取活动总名额。capacity <= 0 视为不限。
async function getCapacity(tripId) {
    const [rows] = await pool.execute('SELECT capacity FROM trip_activities WHERE id = ? LIMIT 1', [tripId]);
    if (!rows.length) return { exists: false, capacity: 0 };
    return { exists: true, capacity: Number(rows[0].capacity) || 0 };
}

// 已报名人数（按订单人数求和，含待支付）。
async function getEnrolled(tripId) {
    const [rows] = await pool.execute(
        'SELECT COALESCE(SUM(quantity),0) AS n FROM trip_orders WHERE trip_id = ?',
        [tripId]
    );
    return Number(rows[0] && rows[0].n) || 0;
}

// 已交费人数（只统计 payment_status='paid' 的订单人数）。
async function getPaid(tripId) {
    const [rows] = await pool.execute(
        "SELECT COALESCE(SUM(quantity),0) AS n FROM trip_orders WHERE trip_id = ? AND payment_status = 'paid'",
        [tripId]
    );
    return Number(rows[0] && rows[0].n) || 0;
}

// 汇总名额状态：capacity / enrolled / paid / remaining / full。
async function enrollment(tripId) {
    const { exists, capacity } = await getCapacity(tripId);
    if (!exists) return null;
    const [enrolled, paid] = await Promise.all([getEnrolled(tripId), getPaid(tripId)]);
    const unlimited = capacity <= 0;
    const remaining = unlimited ? -1 : Math.max(0, capacity - enrolled);
    return {
        capacity,
        enrolled,
        paid,
        remaining,
        full: !unlimited && enrolled >= capacity,
        unlimited,
    };
}

// 下单前校验：新增 addCount 人后是否超出名额。返回 {ok, reason}。
async function checkCapacity(tripId, addCount) {
    const state = await enrollment(tripId);
    if (!state) return { ok: false, reason: '活动不存在' };
    if (state.unlimited) return { ok: true, state };
    const add = Math.max(1, Math.floor(Number(addCount) || 1));
    if (state.enrolled + add > state.capacity) {
        const left = Math.max(0, state.capacity - state.enrolled);
        return {
            ok: false,
            reason: left > 0 ? `剩余名额仅 ${left} 人，本次报名 ${add} 人超出上限` : '本活动名额已满',
            state,
        };
    }
    return { ok: true, state };
}

// 报名截止判定：截止时间点严格早于当前时刻才拒绝，到达截止时间即截止（与前端 ui.isSignupClosed 同口径）。
// 服务器按北京时间计算，避免部署机时区影响判定；兼容旧纯日期数据，视为当天 23:59 截止。
function signupClosed(deadline) {
    if (!deadline) return false;
    const text = String(deadline);
    const full = text.length <= 10 ? `${text.slice(0, 10)} 23:59` : text.slice(0, 16);
    const d = new Date(Date.now() + 8 * 3600 * 1000);
    const p = n => String(n).padStart(2, '0');
    const now = `${d.getUTCFullYear()}-${p(d.getUTCMonth() + 1)}-${p(d.getUTCDate())} ${p(d.getUTCHours())}:${p(d.getUTCMinutes())}`;
    return full < now;
}

// 下单前校验：活动是否已过报名截止日期。返回 {ok, reason}。
async function checkSignupOpen(tripId) {
    const [rows] = await pool.execute('SELECT deadline FROM trip_activities WHERE id = ? LIMIT 1', [tripId]);
    if (!rows.length) return { ok: false, reason: '活动不存在' };
    if (signupClosed(rows[0].deadline)) return { ok: false, reason: '报名已截止' };
    return { ok: true };
}

module.exports = { getCapacity, getEnrolled, getPaid, enrollment, checkCapacity, signupClosed, checkSignupOpen };
