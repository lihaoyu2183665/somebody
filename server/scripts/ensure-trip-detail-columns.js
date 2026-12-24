// 幂等迁移：为已有 trip_activities 表补充活动详情与详情图片字段（可重复执行）。
// 用法：cd server && node scripts/ensure-trip-detail-columns.js
require('dotenv').config({ path: require('path').join(__dirname, '..', '.env') });
const mysql = require('mysql2/promise');

async function main() {
    const conn = await mysql.createConnection({
        host: process.env.DB_HOST || '127.0.0.1',
        port: Number(process.env.DB_PORT || 3306),
        user: process.env.DB_USER || 'ski',
        password: process.env.DB_PASSWORD || 'ski_secret_change_me',
        database: process.env.DB_NAME || 'ski_club',
    });
    try {
        const [rows] = await conn.execute(
            "SELECT COLUMN_NAME FROM information_schema.columns WHERE table_schema = DATABASE() AND table_name = 'trip_activities'"
        );
        const existing = new Set(rows.map(r => r.COLUMN_NAME));
        let changed = false;
        if (!existing.has('detail')) {
            await conn.execute('ALTER TABLE trip_activities ADD COLUMN detail TEXT NULL');
            console.log('已添加列 trip_activities.detail TEXT NULL。');
            changed = true;
        }
        if (!existing.has('detail_images')) {
            await conn.execute('ALTER TABLE trip_activities ADD COLUMN detail_images TEXT NULL');
            console.log('已添加列 trip_activities.detail_images TEXT NULL。');
            changed = true;
        }
        if (!changed) console.log('trip_activities.detail / detail_images 已存在，无需迁移。');
    } finally {
        await conn.end();
    }
}

main().catch(err => {
    console.error('活动详情字段迁移失败：', err.message);
    process.exit(1);
});
