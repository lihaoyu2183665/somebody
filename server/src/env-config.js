/* 服务器 .env 键值读写工具：仅用于后台「支付配置」页修改商户号/API 密钥。
   设计要点：
   - 只改指定 key 对应的行，其他行原样保留（含注释、空行、CRLF）。
   - 不解析/不返回任何密钥明文给前端；读取状态只暴露「是否已配置」。
   - 原子写：先写临时文件再 rename，避免中途断电写坏 .env。 */

const fs = require('fs');
const path = require('path');

// .env 路径：与 index.js 里 dotenv.config 保持一致（server/.env）。
function envPath() {
    return process.env.SKI_ENV_PATH || path.join(__dirname, '..', '.env');
}

// 读取指定 key 的值（返回原始字符串，未配置返回 ''）。
function readKey(file, key) {
    let text = '';
    try { text = fs.readFileSync(file, 'utf8'); } catch (e) { return ''; }
    const re = new RegExp('^\\s*' + key + '\\s*=\\s*(.*)$', 'm');
    const m = text.match(re);
    if (!m) return '';
    let v = m[1].trim();
    // 去掉包裹的引号（单/双），与 dotenv 行为一致。
    if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) {
        v = v.slice(1, -1);
    }
    return v;
}

// 将给定的多个 key=value 写入 .env；已存在的行就地替换，缺失的行追加到末尾。
// 返回 { changed:[key...], added:[key...] }。
function writeKeys(file, entries) {
    let text = '';
    try { text = fs.readFileSync(file, 'utf8'); } catch (e) { text = ''; }
    // 统一按 \n 处理，保留原文件是否使用 CRLF。
    const crlf = text.indexOf('\r\n') >= 0;
    const nl = crlf ? '\r\n' : '\n';
    const lines = text.split(/\r?\n/);
    const changed = [];
    const added = [];
    Object.keys(entries).forEach(key => {
        const value = String(entries[key]);
        const re = new RegExp('^(\\s*)' + key + '(\\s*)=');
        let found = false;
        for (let i = 0; i < lines.length; i += 1) {
            if (re.test(lines[i])) {
                lines[i] = key + '=' + value;
                found = true;
                changed.push(key);
                break;
            }
        }
        if (!found) {
            lines.push(key + '=' + value);
            added.push(key);
        }
    });
    // 去掉末尾可能的空行再多留一个换行结尾。
    while (lines.length && lines[lines.length - 1] === '') lines.pop();
    const out = lines.join(nl) + nl;
    const tmp = file + '.tmp';
    fs.writeFileSync(tmp, out, 'utf8');
    fs.renameSync(tmp, file);
    return { changed, added };
}

module.exports = { envPath, readKey, writeKeys };
