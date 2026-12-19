const { pool } = require('./db');

// 成就定义：key 同时是头像框样式类后缀，前端直接按 frameClass 渲染动态头像框。
// 判定口径：
//   初识雪狸   —— 至少一笔已支付的活动订单（退款不影响已获得的成就）。
//   金牌教练   —— 存在管理员审核通过的教练资料。
//   日夜兼行   —— 发起的已审核拼车信息数为全站最多（至少 1 条），并列第一也算。
//   雪场老炮   —— 已支付的官方活动（is_official=1）订单达到 10 次。
const DEFINITIONS = [
    {
        key: 'first_snow',
        title: '初识雪狸',
        desc: '第一次参加活动',
        hint: '完成一次活动报名并支付后解锁',
        frameClass: 'frame-frost',
    },
    {
        key: 'gold_coach',
        title: '金牌教练',
        desc: '管理员通过的教练',
        hint: '教练资料通过管理员审核后解锁',
        frameClass: 'frame-gold',
    },
    {
        key: 'night_driver',
        title: '日夜兼行',
        desc: '拼车活动最多的发起人',
        hint: '成为发起拼车信息最多的会员后解锁',
        frameClass: 'frame-night',
    },
    {
        key: 'slope_veteran',
        title: '雪场老炮',
        desc: '参加官方活动达到10次以上',
        hint: '累计参加 10 次官方活动后解锁',
        frameClass: 'frame-veteran',
    },
];

const KEYS = DEFINITIONS.map(item => item.key);

// 依据当前数据重新判定并补发成就。已发放的记录永不撤销，因此退款 / 教练资料
// 后续被打回都不会让会员失去已经拿到的头像框。
// 在资料页进入、支付成功、教练审核通过、发布拼车时调用；失败不影响主流程。
async function sync(ownerId) {
    if (!ownerId) return [];
    const [firstRows] = await pool.execute(
        `SELECT 1 FROM trip_orders WHERE owner_id = ? AND payment_status = 'paid' LIMIT 1`, [ownerId]);
    const [coachRows] = await pool.execute(
        `SELECT 1 FROM coaches WHERE owner_id = ? AND review_status = 'approved' LIMIT 1`, [ownerId]);
    const [officialRows] = await pool.execute(
        `SELECT COUNT(*) AS n FROM trip_orders o
         JOIN trip_activities a ON a.id = o.trip_id
         WHERE o.owner_id = ? AND o.payment_status = 'paid' AND a.is_official = 1`, [ownerId]);
    const [mineRows] = await pool.execute(
        `SELECT COUNT(*) AS n FROM carpool_posts WHERE owner_id = ? AND review_status = 'approved'`, [ownerId]);
    const [topRows] = await pool.execute(
        `SELECT MAX(n) AS max_n FROM
           (SELECT COUNT(*) AS n FROM carpool_posts WHERE review_status = 'approved' GROUP BY owner_id) t`);

    const earned = [];
    if (firstRows.length) earned.push('first_snow');
    if (coachRows.length) earned.push('gold_coach');
    if (Number(officialRows[0] && officialRows[0].n) >= 10) earned.push('slope_veteran');
    const mine = Number(mineRows[0] && mineRows[0].n) || 0;
    const top = Number(topRows[0] && topRows[0].max_n) || 0;
    if (mine >= 1 && mine >= top) earned.push('night_driver');

    for (const key of earned) {
        await pool.execute(
            `INSERT IGNORE INTO member_achievements (owner_id, achievement_key) VALUES (?, ?)`,
            [ownerId, key],
        );
    }
    return earned;
}

// 返回四款成就的完整状态，未解锁的也带上定义，方便资料页直接渲染灰态卡片。
async function listFor(ownerId) {
    const [rows] = await pool.execute(
        `SELECT achievement_key, earned_at FROM member_achievements WHERE owner_id = ?`, [ownerId]);
    const earnedAt = {};
    rows.forEach(row => { earnedAt[row.achievement_key] = row.earned_at; });
    return DEFINITIONS.map(item => Object.assign({}, item, {
        unlocked: !!earnedAt[item.key],
        earnedAt: earnedAt[item.key] ? new Date(earnedAt[item.key]).toISOString() : null,
    }));
}

async function activeFrame(ownerId) {
    const [rows] = await pool.execute(
        `SELECT active_frame FROM members WHERE owner_id = ? LIMIT 1`, [ownerId]);
    return (rows[0] && rows[0].active_frame) || '';
}

// 供头像墙 / 列表批量取当前使用的头像框：只返回已解锁且仍在使用的 key，避免伪造。
async function framesFor(ownerIds) {
    const ids = Array.from(new Set((ownerIds || []).filter(Boolean)));
    if (!ids.length) return {};
    const placeholders = ids.map(() => '?').join(',');
    const [rows] = await pool.execute(
        `SELECT m.owner_id, m.active_frame
         FROM members m
         JOIN member_achievements a ON a.owner_id = m.owner_id AND a.achievement_key = m.active_frame
         WHERE m.owner_id IN (${placeholders})`,
        ids,
    );
    const frames = {};
    rows.forEach(row => { frames[row.owner_id] = row.active_frame; });
    return frames;
}

module.exports = { DEFINITIONS, KEYS, sync, listFor, activeFrame, framesFor };
