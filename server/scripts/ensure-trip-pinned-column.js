// 幂等迁移：为已有 trip_activities 表补充分类置顶字段，并清理同一分类下的重复置顶（可重复执行）。
// 用法：cd server && node scripts/ensure-trip-pinned-column.js
require('dotenv').config({ path: require('path').join(__dirname, '..', '.env') });
const mysql = require('mysql2/promise');

const categoryOf = value => String(value || '').trim() || 'club';

async function main() {
    const conn = await mysql.createConnection({
        host: process.env.DB_HOST || '127.0.0.1',
        port: Number(process.env.DB_PORT || 3306),
        user: process.env.DB_USER || 'ski',
        password: process.env.DB_PASSWORD || 'ski_secret_change_me',
        database: process.env.DB_NAME || 'ski_club',
    });
    try {
        const [cols] = await conn.execute(
            "SELECT COLUMN_NAME FROM information_schema.columns WHERE table_schema = DATABASE() AND table_name = 'trip_activities'"
        );
        const existing = new Set(cols.map(r => r.COLUMN_NAME));
        if (!existing.has('pinned')) {
            await conn.execute('ALTER TABLE trip_activities ADD COLUMN pinned TINYINT(1) NOT NULL DEFAULT 0');
            console.log('已添加列 trip_activities.pinned TINYINT(1) NOT NULL DEFAULT 0。');
        } else {
            console.log('trip_activities.pinned 已存在。');
        }

        const [idx] = await conn.execute(
            "SELECT INDEX_NAME FROM information_schema.statistics WHERE table_schema = DATABASE() AND table_name = 'trip_activities' AND INDEX_NAME = 'idx_trip_pinned'"
        );
        if (!idx.length) {
            await conn.execute('ALTER TABLE trip_activities ADD KEY idx_trip_pinned (category, pinned)');
            console.log('已添加索引 idx_trip_pinned (category, pinned)。');
        }

        // 同一分类最多保留一个置顶活动（保留最新发布的一条），避免历史数据出现多个置顶。
        const [pinnedRows] = await conn.execute('SELECT id, category FROM trip_activities WHERE pinned <> 0 ORDER BY id DESC');
        const seen = new Set();
        const redundant = [];
        pinnedRows.forEach(row => {
            const key = categoryOf(row.category);
            if (seen.has(key)) redundant.push(row.id);
            else seen.add(key);
        });
        if (redundant.length) {
            await conn.execute(`UPDATE trip_activities SET pinned = 0 WHERE id IN (${redundant.map(() => '?').join(',')})`, redundant);
            console.log(`已清理 ${redundant.length} 条同分类重复置顶活动。`);
        } else {
            console.log('同分类置顶唯一性校验通过。');
        }
    } finally {
        await conn.end();
    }
}

main().catch(err => {
    console.error('活动置顶字段迁移失败：', err.message);
    process.exit(1);
});
