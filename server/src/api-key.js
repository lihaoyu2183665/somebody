/* 微信支付 APIv2 密钥生成：等价 Python
   secrets.choice(string.ascii_letters + string.digits) 逐字符生成 32 位随机串。
   使用 Node crypto.randomBytes 作熵源，并用拒绝采样消除模偏（256 不是 62 的整数倍），
   保证每个字符均匀且密码学安全。 */

const crypto = require('crypto');

// 与 Python string.ascii_letters + string.digits 一致的顺序。
const ALPHABET = 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789';
const LIMIT = Math.floor(256 / ALPHABET.length) * ALPHABET.length; // 248：丢弃 >=248 的字节
const KEY_LENGTH = 32; // 微信 APIv2 密钥固定 32 位

function generateApiKey() {
    let out = '';
    while (out.length < KEY_LENGTH) {
        const buf = crypto.randomBytes(KEY_LENGTH * 2);
        for (let i = 0; i < buf.length && out.length < KEY_LENGTH; i += 1) {
            const b = buf[i];
            if (b < LIMIT) out += ALPHABET[b % ALPHABET.length];
        }
    }
    return out;
}

module.exports = { generateApiKey, ALPHABET, KEY_LENGTH };
