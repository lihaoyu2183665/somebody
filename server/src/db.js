const mysql = require('mysql2/promise');
const config = require('./config');

const pool = mysql.createPool(config.db);

const DATETIME_COLUMNS = new Set([
    'created_at', 'reviewed_at', 'submitted_at', 'deactivated_at',
    'terms_agreed_at', 'paid_at', 'updated_at',
]);
const DECIMAL_COLUMNS = new Set([
    'price', 'original_price', 'price_per_hour', 'unit_price', 'amount',
]);
const BOOL_COLUMNS = new Set(['is_official', 'online_enabled']);

// 把 mysql2 返回的行规整为前端习惯的形状：
// - 时间 → ISO 字符串（与云端一致）
// - DECIMAL → Number
// - TINYINT(1) → boolean
// - 剔除内部 generated 列 super_admin_key
function normalizeRow(row) {
    if (!row || typeof row !== 'object') return row;
    const out = {};
    Object.keys(row).forEach(key => {
        const value = row[key];
        if (key === 'super_admin_key') return;
        if (value instanceof Date) out[key] = value.toISOString();
        else if (DATETIME_COLUMNS.has(key) && value != null) out[key] = new Date(value).toISOString();
        else if (DECIMAL_COLUMNS.has(key) && value != null) out[key] = Number(value);
        else if (BOOL_COLUMNS.has(key) && value != null) out[key] = Boolean(value);
        else out[key] = value;
    });
    return out;
}

function normalizeRows(rows) {
    return (rows || []).map(normalizeRow);
}

// 写入方向：把前端提交的 ISO 8601 时间（如 2026-12-15T15:30:25.517Z）
// 转成 MySQL DATETIME 可接受的 'YYYY-MM-DD HH:mm:ss.SSS'。
// MySQL 不接受 ISO 里的 'T'/'Z'，直接写入会抛 "Incorrect datetime value"。
// 关键：mysql2 读取 DATETIME 时按服务器本地时区解析，normalizeRow 再用 toISOString()
// 转 UTC。为与之对称，这里必须用「本地时区」方法（getFullYear/getHours...）输出文本，
// 否则读回会偏移服务器与 UTC 的时差。非法日期/非字符串原样返回交给上层处理。
function toDbDatetime(value) {
    if (typeof value !== 'string') return value;
    const t = new Date(value);
    if (isNaN(t.getTime())) return value;
    const pad = (n, len) => String(n).padStart(len || 2, '0');
    return `${t.getFullYear()}-${pad(t.getMonth() + 1)}-${pad(t.getDate())} `
        + `${pad(t.getHours())}:${pad(t.getMinutes())}:${pad(t.getSeconds())}.${pad(t.getMilliseconds(), 3)}`;
}

module.exports = { pool, normalizeRow, normalizeRows, toDbDatetime, DATETIME_COLUMNS };
