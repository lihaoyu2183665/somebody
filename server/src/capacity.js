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

// 已报名人数（按订单人数求和）。
async function getEnrolled(tripId) {
    const [rows] = await pool.execute(
        'SELECT COALESCE(SUM(quantity),0) AS n FROM trip_orders WHERE trip_id = ?',
        [tripId]
    );
    return Number(rows[0] && rows[0].n) || 0;
}

// 汇总名额状态：capacity / enrolled / remaining / full。
async function enrollment(tripId) {
    const { exists, capacity } = await getCapacity(tripId);
    if (!exists) return null;
    const enrolled = await getEnrolled(tripId);
    const unlimited = capacity <= 0;
    const remaining = unlimited ? -1 : Math.max(0, capacity - enrolled);
    return {
        capacity,
        enrolled,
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

// 报名截止判定：deadline 严格早于今天才拒绝，截止当天仍可报名（与前端 ui.isSignupClosed 同口径）。
// 服务器按北京时间计算，避免部署机时区影响判定；无截止日期视为不截止。
function signupClosed(deadline) {
    if (!deadline) return false;
    const today = new Date(Date.now() + 8 * 3600 * 1000).toISOString().slice(0, 10);
    return String(deadline).slice(0, 10) < today;
}

// 下单前校验：活动是否已过报名截止日期。返回 {ok, reason}。
async function checkSignupOpen(tripId) {
    const [rows] = await pool.execute('SELECT deadline FROM trip_activities WHERE id = ? LIMIT 1', [tripId]);
    if (!rows.length) return { ok: false, reason: '活动不存在' };
    if (signupClosed(rows[0].deadline)) return { ok: false, reason: '报名已截止' };
    return { ok: true };
}

module.exports = { getCapacity, getEnrolled, enrollment, checkCapacity, signupClosed, checkSignupOpen };
