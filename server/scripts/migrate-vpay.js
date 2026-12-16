// 幂等 schema 迁移：为已有数据库补虚拟支付所需的表与列。
// 只做「缺什么补什么」，已存在则跳过，可重复执行。
// 用法：node server/scripts/migrate-vpay.js
require('dotenv').config({ path: require('path').join(__dirname, '..', '.env') });
const mysql = require('mysql2/promise');

async function main() {
    const conn = await mysql.createConnection({
        host: process.env.DB_HOST || '127.0.0.1',
        port: Number(process.env.DB_PORT || 3306),
        user: process.env.DB_USER || 'ski',
        password: process.env.DB_PASSWORD || 'ski_secret_change_me',
        database: process.env.DB_NAME || 'ski_club',
        multipleStatements: false,
    });
    const log = [];
    try {
        // 1) 会话表：存 code2session 的 session_key。
        await conn.execute(`CREATE TABLE IF NOT EXISTS wx_sessions (
            owner_id VARCHAR(255) NOT NULL,
            session_key VARCHAR(255) NOT NULL,
            updated_at DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6),
            PRIMARY KEY (owner_id)
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`);
        log.push('wx_sessions: ok');

        // 2) 订单表补 wx_order_id（平台单号，发货幂等键）。
        const [cols] = await conn.execute(
            `SELECT COLUMN_NAME FROM information_schema.COLUMNS
             WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'trip_orders' AND COLUMN_NAME = 'wx_order_id'`
        );
        if (cols.length === 0) {
            await conn.execute('ALTER TABLE trip_orders ADD COLUMN wx_order_id VARCHAR(128) NULL AFTER paid_by');
            log.push('trip_orders.wx_order_id: added');
        } else {
            log.push('trip_orders.wx_order_id: exists');
        }
        console.log('迁移完成：\n  ' + log.join('\n  '));
    } finally {
        await conn.end();
    }
}

main().catch(e => { console.error('迁移失败：' + e.message); process.exit(1); });
