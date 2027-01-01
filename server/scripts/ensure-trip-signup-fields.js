// 幂等迁移：为活动表与订单表补充「报名人需填写信息」配置与值快照字段（可重复执行）。
// 用法：cd server && node scripts/ensure-trip-signup-fields.js
require('dotenv').config({ path: require('path').join(__dirname, '..', '.env') });
const mysql = require('mysql2/promise');

async function ensureColumn(conn, table, column, definition) {
    const [cols] = await conn.execute(
        'SELECT COLUMN_NAME FROM information_schema.columns WHERE table_schema = DATABASE() AND table_name = ?',
        [table]
    );
    if (cols.some(row => row.COLUMN_NAME === column)) {
        console.log(`${table}.${column} 已存在。`);
        return;
    }
    await conn.execute(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`);
    console.log(`已添加列 ${table}.${column} ${definition}。`);
}

async function main() {
    const conn = await mysql.createConnection({
        host: process.env.DB_HOST || '127.0.0.1',
        port: Number(process.env.DB_PORT || 3306),
        user: process.env.DB_USER || 'ski',
        password: process.env.DB_PASSWORD || 'ski_secret_change_me',
        database: process.env.DB_NAME || 'ski_club',
    });
    try {
        await ensureColumn(conn, 'trip_activities', 'signup_fields', 'TEXT NULL');
        await ensureColumn(conn, 'trip_orders', 'signup_fields_json', 'TEXT NULL');
    } finally {
        await conn.end();
    }
}

main().catch(err => {
    console.error('报名信息配置字段迁移失败：', err.message);
    process.exit(1);
});
