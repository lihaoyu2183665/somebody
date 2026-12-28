// 幂等迁移：管理员 / 高级管理员发布的内容免审直发，把历史残留的 pending / rejected
// 一次性置为 approved，使前台立即展示；普通会员与认证教练的内容不受影响。
// 用法：cd server && node scripts/approve-admin-content.js
require('dotenv').config({ path: require('path').join(__dirname, '..', '.env') });
const mysql = require('mysql2/promise');

const TABLES = ['carpool_posts', 'coaches', 'gear_items', 'trip_activities'];

async function main() {
    const conn = await mysql.createConnection({
        host: process.env.DB_HOST || '127.0.0.1',
        port: Number(process.env.DB_PORT || 3306),
        user: process.env.DB_USER || 'ski',
        password: process.env.DB_PASSWORD || 'ski_secret_change_me',
        database: process.env.DB_NAME || 'ski_club',
    });
    try {
        let total = 0;
        for (const table of TABLES) {
            const [result] = await conn.execute(
                `UPDATE \`${table}\` c
                 JOIN members m ON m.owner_id = c.owner_id
                 SET c.review_status = 'approved',
                     c.review_note = NULL,
                     c.reviewed_at = NULL,
                     c.reviewed_by = NULL
                 WHERE c.review_status <> 'approved'
                   AND m.role IN ('admin', 'super_admin')
                   AND m.status = 'active'`
            );
            const affected = result.affectedRows || 0;
            total += affected;
            console.log(`${table}: ${affected} 条管理员内容已直接通过`);
        }
        // trip_activities 为管理员专属表，兜底处理历史 owner_id 为空的孤儿活动。
        const [orphans] = await conn.execute(
            `UPDATE trip_activities
             SET review_status = 'approved', review_note = NULL,
                 reviewed_at = NULL, reviewed_by = NULL
             WHERE review_status <> 'approved'
               AND (owner_id IS NULL OR owner_id = '')`
        );
        console.log(`trip_activities 无归属历史活动: ${orphans.affectedRows || 0} 条已直接通过`);
        console.log(`TOTAL_APPROVED=${total + (orphans.affectedRows || 0)}`);
    } finally {
        await conn.end();
    }
}

main().catch(err => {
    console.error('管理员内容免审迁移失败：', err.message);
    process.exit(1);
});
