/* 一体化后端服务（本地联调 / 演示）：把云端导出的真实快照加载进内存，
   用同一进程、同一份数据、同一套权限策略，同时支撑——
     · 小程序前端：微信登录 / 会员建档 / 数据 CRUD / 图片 / 收款
     · 网页维护后台：总览 / 审核 / 改角色 / 收款确认 / 配置
   两端通过不同登录入口接入，但共享 openid + member 体系与同一份内存数据，
   因此后台改动会立即体现在小程序，反之亦然。

   仅用于本地联调 / 演示；生产请用 MySQL + src/index.js。

   运行：node scripts/demo-server.js
   小程序地址：http://<本机IP>:3001    网页后台：http://<本机IP>:3001/admin
   后台账号：admin / demo1234                                            */

const express = require('express');
const path = require('path');
const os = require('os');
const fs = require('fs');
// 与生产入口一致，自动读取 server/.env；该文件被 Git 忽略，仅本地保存密钥。
require('dotenv').config({ path: path.join(__dirname, '..', '.env') });
const crypto = require('crypto');
const jwt = require('jsonwebtoken');
const multer = require('multer');
const policy = require('../src/policy');
const adminPassword = require('../src/admin-password');

// 数据源：本地有真实快照（含个人信息，被 Git 忽略）则优先用；
// 纯净 clone 没有时，回退到入库的脱敏种子，保证开箱即跑。
function loadSnapshot() {
  const candidates = [
    path.join(__dirname, '..', 'data', 'cloud-export.json'),
    path.join(__dirname, '..', 'data', 'seed.json'),
  ];
  for (const file of candidates) {
    if (fs.existsSync(file)) return require(file);
  }
  throw new Error('缺少演示数据源：请将 data/cloud-export.json 或 data/seed.json 放到 server/data/ 下');
}
const snapshot = loadSnapshot();

const PORT = Number(process.env.PORT || 3001);
const HOST = process.env.HOST || '0.0.0.0';
const SECRET = process.env.JWT_SECRET || 'ski-club-demo-only-secret';
const JWT_EXPIRES = '30d';
const ADMIN_USER = process.env.ADMIN_USER || 'admin';
const ADMIN_PASS = process.env.ADMIN_PASSWORD || 'demo1234';
// 微信登录凭证：配置后走官方 code2session 换取真实 openid（身份固定）；
// 留空则保持兼容模式（code 哈希成假 openid，仅本地联调用）。
const WX_APPID = process.env.WX_APPID || '';
const WX_SECRET = process.env.WX_SECRET || '';
// 图片签名地址必须用「局域网 IP」而非 127.0.0.1：小程序在真机上访问 127.0.0.1
// 指向手机自身，图片加载失败。默认取本机首个非回环 IPv4，与 utils/config.js 保持一致；
// 换网络后若 IP 变化，可用环境变量 PUBLIC_BASE_URL 显式覆盖。
function localIPv4() {
  const nets = os.networkInterfaces();
  for (const name of Object.keys(nets)) {
    for (const net of nets[name]) {
      if (net.family === 'IPv4' && !net.internal) return net.address;
    }
  }
  return '127.0.0.1';
}
const PUBLIC_BASE_URL = (process.env.PUBLIC_BASE_URL || '').replace(/\/$/, '')
  || ('http://' + localIPv4() + ':' + PORT);

// 云端/反向代理部署时，图片签名地址应跟随实际访问域名，而不是写死的内网 IP。
// 优先用 PUBLIC_BASE_URL 显式覆盖；否则从本次请求的 Host / X-Forwarded-* 推导，
// 这样本地联调（Host=内网IP）与云端（Host=公网域名）都能正确加载图片。
function requestBaseUrl(req) {
  if (PUBLIC_BASE_URL) return PUBLIC_BASE_URL;
  const proto = String(req.headers['x-forwarded-proto'] || req.protocol || 'http').split(',')[0].trim();
  const host = req.headers['x-forwarded-host'] || req.headers.host;
  return host ? (proto + '://' + host) : PUBLIC_BASE_URL;
}

const TABLES = [
  'members', 'carpool_posts', 'carpool_signups', 'coach_bookings',
  'coach_slots', 'coaches', 'gear_items', 'trip_activities',
  'trip_price_options', 'trip_orders', 'club_payment_settings', 'ski_resorts',
];
const db = {};
TABLES.forEach(t => { db[t] = JSON.parse(JSON.stringify(snapshot[t] || [])); });
const ALLOWED = TABLES.filter(t => t !== 'club_payment_settings').concat(['carpool_signup_contacts']);

const ok = (res, data) => res.json({ data, error: null });
const fail = (res, message, status = 400) => res.status(status).json({ data: null, error: { message } });
const now = () => new Date().toISOString();

function nextId(table) {
  const max = db[table].reduce((m, r) => Math.max(m, Number(r.id) || 0), 0);
  return max + 1;
}

// ---------- 登录态 ----------
function signToken(openid) {
  return jwt.sign({ sub: openid }, SECRET, { expiresIn: JWT_EXPIRES });
}
function openidFrom(req) {
  // 云端反向代理会用平台自己的 sit_ 令牌覆盖 Authorization 头，
  // 因此优先使用未被改写的 X-Ski-Token 头或 query token，最后才退回 Authorization。
  const candidates = [
    req.headers['x-ski-token'],
    req.query && req.query.token,
    (/^Bearer\s+(.+)$/i.exec(req.headers.authorization || '') || [])[1],
  ];
  for (const raw of candidates) {
    if (!raw) continue;
    try {
      const p = jwt.verify(String(raw).trim(), SECRET);
      if (p && p.sub) return p.sub;
    } catch (e) { /* 尝试下一个来源 */ }
  }
  return null;
}
async function codeToOpenid(code) {
  if (!code || typeof code !== 'string') throw new Error('缺少登录 code');
  if (WX_APPID && WX_SECRET) {
    // 正式模式：用真实 AppID/Secret 调微信官方 code2session，拿到固定 openid。
    const url = `https://api.weixin.qq.com/sns/jscode2session?appid=${encodeURIComponent(WX_APPID)}&secret=${encodeURIComponent(WX_SECRET)}&js_code=${encodeURIComponent(code)}&grant_type=authorization_code`;
    const resp = await fetch(url);
    const data = await resp.json();
    if (!data.openid) throw new Error(data.errmsg || '微信登录失败，请检查 AppID/Secret 配置');
    return `wx:${data.openid}`;
  }
  // 兼容模式（未配置凭证）：code 哈希成假 openid，仅本地联调，身份不稳定。
  if (code.indexOf('wx:') === 0) return code;
  return 'wx:dev_' + crypto.createHash('sha256').update(code).digest('hex').slice(0, 24);
}

// 计算 access：形状与 utils/guard.js / src/auth.js 一致。
function loadAccess(openid) {
  const member = openid ? db.members.find(m => m.owner_id === openid) : null;
  let state = 'guest';
  if (member) {
    if ((member.role === 'admin' || member.role === 'super_admin') && member.status === 'active') state = 'admin';
    else if (member.status === 'active') state = 'active';
    else state = member.status || 'draft';
  }
  const isAdmin = state === 'admin';
  const isSuperAdmin = isAdmin && member && member.role === 'super_admin';
  const isCoach = state === 'active' && member && member.role === 'coach';
  const allowed = state === 'active' || state === 'admin';
  return {
    openid: openid || '', state, member: member || null,
    isAdmin, isSuperAdmin, isCoach,
    canCoach: isAdmin || isCoach,
    canView: allowed, canPublish: allowed,
  };
}

const app = express();
app.use(express.json({ limit: '2mb' }));
app.use(express.urlencoded({ extended: true }));

// 所有 /api 请求解析登录态（两种登录入口在此之前处理）。
app.use('/api', (req, res, next) => {
  req.openid = openidFrom(req);
  req.access = loadAccess(req.openid);
  next();
});

// ---------- 健康检查（与生产版一致，便于自检服务是否在线）----------
app.get('/api/health', (req, res) => ok(res, { ok: true, time: now(), mode: 'demo' }));

// ---------- 登录入口 ----------
app.post('/api/auth/wechat-login', async (req, res) => {
  const body = req.body || {};
  console.log('[wechat-login] request appid=' + (body.appid || '(none)') + ' codeLen=' + String(body.code || '').length);
  if (body.appid && WX_APPID && body.appid !== WX_APPID) {
    const message = '小程序AppID与后台配置不一致：客户端=' + body.appid + '，后台=' + WX_APPID + '，请用正确AppID重新预览';
    console.log('[wechat-login] rejected: ' + message);
    return fail(res, message);
  }
  try {
    const openid = await codeToOpenid(body.code);
    console.log('[wechat-login] openid=' + openid);
    const token = signToken(openid);
    return ok(res, { token, user: { id: openid, name: '' } });
  } catch (e) {
    console.log('[wechat-login] failed: ' + (e.message || '微信登录失败'));
    return fail(res, e.message || '微信登录失败');
  }
});
app.post('/api/auth/admin-login', (req, res) => {
  const { username, password } = req.body || {};
  if (!adminPassword.verify(username, password, ADMIN_USER, ADMIN_PASS)) {
    const hint = adminPassword.status().custom ? '账号或密码错误' : '账号或密码错误（演示账号：' + ADMIN_USER + ' / ' + ADMIN_PASS + '）';
    return fail(res, hint);
  }
  const superAdmin = db.members.find(m => m.role === 'super_admin');
  const openid = superAdmin ? superAdmin.owner_id : 'wx:admin';
  return ok(res, { token: signToken(openid), user: { id: openid, name: '俱乐部管理员' } });
});
// 后台密码状态：是否已修改过（不含明文/哈希）。仅管理员可读。
app.get('/api/auth/admin/password-status', (req, res) => {
  if (!req.access.isSuperAdmin) return fail(res, '仅超级管理员可查看', 403);
  return ok(res, adminPassword.status());
});
// 修改后台登录密码：仅超级管理员。需校验原密码，写入加盐哈希文件。
app.post('/api/auth/admin/change-password', (req, res) => {
  if (!req.access.isAdmin) return fail(res, '仅管理员可用', 403);
  if (!req.access.isSuperAdmin) return fail(res, '仅超级管理员可修改登录密码', 403);
  const { oldPassword, newPassword } = req.body || {};
  if (!adminPassword.verify(ADMIN_USER, oldPassword, ADMIN_USER, ADMIN_PASS)) {
    return fail(res, '原密码不正确');
  }
  try {
    const result = adminPassword.update(ADMIN_USER, newPassword);
    return ok(res, { changed: true, updated_at: result.updated_at });
  } catch (e) {
    return fail(res, e.message || '修改失败');
  }
});
app.get('/api/auth/session', (req, res) => {
  if (!req.openid) return ok(res, null);
  return ok(res, {
    token: (req.headers.authorization || '').replace(/^Bearer\s+/i, ''),
    user: { id: req.openid, name: req.access.member ? req.access.member.display_name : '' },
    member: req.access.member,
  });
});
app.post('/api/auth/logout', (req, res) => ok(res, true));

// ---------- 会员 ----------
app.post('/api/members/ensure', (req, res) => {
  if (!req.openid) return fail(res, '请先登录', 401);
  let m = db.members.find(x => x.owner_id === req.openid);
  if (m) return ok(res, m);
  const first = db.members.length === 0;
  const name = (req.body || {}).name || '雪友';
  m = {
    id: nextId('members'), owner_id: req.openid, owner_name: name, display_name: name,
    phone: '', snow_level: 'beginner', role: first ? 'super_admin' : 'member',
    status: first ? 'active' : 'draft', created_at: now(), review_note: null,
  };
  db.members.push(m);
  return ok(res, m);
});
app.get('/api/members/me', (req, res) => {
  if (!req.openid) return fail(res, '请先登录', 401);
  return ok(res, req.access.member || null);
});
const SELF_EDITABLE = new Set([
  'display_name', 'owner_name', 'phone', 'snow_level', 'real_name', 'id_card_no',
  'gender', 'avatar', 'review_note', 'terms_agreed_at', 'status',
]);
// ISO 8601（...Z）归一化，与生产库写入保持一致（本地时区方法，避免读回时区偏移）。
function toDbDatetime(value) {
  if (typeof value !== 'string') return value;
  const t = new Date(value);
  if (isNaN(t.getTime())) return value;
  const pad = (n, len) => String(n).padStart(len || 2, '0');
  return `${t.getFullYear()}-${pad(t.getMonth() + 1)}-${pad(t.getDate())} `
    + `${pad(t.getHours())}:${pad(t.getMinutes())}:${pad(t.getSeconds())}.${pad(t.getMilliseconds(), 3)}`;
}
app.patch('/api/members/me', (req, res) => {
  if (!req.openid) return fail(res, '请先登录', 401);
  const m = req.access.member;
  if (!m) return fail(res, '请先注册会员', 404);
  Object.keys(req.body || {}).forEach(k => {
    let v = req.body[k];
    if (!SELF_EDITABLE.has(k)) return;
    if (k === 'status' && !['draft', 'pending'].includes(v)) return;
    if (k === 'terms_agreed_at') v = toDbDatetime(v);
    m[k] = v;
  });
  return ok(res, m);
});
app.post('/api/members/review/:id', (req, res) => {
  if (!req.access.isAdmin) return fail(res, '仅管理员可用', 403);
  const m = db.members.find(r => String(r.id) === String(req.params.id));
  if (!m) return fail(res, '会员不存在', 404);
  if (m.role === 'super_admin' && !req.access.isSuperAdmin) return fail(res, '无权操作高级管理员');
  const status = (req.body || {}).status;
  if (!['active', 'rejected', 'pending'].includes(status)) return fail(res, '非法审核状态');
  m.status = status;
  m.review_note = (req.body || {}).note || null;
  m.reviewed_at = now();
  return ok(res, m);
});
app.post('/api/members/role/:id', (req, res) => {
  if (!req.access.isAdmin) return fail(res, '仅管理员可用', 403);
  const m = db.members.find(r => String(r.id) === String(req.params.id));
  if (!m) return fail(res, '会员不存在', 404);
  if (m.role === 'super_admin') return fail(res, '高级管理员角色不可更改');
  const role = (req.body || {}).role;
  if (!['member', 'coach', 'admin'].includes(role)) return fail(res, '非法角色');
  m.role = role;
  if (role === 'admin' || role === 'coach') { m.status = 'active'; m.review_note = null; }
  return ok(res, m);
});

// 转让高级管理员：目标升为 super_admin，原超管降为 admin。全程同步处理，始终只有一个超管。
app.post('/api/members/promote/:id', (req, res) => {
  if (!req.access.isAdmin) return fail(res, '仅管理员可用', 403);
  const m = db.members.find(r => String(r.id) === String(req.params.id));
  if (!m) return fail(res, '会员不存在', 404);
  if (m.role === 'super_admin') return fail(res, '该会员已是高级管理员');
  const old = db.members.find(r => r.role === 'super_admin');
  if (old) { old.role = 'admin'; old.reviewed_at = now(); old.reviewed_by = req.openid || 'admin'; }
  m.role = 'super_admin';
  m.status = 'active';
  m.review_note = null;
  m.reviewed_at = now();
  m.reviewed_by = req.openid || 'admin';
  return ok(res, { promoted: m, demoted: old ? old.id : null });
});
app.delete('/api/members/:id', (req, res) => {
  if (!req.access.isAdmin) return fail(res, '仅管理员可用', 403);
  const i = db.members.findIndex(r => String(r.id) === String(req.params.id));
  if (i < 0) return fail(res, '会员不存在', 404);
  if (db.members[i].role === 'super_admin') return fail(res, '高级管理员不可删除');
  db.members.splice(i, 1);
  return ok(res, { removed: 1 });
});

// ---------- 数据访问（内存版权限过滤，等价 policy.js 的 SQL 版）----------
function readVisible(table, access) {
  const uid = access.openid || '';
  const admin = !!access.isAdmin;
  let rows = (db[table] || []).slice();
  switch (table) {
    case 'members':
      if (admin && access.isSuperAdmin) return rows;
      if (admin) return rows.filter(r => r.role !== 'super_admin' || r.owner_id === uid);
      if (!uid) return [];
      return rows.filter(r => r.owner_id === uid || r.role !== 'super_admin');
    case 'carpool_signup_contacts': return rows;
    case 'carpool_posts': case 'coaches': case 'coach_slots': case 'gear_items': case 'trip_activities':
      if (admin) return rows;
      if (!uid) return rows.filter(r => r.review_status === 'approved');
      return rows.filter(r => r.review_status === 'approved' || r.owner_id === uid);
    case 'carpool_signups':
      if (admin) return rows;
      if (!uid) return [];
      return rows.filter(r => r.owner_id === uid || db.carpool_posts.some(p => p.id === r.post_id && p.owner_id === uid));
    case 'coach_bookings':
      if (admin) return rows;
      if (!uid) return [];
      return rows.filter(r => r.owner_id === uid || db.coaches.some(c => c.id === r.coach_id && c.owner_id === uid));
    case 'trip_orders':
      if (admin) return rows;
      if (!uid) return [];
      return rows.filter(r => r.owner_id === uid);
    case 'trip_price_options': return rows;
    case 'ski_resorts': return rows; // 雪场图：公共资料，访客可读
    case 'club_payment_settings': return admin ? rows : [];
    default: return null;
  }
}
function rowVisible(table, row, access) {
  if (!row) return false;
  const uid = access.openid || '';
  if (table === 'carpool_signup_contacts') return true;
  if (table === 'trip_price_options') return true;
  if (table === 'club_payment_settings') return !!access.isAdmin;
  if (access.isAdmin && table === 'members' && access.isSuperAdmin) return true;
  return readVisible(table, access).some(r => String(r.id) === String(row.id));
}
function applyOptions(rows, options) {
  let out = rows.slice();
  const filters = (options && options.filters) || [];
  filters.forEach(f => {
    if (!f || !f.column) return;
    if (f.method === 'in' && Array.isArray(f.value)) out = out.filter(r => f.value.includes(r[f.column]));
    else out = out.filter(r => r[f.column] === f.value);
  });
  const col = (options && options.order) || 'created_at';
  const asc = !!(options && options.ascending);
  out.sort((a, b) => {
    const av = a[col], bv = b[col];
    if (av === bv) return 0;
    const x = av == null ? '' : av, y = bv == null ? '' : bv;
    return (x > y ? 1 : -1) * (asc ? 1 : -1);
  });
  const limit = Math.min(Number((options && options.limit) || 1000), 2000);
  return out.slice(0, limit);
}
app.get('/api/data/:table', (req, res) => {
  const t = req.params.table;
  if (ALLOWED.indexOf(t) < 0) return fail(res, '未知数据表', 404);
  let options = {};
  try { options = req.query.options ? JSON.parse(req.query.options) : {}; } catch (e) { options = {}; }
  let rows = readVisible(t, req.access);
  if (rows === null) return fail(res, '未知数据表', 404);
  rows = applyOptions(rows, options).map(r => policy.projectRow(t, r, req.access));
  return ok(res, rows);
});
app.get('/api/data/:table/:id', (req, res) => {
  const t = req.params.table;
  if (ALLOWED.indexOf(t) < 0) return fail(res, '未知数据表', 404);
  const row = (db[t] || []).find(r => String(r.id) === String(req.params.id));
  if (!rowVisible(t, row, req.access)) return ok(res, null);
  return ok(res, policy.projectRow(t, row, req.access));
});
app.post('/api/data/:table', (req, res) => {
  const t = req.params.table;
  if (ALLOWED.indexOf(t) < 0 || t === 'carpool_signup_contacts') return fail(res, '未知数据表', 404);
  if (!req.openid) return fail(res, '请先登录', 401);
  if (!req.access.canView) return fail(res, '需管理员审核通过后才能使用', 403);
  const perm = policy.canCreate(t, req.access);
  if (!perm.ok) return fail(res, perm.reason);
  const payload = Object.assign({}, req.body || {});
  delete payload.id; delete payload.super_admin_key;
  if (policy.forceOwner(t)) payload.owner_id = req.openid;
  const row = Object.assign({ id: nextId(t), created_at: now() }, payload);
  if (t === 'members' || t === 'club_payment_settings') return fail(res, '该表不支持直接新增');
  db[t].push(row);
  return ok(res, row);
});
app.put('/api/data/:table/:id', (req, res) => {
  const t = req.params.table;
  if (ALLOWED.indexOf(t) < 0 || t === 'carpool_signup_contacts') return fail(res, '未知数据表', 404);
  if (!req.openid) return fail(res, '请先登录', 401);
  const row = (db[t] || []).find(r => String(r.id) === String(req.params.id));
  if (!row) return fail(res, '记录不存在', 404);
  const patch = Object.assign({}, req.body || {});
  const perm = policy.canUpdate(t, row, req.access, patch);
  if (!perm.ok) return fail(res, perm.reason);
  delete patch.id; delete patch.owner_id; delete patch.super_admin_key;
  Object.assign(row, patch);
  return ok(res, row);
});
app.delete('/api/data/:table/:id', (req, res) => {
  const t = req.params.table;
  if (ALLOWED.indexOf(t) < 0 || t === 'carpool_signup_contacts') return fail(res, '未知数据表', 404);
  if (!req.openid) return fail(res, '请先登录', 401);
  const row = (db[t] || []).find(r => String(r.id) === String(req.params.id));
  if (!row) return fail(res, '记录不存在', 404);
  const perm = policy.canDelete(t, row, req.access);
  if (!perm.ok) return fail(res, perm.reason);
  const i = db[t].indexOf(row);
  db[t].splice(i, 1);
  return ok(res, { removed: 1 });
});

// ---------- 收款 ----------
app.get('/api/payment/settings', (req, res) => ok(res, db.club_payment_settings[0] || {}));
app.put('/api/payment/settings', (req, res) => {
  if (!req.access.isAdmin) return fail(res, '仅管理员可用', 403);
  if (!db.club_payment_settings[0]) db.club_payment_settings.push({ id: 1 });
  Object.assign(db.club_payment_settings[0], req.body || {}, { updated_at: now() });
  return ok(res, db.club_payment_settings[0]);
});
app.post('/api/payment/order/:id/paid', (req, res) => {
  if (!req.access.isAdmin) return fail(res, '仅管理员可用', 403);
  const o = db.trip_orders.find(r => String(r.id) === String(req.params.id));
  if (!o) return fail(res, '订单不存在', 404);
  const paid = !!(req.body || {}).paid;
  o.payment_status = paid ? 'paid' : 'unpaid';
  o.paid_at = paid ? now() : null;
  return ok(res, o);
});

// ---------- 总览 ----------
app.get('/api/stats/overview', (req, res) => {
  if (!req.access.isAdmin) return fail(res, '仅管理员可用', 403);
  const names = ['members', 'carpool_posts', 'carpool_signups', 'coaches',
    'coach_slots', 'coach_bookings', 'gear_items', 'trip_activities',
    'trip_price_options', 'trip_orders', 'ski_resorts'];
  const counts = {};
  names.forEach(t => { counts[t] = db[t].length; });
  const roleMap = {};
  db.members.forEach(m => {
    const k = (m.role || 'member') + '|' + (m.status || 'draft');
    roleMap[k] = (roleMap[k] || 0) + 1;
  });
  const roles = Object.keys(roleMap).map(k => {
    const [role, status] = k.split('|');
    return { role, status, n: roleMap[k] };
  });
  const orders = db.trip_orders;
  return ok(res, {
    counts, roles,
    revenue: {
      total: orders.reduce((s, o) => s + (Number(o.amount) || 0), 0),
      paidCount: orders.filter(o => o.payment_status === 'paid').length,
      unpaidCount: orders.filter(o => o.payment_status !== 'paid').length,
    },
    generatedAt: now(),
  });
});

// ---------- 图片 ----------
const uploadDir = path.join(__dirname, '..', 'uploads');
if (!fs.existsSync(uploadDir)) fs.mkdirSync(uploadDir, { recursive: true });
const storage = multer.diskStorage({
  destination: (req, file, cb) => cb(null, uploadDir),
  filename: (req, file, cb) => {
    const ext = path.extname(file.originalname).toLowerCase().replace(/[^.a-z0-9]/g, '') || '.jpg';
    cb(null, Date.now() + '_' + Math.floor(Math.random() * 100000) + ext);
  },
});
const upload = multer({ storage, limits: { fileSize: 5 * 1024 * 1024 } });
// 雪场图专用：雪道图体积大，取消大小上限；其他模块仍为 5MB。
const uploadSkiResort = multer({ storage });
app.post('/api/storage/upload', (req, res, next) => {
  if (!req.openid) return fail(res, '请先登录', 401);
  next();
}, (req, res, next) => {
  const mw = req.query.scene === 'ski_resort' ? uploadSkiResort : upload;
  return mw.single('file')(req, res, next);
}, (req, res) => {
  if (!req.file) return fail(res, '图片上传失败或类型不支持');
  return ok(res, req.file.filename);
});
app.post('/api/storage/signed-urls', (req, res) => {
  const paths = (req.body || {}).paths || [];
  return ok(res, paths.map(p => {
    if (!p) return '';
    if (p.indexOf('preset:') === 0 || /^https?:\/\//i.test(p)) return p;
    return requestBaseUrl(req) + '/uploads/' + path.basename(p);
  }));
});
app.delete('/api/storage/remove', (req, res) => {
  const p = (req.body || {}).path || '';
  if (p && p.indexOf('preset:') !== 0 && !/^https?:\/\//i.test(p)) {
    const target = path.join(uploadDir, path.basename(p));
    if (fs.existsSync(target)) fs.unlinkSync(target);
  }
  return ok(res, true);
});
app.use('/uploads', express.static(uploadDir));

app.use('/api', (req, res) => fail(res, '一体化演示服务不支持该接口：' + req.path, 404));

// ---------- 网页：根路径公开首页 + /admin/ 维护后台 ----------
const publicDir = path.join(__dirname, '..', 'public');
function sendPage(res) {
  let html = fs.readFileSync(path.join(publicDir, 'admin', 'index.html'), 'utf8');
  const banner = '<div style="position:fixed;left:0;right:0;bottom:0;z-index:9999;background:#7c3aed;color:#fff;text-align:center;padding:8px 12px;font:13px/1.5 system-ui,sans-serif">'
    + '一体化演示服务 · 小程序与后台共享同一份内存数据（刷新即还原） · 后台账号 ' + ADMIN_USER + ' / ' + ADMIN_PASS + '</div>';
  html = html.replace('</body>', banner + '</body>');
  res.type('html').send(html);
}
app.get('/admin', (req, res) => res.redirect(301, '/admin/'));
app.get('/admin/', (req, res) => sendPage(res));
app.get('/', (req, res) => res.type('html').send(fs.readFileSync(path.join(publicDir, 'index.html'), 'utf8')));
app.use(express.static(publicDir));

app.listen(PORT, HOST, () => {
  console.log('滑雪俱乐部一体化服务（本地联调/演示）已启动');
  console.log('  小程序 API  : http://<本机IP>:' + PORT + '/api');
  console.log('  网页后台    : http://<本机IP>:' + PORT + '/admin');
  console.log('  后台账号    : ' + ADMIN_USER + ' / ' + ADMIN_PASS);
  console.log('  微信登录    : ' + (WX_APPID && WX_SECRET ? '官方 code2session（已配置 AppID/Secret）' : '兼容模式（未配置密钥）'));
  console.log('  监听        : ' + HOST + ':' + PORT);
});
