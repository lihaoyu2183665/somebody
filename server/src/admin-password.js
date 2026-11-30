/* 网页后台管理员密码：加盐 scrypt 哈希，落到本地文件（含凭据，必须 Git 忽略）。
   未修改过密码时回退到环境变量默认账号/密码，兼容既有部署。
   演示版 demo-server.js 与生产版 routes/auth.js 共用本模块，行为一致。 */

const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const PASSWORD_FILE = process.env.ADMIN_PASSWORD_FILE
  || path.join(__dirname, '..', 'data', 'admin-password.json');

const KEY_LEN = 64;

// 读取已保存的凭据；文件不存在/损坏时返回 null（回退默认密码）。
function readCredential() {
  try {
    if (!fs.existsSync(PASSWORD_FILE)) return null;
    const raw = JSON.parse(fs.readFileSync(PASSWORD_FILE, 'utf8'));
    if (!raw || !raw.hash || !raw.salt) return null;
    return raw;
  } catch (e) {
    return null;
  }
}

// 校验账号密码。username 恒为默认账号（不允许改账号，只改密码）。
// 有自定义哈希时走 scrypt 校验，否则回退默认密码明文比对。
function verify(username, password, defaultUser, defaultPass) {
  if (username !== defaultUser) return false;
  if (typeof password !== 'string' || !password) return false;
  const cred = readCredential();
  if (cred && cred.username === defaultUser) {
    try {
      const hash = crypto.scryptSync(password, cred.salt, KEY_LEN);
      const saved = Buffer.from(cred.hash, 'hex');
      return saved.length === hash.length && crypto.timingSafeEqual(saved, hash);
    } catch (e) {
      return false;
    }
  }
  return password === defaultPass;
}

// 写入新密码（加盐 scrypt），覆盖旧凭据文件。
function update(username, newPassword) {
  if (typeof newPassword !== 'string' || newPassword.length < 6) {
    throw new Error('新密码至少 6 位');
  }
  const salt = crypto.randomBytes(16).toString('hex');
  const hash = crypto.scryptSync(newPassword, salt, KEY_LEN).toString('hex');
  const payload = {
    username,
    hash,
    salt,
    algorithm: 'scrypt',
    updated_at: new Date().toISOString(),
  };
  fs.mkdirSync(path.dirname(PASSWORD_FILE), { recursive: true });
  fs.writeFileSync(PASSWORD_FILE, JSON.stringify(payload, null, 2) + '\n', { mode: 0o600 });
  return { updated_at: payload.updated_at };
}

// 状态：是否已自定义密码（用于后台提示，不泄露哈希）。
function status() {
  const cred = readCredential();
  return {
    custom: !!cred,
    updated_at: cred ? cred.updated_at : null,
  };
}

module.exports = { verify, update, status, readCredential, PASSWORD_FILE };
