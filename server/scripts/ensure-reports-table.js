// 幂等建表：为已有数据库补充 content_reports 表（新功能上线时执行一次，可重复执行）。
// 用法：cd server && node scripts/ensure-reports-table.js
require('dotenv').config({ path: require('path').join(__dirname, '..', '.env') });
const mysql = require('mysql2/promise');

const DDL = `CREATE TABLE IF NOT EXISTS content_reports (
  id            BIGINT       NOT NULL AUTO_INCREMENT,
  reporter_id   VARCHAR(255) NOT NULL,
  target_table  VARCHAR(64)  NOT NULL,
  target_id     BIGINT       NOT NULL,
  target_owner  VARCHAR(255) NULL,
  target_title  VARCHAR(255) NULL,
  reason        VARCHAR(64)  NOT NULL,
  detail        TEXT         NULL,
  status        VARCHAR(32)  NOT NULL DEFAULT 'pending',
  handle_note   TEXT         NULL,
  handled_by    VARCHAR(255) NULL,
  handled_at    DATETIME(6)  NULL,
  created_at    DATETIME(6)  NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  PRIMARY KEY (id),
  KEY idx_reports_status (status),
  KEY idx_reports_target (target_table, target_id),
  KEY idx_reports_reporter (reporter_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`;

async function main() {
    const conn = await mysql.createConnection({
        host: process.env.DB_HOST || '127.0.0.1',
        port: Number(process.env.DB_PORT || 3306),
        user: process.env.DB_USER || 'ski',
        password: process.env.DB_PASSWORD || 'ski_secret_change_me',
        database: process.env.DB_NAME || 'ski_club',
    });
    try {
        await conn.execute(DDL);
        const [rows] = await conn.execute("SELECT COUNT(*) AS n FROM information_schema.tables WHERE table_schema = DATABASE() AND table_name = 'content_reports'");
        console.log('content_reports 表已就绪，存在=', rows[0].n);
    } finally {
        await conn.end();
    }
}

main().catch(err => {
    console.error('建表失败：', err.message);
    process.exit(1);
});
