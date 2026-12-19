// 幂等迁移：为已有 trip_orders 表补充退款相关字段（新功能上线时执行一次，可重复执行）。
// 用法：cd server && node scripts/ensure-refund-columns.js
require('dotenv').config({ path: require('path').join(__dirname, '..', '.env') });
const mysql = require('mysql2/promise');

// 列定义：只补缺失的列，不改动已有列。
const COLUMNS = [
    ['refund_status', "VARCHAR(32) NOT NULL DEFAULT 'none'"],
    ['refund_requested_amount', 'DECIMAL(12,2) NULL'],
    ['refund_amount', 'DECIMAL(12,2) NULL'],
    ['refund_reason', 'VARCHAR(500) NULL'],
    ['refund_requested_at', 'DATETIME(6) NULL'],
    ['refund_requested_by', 'VARCHAR(255) NULL'],
    ['refund_reviewed_at', 'DATETIME(6) NULL'],
    ['refund_reviewed_by', 'VARCHAR(255) NULL'],
    ['refund_review_note', 'VARCHAR(500) NULL'],
    ['refund_out_no', 'VARCHAR(128) NULL'],
    ['refund_transaction_id', 'VARCHAR(128) NULL'],
    ['refund_failed_reason', 'VARCHAR(500) NULL'],
];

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
            "SELECT COLUMN_NAME FROM information_schema.columns WHERE table_schema = DATABASE() AND table_name = 'trip_orders'"
        );
        const existing = new Set(rows.map(r => r.COLUMN_NAME));
        let added = 0;
        for (const [name, definition] of COLUMNS) {
            if (existing.has(name)) continue;
            await conn.execute(`ALTER TABLE trip_orders ADD COLUMN ${name} ${definition}`);
            console.log('  已添加列 ' + name);
            added += 1;
        }
        console.log(`退款字段迁移完成：新增 ${added} 列，已存在 ${COLUMNS.length - added} 列。`);
    } finally {
        await conn.end();
    }
}

main().catch(err => {
    console.error('退款字段迁移失败：', err.message);
    process.exit(1);
});
