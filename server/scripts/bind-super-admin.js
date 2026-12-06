/* 把「真实微信 openid」绑定到当前唯一超级管理员（ID44 及其角色记录）。
 *
 * 为什么需要：正式接入真实 AppID 后，微信官方 code2session 返回的 openid 是固定的，
 * 把它绑定到超管 owner_id，该微信扫码登录即稳定识别为超管，不再依赖演示模式的假 openid。
 *
 * 用法：
 *   node scripts/bind-super-admin.js <openid>
 *   node scripts/bind-super-admin.js wx:oABC123...      # 带 wx: 前缀也可
 *
 * openid 来源：配置 WX_APPID/WX_SECRET 后，用目标微信扫码登录一次，
 *   调用 GET /api/auth/session 或看登录返回的 user.id，即为该微信的固定 openid。
 *
 * 行为：同时更新 data/cloud-export.json 与 data/seed.json 中超管（role=super_admin）的
 *   owner_id，并在修改前生成 .bak 备份。演示服务需重启后才会加载新 openid。
 */
const fs = require('fs');
const path = require('path');

const raw = (process.argv[2] || '').trim();
if (!raw) {
  console.error('用法：node scripts/bind-super-admin.js <openid>');
  process.exit(1);
}
const openid = raw.indexOf('wx:') === 0 ? raw : 'wx:' + raw;
if (openid.length < 8) {
  console.error('openid 看起来不合法：' + raw);
  process.exit(1);
}

const dataDir = path.join(__dirname, '..', 'data');
const files = ['cloud-export.json', 'seed.json'];
let changed = 0;

for (const file of files) {
  const target = path.join(dataDir, file);
  if (!fs.existsSync(target)) {
    console.log(`跳过 ${file}：文件不存在`);
    continue;
  }
  const data = JSON.parse(fs.readFileSync(target, 'utf8'));
  const supers = (data.members || []).filter(m => m.role === 'super_admin');
  if (supers.length !== 1) {
    console.log(`跳过 ${file}：超管数量为 ${supers.length}，需恰好 1 个`);
    continue;
  }
  fs.writeFileSync(target + '.bak', fs.readFileSync(target));
  const old = supers[0].owner_id;
  supers[0].owner_id = openid;
  fs.writeFileSync(target, JSON.stringify(data, null, 2));
  console.log(`${file}: ${old} -> ${openid}`);
  changed++;
}

if (!changed) {
  console.error('没有更新任何数据源，绑定失败');
  process.exit(1);
}
console.log(`\n绑定完成。请重启演示服务（node scripts/demo-server.js）后用该微信扫码登录验证。`);
