// 幂等迁移：为已有 coaches 表补充简介图片字段（新功能上线时执行一次，可重复执行）。
// 用法：cd server && node scripts/ensure-coach-bio-images.js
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
            "SELECT COLUMN_NAME FROM information_schema.columns WHERE table_schema = DATABASE() AND table_name = 'coaches'"
        );
        const existing = new Set(rows.map(r => r.COLUMN_NAME));
        if (existing.has('bio_images')) {
            console.log('coaches.bio_images 已存在，无需迁移。');
            return;
        }
        await conn.execute('ALTER TABLE coaches ADD COLUMN bio_images TEXT NULL');
        console.log('已添加列 coaches.bio_images TEXT NULL。');
    } finally {
        await conn.end();
    }
}

main().catch(err => {
    console.error('教练简介图片字段迁移失败：', err.message);
    process.exit(1);
});
