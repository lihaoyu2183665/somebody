// 后台每次打开都必须手动输入账号密码：凭证只保存在本次页面内存中，不落本地存储、不从 URL 恢复。
let TOKEN = '';
// 兼容清理：旧版快捷方式可能仍带 ?tk=<token>，仅从地址栏擦除，绝不用于登录。
try {
  if (new URLSearchParams(location.search).has('tk') && history && history.replaceState) {
    const _u = new URL(location.href);
    _u.searchParams.delete('tk');
    history.replaceState(null, '', _u.pathname + _u.search + _u.hash);
  }
} catch (e) { /* 老浏览器不支持 URLSearchParams 时忽略 */ }
// 清理历史版本遗留的本地凭证，避免旧 token 继续残留造成免登录。
try { localStorage.removeItem('ski_admin_token'); } catch (e) {}

let CURRENT_VIEW = 'overview';
let CURRENT_TABLE = '';
let TABLE_CACHE = [];
let EDIT_ID = null;
let IS_SUPER_ADMIN = false;
// 雪道图上传：选择的文件先暂存，点「上传图片」按钮后才真正上传。
let SKI_PENDING_FILES = [];
// 活动管理分类筛选：与小程序「俱乐部参团 / 户外 / 青少年儿童 / 雪票」四分类保持一致。
// all 表示不按分类过滤；老数据无 category 字段时归入 club。
let TRIP_CATEGORY_FILTER = 'all';
const TRIP_CATEGORY_LABELS = { club: '俱乐部参团', outdoor: '户外', kids: '青少年儿童', ticket: '雪票' };
// 二级菜单名称，同时作为活动管理内容区标题，与左侧菜单保持一致。
const TRIP_CATEGORY_TITLES = { all: '全部活动', club: '俱乐部参团', outdoor: '户外', kids: '青少年儿童', ticket: '雪票' };

const $ = id => document.getElementById(id);

function toast(msg) {
  const el = $('toast');
  el.textContent = msg; el.classList.remove('hidden');
  clearTimeout(toast._t);
  toast._t = setTimeout(() => el.classList.add('hidden'), 2200);
}

async function api(path, options = {}) {
  const headers = Object.assign({}, options.headers || {});
  if (TOKEN) headers.Authorization = 'Bearer ' + TOKEN;
  if (options.body && !(options.body instanceof FormData)) headers['Content-Type'] = 'application/json';
  const res = await fetch(path, Object.assign({}, options, {
    headers,
    body: options.body && !(options.body instanceof FormData) ? JSON.stringify(options.body) : options.body,
  }));
  const text = await res.text();
  try {
    return JSON.parse(text);
  } catch (e) {
    return { data: null, error: { message: '服务暂时不可用（HTTP ' + res.status + '），请稍后重试' } };
  }
}

function loginErr(msg) { $('loginErr').textContent = msg || ''; }

// 登录密码框「显示/隐藏」切换：仅改变本次输入框的明文展示，不涉及任何凭证存储。
function toggleLoginPassword() {
  const input = $('loginPass');
  const btn = $('pwdToggle');
  if (!input || !btn) return;
  const show = input.type === 'password';
  input.type = show ? 'text' : 'password';
  btn.classList.toggle('is-visible', show);
  btn.setAttribute('aria-label', show ? '隐藏密码' : '显示密码');
  btn.title = show ? '隐藏密码' : '显示密码';
}

async function login(event) {
  event.preventDefault();
  loginErr('');
  const res = await api('/api/auth/admin-login', {
    method: 'POST',
    body: { username: $('loginUser').value.trim(), password: $('loginPass').value },
  });
  if (res.error) return loginErr(res.error.message);
  TOKEN = res.data.token;
  enterApp();
}

function logout() {
  TOKEN = '';
  $('app').classList.add('hidden');
  $('login').classList.remove('hidden');
}

async function enterApp() {
  $('login').classList.add('hidden');
  $('app').classList.remove('hidden');
  // 仅超级管理员显示「修改密码」入口；普通管理员隐藏。
  try {
    const s = await api('/api/auth/session');
    const m = s.data && s.data.member;
    IS_SUPER_ADMIN = !!(m && m.role === 'super_admin');
  } catch (e) { IS_SUPER_ADMIN = false; }
  const pwdNav = $('navChangePwd');
  if (pwdNav) pwdNav.classList.toggle('hidden', !IS_SUPER_ADMIN);
  const payNav = $('navPayConfig');
  if (payNav) payNav.classList.toggle('hidden', !IS_SUPER_ADMIN);
  loadView('overview');
}

document.querySelectorAll('.nav-item').forEach(btn => {
  btn.addEventListener('click', () => {
    document.querySelectorAll('.nav-item').forEach(b => b.classList.remove('active'));
    btn.classList.add('active');
    // 活动分类二级子菜单：设置分类过滤后再加载；父级「活动管理」保持展开高亮。
    if (btn.dataset.category !== undefined) {
      TRIP_CATEGORY_FILTER = btn.dataset.category;
      const parent = $('navActivities');
      if (parent) parent.classList.add('active');
      loadTable('trip_activities');
      return;
    }
    if (btn.id === 'navActivities') {
      // 点父级「活动管理」：折叠/展开二级分类菜单。
      const subs = $('navActivitySubs');
      const collapsed = subs.classList.toggle('collapsed');
      btn.setAttribute('aria-expanded', collapsed ? 'false' : 'true');
      if (!collapsed) {
        // 展开时回到「全部活动」，高亮并加载。
        TRIP_CATEGORY_FILTER = 'all';
        setActiveSubCategory('all');
        loadTable('trip_activities');
      }
      return;
    }
    if (btn.dataset.view) loadView(btn.dataset.view);
    else if (btn.dataset.table) loadTable(btn.dataset.table);
  });
});

// 高亮指定的活动分类子菜单，其余子菜单取消高亮。
function setActiveSubCategory(category) {
  document.querySelectorAll('.nav-item.subnav').forEach(b => {
    b.classList.toggle('active', b.dataset.category === category);
  });
}

async function loadView(view) {
  CURRENT_VIEW = view; CURRENT_TABLE = '';
  $('viewTitle').textContent = ({ overview: '数据总览', members: '会员管理', password: '修改密码', payconfig: '支付配置', refunds: '退款审核' })[view] || view;
  $('topInfo').textContent = '';
  if (view === 'overview') return renderOverview();
  if (view === 'members') return loadTable('members');
  if (view === 'password') return renderPassword();
  if (view === 'payconfig') return renderPayConfig();
  if (view === 'refunds') return renderRefunds();
}

// 修改后台登录密码：仅超级管理员可用（入口已按角色隐藏，接口再做强校验）。
async function renderPassword() {
  if (!IS_SUPER_ADMIN) {
    $('content').innerHTML = '<div class="panel"><p class="err">仅超级管理员可修改登录密码</p></div>';
    return;
  }
  let statusText = '当前使用默认密码，建议修改。';
  try {
    const r = await api('/api/auth/admin/password-status');
    if (r.data && r.data.custom) statusText = '已设置自定义密码，修改时间：' + (formatTime(r.data.updated_at) || '-');
  } catch (e) {}
  $('content').innerHTML = `
    <div class="panel" style="max-width:560px"><h3>修改后台登录密码</h3>
      <p class="muted">${esc(statusText)}</p>
      <div class="field"><label>原密码</label><input id="pwdOld" type="password" autocomplete="current-password" placeholder="请输入当前登录密码"></div>
      <div class="field"><label>新密码</label><input id="pwdNew" type="password" autocomplete="new-password" placeholder="至少 6 位"></div>
      <div class="field"><label>确认新密码</label><input id="pwdNew2" type="password" autocomplete="new-password" placeholder="再次输入新密码"></div>
      <button class="btn primary" onclick="submitChangePassword()">确认修改</button>
    </div>`;
}

async function submitChangePassword() {
  const oldPassword = $('pwdOld').value;
  const newPassword = $('pwdNew').value;
  const confirm = $('pwdNew2').value;
  if (!oldPassword) return toast('请输入原密码');
  if (newPassword.length < 6) return toast('新密码至少 6 位');
  if (newPassword !== confirm) return toast('两次输入的新密码不一致');
  const res = await api('/api/auth/admin/change-password', {
    method: 'POST', body: { oldPassword, newPassword },
  });
  if (res.error) return toast(res.error.message);
  toast('密码已修改，请使用新密码重新登录');
  setTimeout(() => logout(), 1200);
}

// 支付配置：查看/修改商户号与 APIv2 密钥（仅超级管理员，修改需再次输入后台密码）。
// 保存后服务端延迟重启 ski-api，界面提示稍候刷新验证。
async function renderPayConfig() {
  if (!IS_SUPER_ADMIN) {
    $('content').innerHTML = '<div class="panel"><p class="err">仅超级管理员可管理支付配置</p></div>';
    return;
  }
  $('content').innerHTML = '<div class="panel"><p class="muted">正在读取支付配置…</p></div>';
  let res;
  try {
    res = await api('/api/admin/payment-config');
  } catch (e) {
    $('content').innerHTML = '<div class="panel"><p class="err">读取支付配置失败：' + esc(e.message || '网络异常，请稍后重试') + '</p></div>';
    return;
  }
  if (res.error) {
    $('content').innerHTML = '<div class="panel"><p class="err">' + esc(res.error.message) + '</p></div>';
    return;
  }
  const d = res.data || {};
  const modeText = d.mode === 'v2' ? 'APIv2（MD5）' : (d.mode === 'v3' ? 'APIv3（RSA）' : '未就绪');
  $('content').innerHTML = `
    <div class="panel" style="max-width:640px">
      <h3>微信支付配置</h3>
      <p class="muted">当前支付方式：普通微信支付（JSAPI）。修改后服务会自动重启，请稍候约 5 秒再验证。</p>
      <div class="paycfg-status">
        <div><span class="muted">商户号</span><b>${esc(d.mchId || '未配置')}</b></div>
        <div><span class="muted">API 密钥</span><b>${d.apiKeyConfigured ? esc(d.apiKeyMasked) + '（已配置）' : '未配置'}</b></div>
        <div><span class="muted">回调地址</span><b>${esc(d.notifyUrl || '未配置')}</b></div>
        <div><span class="muted">支付模式</span><b>${esc(modeText)}</b></div>
      </div>
      <hr style="border:none;border-top:1px solid var(--line);margin:16px 0">
      <h4>修改配置</h4>
      <p class="muted">商户号为 10 位数字；API 密钥为 32 位数字或字母。留空的项保持不变。</p>
      <div class="field"><label>新商户号</label><input id="payMchId" placeholder="例如 1011914412（留空不改）"></div>
      <div class="field">
        <label>新 APIv2 密钥</label>
        <div class="key-row">
          <input id="payApiKey" type="text" autocomplete="off" placeholder="32 位数字或字母（留空不改）">
          <button class="btn sm" onclick="generatePayApiKey()" title="用密码学安全随机生成 32 位密钥">生成密钥</button>
          <button class="btn sm" onclick="copyPayApiKey()">复制</button>
        </div>
        <p class="muted" id="payKeyHint" style="margin:5px 0 0">「生成密钥」用密码学安全随机生成 32 位串。生成后请复制到微信商户平台「账户中心 → API安全 → 设置API密钥」填写，并用同一串在下方提交。</p>
      </div>
      <div class="field"><label>后台登录密码（二次确认）</label><input id="payConfirmPwd" type="password" autocomplete="current-password" placeholder="修改配置必须验证"></div>
      <button class="btn primary" onclick="submitPayConfig()">保存并重启服务</button>
    </div>`;
}

async function submitPayConfig() {
  const body = {
    mchId: ($('payMchId').value || '').trim(),
    apiKey: ($('payApiKey').value || '').trim(),
    password: $('payConfirmPwd').value,
  };
  if (!body.mchId && !body.apiKey) return toast('请填写商户号或 API 密钥');
  if (!body.password) return toast('请输入后台登录密码确认');
  const res = await api('/api/admin/payment-config', { method: 'POST', body });
  if (res.error) return toast(res.error.message);
  const d = res.data || {};
  $('content').innerHTML = `
    <div class="panel" style="max-width:640px">
      <h3>配置已保存</h3>
      <p>已更新：${esc((d.saved || []).join('、'))}。</p>
      <p class="muted">${esc(d.message || '服务正在重启')}</p>
      <button class="btn primary" onclick="loadView('payconfig')">重新加载配置验证</button>
    </div>`;
  toast('配置已保存，服务重启中');
}

// 生成密码学安全的 32 位 APIv2 密钥（服务端 crypto.randomBytes），不读取/不改动现有配置。
async function generatePayApiKey() {
  const res = await api('/api/admin/payment-config/generate-key', { method: 'POST', body: {} });
  if (res.error) return toast(res.error.message);
  const key = res.data && res.data.apiKey;
  if (!key) return toast('生成失败，请重试');
  $('payApiKey').value = key;
  const hint = $('payKeyHint');
  if (hint) hint.textContent = '已生成新密钥，请复制到微信商户平台「账户中心 → API安全 → 设置API密钥」填写，并用同一串在下方提交（需输入后台密码）。';
  toast('已生成新密钥，请复制并在商户平台设置');
}

// 复制密钥到剪贴板，方便粘贴到商户平台。
async function copyPayApiKey() {
  const v = ($('payApiKey').value || '').trim();
  if (!v) return toast('请先生成或填写密钥');
  try {
    if (navigator.clipboard && window.isSecureContext) {
      await navigator.clipboard.writeText(v);
    } else {
      const ta = document.createElement('textarea');
      ta.value = v;
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      document.execCommand('copy');
      document.body.removeChild(ta);
    }
    toast('密钥已复制');
  } catch (e) {
    toast('复制失败，请手动选择复制');
  }
}

async function renderOverview() {
  const res = await api('/api/stats/overview');
  if (res.error) return toast(res.error.message);
  const d = res.data;
  const names = { members: '会员', carpool_posts: '拼车信息', carpool_signups: '拼车报名', coaches: '教练', coach_slots: '可约时段', coach_bookings: '课程预约', gear_items: '二手装备', trip_activities: '参团活动', trip_price_options: '价格档位', trip_orders: '参团订单', ski_resorts: '雪场图' };
  // 注：总览统计沿用数据库真实表名 trip_orders（参团订单），与「业务记录」里的展示拆分无关。
  const metrics = Object.keys(names).map(k =>
    `<div class="metric"><div class="label">${names[k]}</div><div class="num">${d.counts[k]}</div></div>`).join('');
  const maxCount = Math.max(1, ...Object.values(d.counts));
  const bars = Object.keys(names).map(k =>
    `<div class="bar-row"><span class="bar-label">${names[k]}</span><div class="bar-track"><div class="bar-fill" style="width:${Math.round(d.counts[k]/maxCount*100)}%"></div></div><span class="bar-num">${d.counts[k]}</span></div>`).join('');
  const roleText = d.roles.map(r => `${r.role}/${r.status}: ${r.n}`).join('　');
  $('content').innerHTML = `
    <div class="metrics">${metrics}</div>
    <div class="panel"><h3>数据分布</h3>${bars}</div>
    <div class="panel"><h3>会员构成</h3><p class="muted">${roleText || '暂无会员'}</p>
      <p>订单总额：<b>¥${d.revenue.total.toFixed(2)}</b>　已支付 ${d.revenue.paidCount} 单　待支付 ${d.revenue.unpaidCount} 单</p>
      <p class="muted">统计时间：${formatTime(d.generatedAt)}</p></div>`;
}

const TABLE_TITLES = {
  members: '会员管理', carpool_posts: '滑雪搭子', trip_activities: '活动管理',
  coaches: '教练平台', gear_items: '二手交易', trip_orders: '订单管理',
  trip_roster: '参团记录',
  carpool_signups: '拼车报名', coach_bookings: '课程预约', ski_resorts: '雪场图',
};
// 参团记录与订单管理共用同一张表 trip_orders：前者按人展开只读，后者按订单一行可做支付操作。
const VIRTUAL_TABLES = { trip_roster: 'trip_orders' };
function realTable(table) { return VIRTUAL_TABLES[table] || table; }

// 详情弹窗的字段中文名（未列出的字段回退显示原始 key）。
const FIELD_LABELS = {
  id: 'ID', owner_id: '发布者标识', owner_name: '发布者', display_name: '昵称',
  real_name: '真实姓名', id_card_no: '身份证号', phone: '手机号', gender: '性别',
  role: '角色', status: '状态', snow_level: '滑雪水平', avatar: '头像',
  terms_agreed_at: '协议签署', created_at: '创建时间', reviewed_at: '审核时间',
  submitted_at: '提交审核时间',
  reviewed_by: '审核人', review_note: '审核备注', review_status: '审核状态',
  title: '标题', kind: '类型', resort: '雪场', depart_place: '出发地',
  depart_time: '出发时间', return_place: '返回地', return_time: '返回时间',
  seats: '座位', contact: '联系方式', transport: '交通方式', fee_rule: '费用规则',
  itinerary: '行程安排', capacity: '名额', deadline: '报名截止', gather_place: '集合地点',
  payment_method: '支付方式', payment_note: '支付说明', fee_note: '费用说明',
  is_official: '官方活动', name: '姓名', years: '教龄', price_per_hour: '时薪',
  specialties: '专长', certificates: '资质证书', bio: '简介',
  category: '分类', condition_type: '成色', price: '价格', original_price: '原价',
  description: '描述', images: '图片', trade_place: '交易地点',
  trip_id: '活动ID', option_name: '档位', amount: '金额', participant_name: '报名人',
  participant_phone: '报名手机', payment_status: '支付状态', post_id: '信息ID',
  coach_id: '教练ID', contact_name: '预约人', contact_phone: '预约手机', level: '水平',
  region: '所在地区', address: '地址', indoor: '室内雪场', sort_order: '排序', updated_at: '更新时间', updated_by: '更新人',
  note: '备注', date: '日期', start_time: '开始时间', end_time: '结束时间',
  slot_id: '时段ID', slot_text: '预约时段', option_id: '档位ID', unit_price: '单价', quantity: '数量',
  out_trade_no: '商户订单号', paid_at: '支付时间', paid_by: '支付人',
  participant_id_card: '报名人身份证', participant_gender: '报名人性别',
};

// 按表覆盖字段中文名（同名 key 在不同表含义不同，如 name 在教练表是姓名、雪场表是雪场名称、价格档位表是档位名称）。
const TABLE_FIELD_LABELS = {
  ski_resorts: { name: '雪场名称' },
  trip_price_options: { name: '档位名称' },
};
function fieldLabel(table, key) {
  return (TABLE_FIELD_LABELS[table] && TABLE_FIELD_LABELS[table][key]) || FIELD_LABELS[key] || key;
}

// 图片类字段：详情弹窗里渲染成缩略图。
const IMAGE_FIELDS = ['images', 'avatar'];
function isImageField(key) { return IMAGE_FIELDS.indexOf(key) >= 0; }

// 各表列定义（key, 标题, 类型）
const COLUMNS = {
  members: [
    ['id','ID'],['display_name','昵称'],['real_name','姓名'],['phone','手机'],['id_card_no','身份证号'],['gender','性别'],
    ['role','角色'],['status','状态'],['snow_level','滑雪水平'],['terms_agreed_at','协议签署'],['created_at','注册时间'],
  ],
  carpool_posts: [['id','ID'],['title','标题'],['kind','类型'],['resort','雪场'],['depart_time','出发'],['seats','座位'],['contact','联系'],['review_status','审核'],['created_at','发布']],
  trip_activities: [['id','ID'],['title','活动'],['category','分类'],['pinned','置顶'],['resort','雪场'],['depart_time','出发'],['capacity','名额'],['is_official','官方'],['review_status','审核'],['created_at','发布']],
  coaches: [['id','ID'],['name','姓名'],['title','头衔'],['years','教龄'],['price_per_hour','时薪'],['review_status','审核'],['created_at','发布']],
  gear_items: [['id','ID'],['title','装备'],['category','分类'],['price','价格'],['status','状态'],['review_status','审核'],['created_at','发布']],
  trip_orders: [['id','ID'],['trip_id','活动'],['option_name','档位'],['amount','金额'],['participant_name','报名人'],['participant_phone','手机'],['payment_status','支付'],['created_at','报名']],
  carpool_signups: [['id','ID'],['post_id','信息'],['owner_name','报名人'],['seats','人数'],['contact','联系'],['created_at','报名']],
  coach_bookings: [['id','ID'],['coach_id','教练'],['contact_name','预约人'],['contact_phone','手机'],['level','水平'],['status','状态'],['created_at','预约']],
  ski_resorts: [['id','ID'],['name','雪场名称'],['region','省份'],['address','地址'],['indoor','室内'],['sort_order','排序'],['updated_at','更新']],
};

// 报名名单展开：一条订单/报名可能含多名报名人（participants_json），管理后台按人一行展示。
// 金额、人数、支付状态等整单字段只在首行显示，续行标记「同上」，避免重复统计或重复操作。
// 参团记录（trip_roster）按人展开只读；订单管理（trip_orders）走 COLUMNS 一单一行、带支付操作。
const ROSTER_COLUMNS = {
  trip_roster: [
    ['id','订单ID'],['trip_id','活动'],['option_name','档位'],['amount','金额(整单)'],
    ['person_name','姓名'],['person_gender','性别'],['person_id','身份证号'],['person_phone','手机'],
    ['payment_status','支付'],['created_at','报名'],
  ],
  carpool_signups: [
    ['id','报名ID'],['post_id','信息'],['person_name','姓名'],['person_gender','性别'],
    ['person_id','身份证号'],['person_phone','手机'],['seats','人数(整单)'],['created_at','报名'],
  ],
};

// 解析报名人明细：优先 participants_json（JSON 字符串/数组），老数据回退单数字段。
function adminParticipants(row) {
  let list = row && row.participants_json;
  if (typeof list === 'string') {
    try { list = JSON.parse(list); } catch (e) { list = null; }
  }
  if (Array.isArray(list) && list.length) {
    return list.map(p => ({
      name: String((p && (p.name || p.real_name)) || '').trim(),
      idCardNo: String((p && (p.idCardNo || p.id_card_no)) || '').trim(),
      phone: String((p && p.phone) || '').trim(),
      gender: String((p && (p.gender || p.genderText)) || '').trim(),
    }));
  }
  const source = row || {};
  const name = String(source.participant_name || source.owner_name || source.contact_name || '').trim();
  if (!name) return [];
  return [{
    name,
    idCardNo: String(source.participant_id_card || '').trim(),
    phone: String(source.participant_phone || source.contact_phone || '').trim(),
    gender: String(source.participant_gender || '').trim(),
  }];
}

function genderText(value) {
  const v = String(value == null ? '' : value).toLowerCase();
  if (v === 'male' || v === 'm' || v === '男') return '男';
  if (v === 'female' || v === 'f' || v === '女') return '女';
  return v ? String(value) : '-';
}

// 滑雪水平：与小程序 utils/ui.js LEVELS 保持一致，会员列表以中文展示。
function snowLevelText(value) {
  const v = String(value == null ? '' : value).toLowerCase();
  if (v === 'beginner') return '初级';
  if (v === 'intermediate') return '中级';
  if (v === 'advanced') return '高级';
  return v ? String(value) : '-';
}

// 把一条报名记录转成若干可见行：每人一行，首行保留整单信息，续行只显示本人信息。
function expandRosterRows(rows) {
  const out = [];
  (rows || []).forEach(r => {
    const people = adminParticipants(r);
    if (!people.length) {
      out.push({ row: r, repeat: false, view: Object.assign({}, r, {
        person_name: r.participant_name || r.owner_name || '未填写',
        person_gender: r.participant_gender || '',
        person_id: r.participant_id_card || '',
        person_phone: r.participant_phone || r.contact_phone || '',
      }) });
      return;
    }
    people.forEach((p, i) => out.push({
      row: r, repeat: i > 0,
      view: Object.assign({}, r, {
        person_name: p.name || '未填写',
        person_gender: p.gender,
        person_id: p.idCardNo,
        person_phone: p.phone,
      }),
    }));
  });
  return out;
}

// 详情弹窗的报名人员区块：每人一行，管理端完整显示姓名/性别/身份证/手机。
function peopleDetailHtml(table, row) {
  if (!ROSTER_COLUMNS[table]) return '';
  const people = adminParticipants(row);
  if (!people.length) return '';
  return `<h4 class="detail-section">报名人员（${people.length} 人）</h4>
    <div class="table-wrap"><table><thead><tr><th>序号</th><th>姓名</th><th>性别</th><th>身份证号</th><th>手机号</th></tr></thead><tbody>${people.map((p, i) =>
      `<tr><td>${i + 1}</td><td>${esc(p.name || '-')}</td><td>${esc(genderText(p.gender))}</td><td>${esc(p.idCardNo || '-')}</td><td>${esc(p.phone || '-')}</td></tr>`).join('')}</tbody></table></div>`;
}

async function loadTable(table) {
  CURRENT_VIEW = 'table'; CURRENT_TABLE = table;
  // 活动管理标题跟随左侧选中的二级分类；其余表沿用各自的标题。
  $('viewTitle').textContent = table === 'trip_activities'
    ? (TRIP_CATEGORY_TITLES[TRIP_CATEGORY_FILTER] || '全部活动')
    : (TABLE_TITLES[table] || table);
  const search = $('tableSearch') ? $('tableSearch').value : '';
  // 参团记录是 trip_orders 的只读视图，数据仍从真实表 trip_orders 读取。
  const res = await api(`/api/data/${realTable(table)}?options=${encodeURIComponent(JSON.stringify({ limit: 1000 }))}`);
  if (res.error) return toast(res.error.message);
  TABLE_CACHE = res.data || [];
  renderTable(table, search);
}

function renderTable(table, search = '') {
  const cols = ROSTER_COLUMNS[table] || COLUMNS[table] || [];
  let rows = TABLE_CACHE;
  // 活动管理按左侧二级菜单选中的分类过滤：老数据无 category 字段时归入「俱乐部参团」。
  if (table === 'trip_activities') {
    rows = rows.filter(r => TRIP_CATEGORY_FILTER === 'all' || (r.category || 'club') === TRIP_CATEGORY_FILTER);
    // 置顶活动优先展示，其余维持发布时间倒序。
    rows.sort((a, b) => (Number(b.pinned) ? 1 : 0) - (Number(a.pinned) ? 1 : 0)
      || String(b.created_at || '').localeCompare(String(a.created_at || '')));
  }
  // 搜索覆盖 participants_json 里的姓名/证件/手机（JSON 原文可被字符串匹配）。
  if (search) rows = rows.filter(r => JSON.stringify(r).toLowerCase().includes(search.toLowerCase()));
  // 报名类表格按人展开；其余表格保持一条记录一行。
  const viewRows = ROSTER_COLUMNS[table] ? expandRosterRows(rows) : rows.map(r => ({ row: r, view: r, repeat: false }));
  const isActivities = table === 'trip_activities';
  // 活动管理支持勾选若干条单独导出：表头全选 + 每行勾选框，勾选状态只存在于当前渲染的表格。
  const checkHead = isActivities ? '<th style="width:36px"><input type="checkbox" id="selectAllRows" title="全选/取消全选" onchange="toggleSelectAll(this.checked)"></th>' : '';
  const head = checkHead + cols.map(c => `<th>${c[1]}</th>`).join('') + '<th>操作</th>';
  const body = viewRows.map(v => {
    const r = v.row;
    const checkCell = isActivities ? `<td><input type="checkbox" class="row-select" data-id="${r.id}" onchange="updateSelectedCount()"></td>` : '';
    // 续行只保留「查看」整单详情；收款/删除等操作只在首行出现，避免对同一订单重复操作。
    const rowActions = v.repeat ? '' : actions(table, r);
    return `<tr>${checkCell}${cols.map(c => `<td>${cell(v.view[c[0]], c[0], v.repeat)}</td>`).join('')}<td><div class="row-actions"><button class="btn sm" onclick="viewDetail('${table}',${r.id})">查看</button>${rowActions}</div></td></tr>`;
  }).join('');
  const addBtn = table === 'ski_resorts'
    ? `<button class="btn primary" onclick="editSkiResort()">＋ 新增雪场</button>` : '';
  // 活动管理：先勾选再导出，仅勾选的行进入 Excel；未勾选时给出提示。
  const exportBtn = isActivities
    ? `<span id="selectedCount" class="muted">已选 0 条</span>
       <button class="btn" onclick="clearSelection()">清空勾选</button>
       <button class="btn primary" onclick="exportActivitiesExcel()">⇩ 导出选中 Excel</button>` : '';
  $('content').innerHTML = `
    <div class="toolbar">
      <input id="tableSearch" placeholder="搜索..." value="${search.replace(/"/g,'&quot;')}">
      <button class="btn" onclick="loadTable('${table}')">刷新</button>
      ${exportBtn}
      ${addBtn}
      <span class="muted">${ROSTER_COLUMNS[table] ? `共 ${viewRows.length} 人 / ${rows.length} 条报名` : `共 ${rows.length} 条`}</span>
    </div>
    <div class="table-wrap"><table><thead><tr>${head}</tr></thead><tbody>${body || `<tr><td colspan="${cols.length + (isActivities ? 2 : 1)}">暂无数据</td></tr>`}</tbody></table></div>`;
  $('tableSearch').addEventListener('input', e => {
    clearTimeout(renderTable._t);
    renderTable._t = setTimeout(() => renderTable(table, e.target.value), 200);
  });
  $('tableSearch').addEventListener('keydown', e => { if (e.key === 'Enter') loadTable(table); });
}

// 导出活动为 Excel：仅导出当前表格中勾选的活动，导出全部字段（中文表头）。
// 值做可读化处理：分类 / 审核 / 状态 / 官方 / 性别 / 角色 / 支付方式转成中文，其余保留原值不截断。
function exportCellText(table, key, value) {
  if (value === null || value === undefined || value === '') return '';
  if (key === 'category') return TRIP_CATEGORY_LABELS[value] || value;
  if (key === 'review_status') return ({ approved: '通过', rejected: '驳回', pending: '待审核' })[value] || value;
  if (key === 'payment_status') return ({ paid: '已付', unpaid: '未付' })[value] || value;
  if (key === 'is_official') return value ? '官方' : '普通';
  if (key === 'pinned') return Number(value) === 1 ? '置顶' : '否';
  if (key === 'indoor') return Number(value) === 1 ? '室内' : '室外';
  if (key === 'gender') return ({ male: '男', female: '女' })[value] || value;
  if (key === 'snow_level') return snowLevelText(value);
  if (key === 'role') return roleText(value);
  if (key === 'status') return ({ active: '正常', open: '开放中', on_sale: '在售', draft: '草稿', pending: '待处理', closed: '已结束' })[value] || value;
  if (key === 'payment_method') return ({ offline: '线下支付', online: '在线支付' })[value] || value;
  // 时间字段导出时也统一为本地时区的 年-月-日 时:分:秒，与页面显示一致。
  const formatted = formatTime(value);
  if (formatted !== value) return formatted;
  return typeof value === 'object' ? JSON.stringify(value) : String(value);
}

// 勾选辅助：全选/取消当前可见行，并同步计数。勾选状态仅存于 DOM，重渲染后自动清空。
function updateSelectedCount() {
  const el = $('selectedCount');
  if (!el) return;
  const checked = document.querySelectorAll('.row-select:checked').length;
  const total = document.querySelectorAll('.row-select').length;
  el.textContent = `已选 ${checked} / ${total} 条`;
  const all = $('selectAllRows');
  if (all) all.checked = total > 0 && checked === total;
}
function toggleSelectAll(checked) {
  document.querySelectorAll('.row-select').forEach(cb => { cb.checked = checked; });
  updateSelectedCount();
}
function clearSelection() {
  document.querySelectorAll('.row-select').forEach(cb => { cb.checked = false; });
  updateSelectedCount();
}

function exportActivitiesExcel() {
  if (!window.Xlsx || typeof window.Xlsx.buildWorkbook !== 'function') {
    return toast('导出组件未加载，请刷新页面重试');
  }
  const table = 'trip_activities';
  // 仅导出勾选中的活动：按 checkbox 的 data-id 从缓存取回原始行。
  const selectedIds = Array.from(document.querySelectorAll('.row-select:checked')).map(cb => String(cb.dataset.id));
  if (!selectedIds.length) return toast('请先勾选要导出的活动');
  const rows = TABLE_CACHE.filter(r => selectedIds.includes(String(r.id)));
  if (!rows.length) return toast('勾选的活动已不存在，请刷新后重试');

  // 列顺序：先按 COLUMNS 定义的展示列，再补充其余所有出现过的字段，保证不丢数据。
  const preferred = (COLUMNS[table] || []).map(c => c[0]);
  const seen = {};
  const keys = [];
  preferred.forEach(k => { if (!seen[k]) { seen[k] = true; keys.push(k); } });
  rows.forEach(r => Object.keys(r).forEach(k => { if (!seen[k]) { seen[k] = true; keys.push(k); } }));

  const columns = keys.map(k => ({ title: fieldLabel(table, k), width: k === 'title' || k === 'itinerary' || k === 'fee_note' ? 36 : 18 }));
  const body = rows.map(r => keys.map(k => exportCellText(table, k, r[k])));
  const sheet = {
    name: '勾选活动',
    columns,
    rows: body,
  };
  try {
    const buffer = window.Xlsx.buildWorkbook([sheet]);
    const blob = new Blob([buffer], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    const stamp = new Date().toISOString().slice(0, 10);
    link.href = url;
    link.download = `活动_${sheet.name}_${stamp}.xlsx`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    toast(`已导出勾选的 ${rows.length} 条活动`);
  } catch (e) {
    toast('导出失败：' + (e && e.message ? e.message : '未知错误'));
  }
}

function cell(value, key, repeat) {
  // 名单续行：整单级字段只在首行显示，续行标记「同上」，避免金额/人数被重复统计。
  if (repeat && ['id','trip_id','post_id','option_name','amount','seats','payment_status','created_at'].indexOf(key) >= 0) {
    return '<span class="muted">↳ 同上</span>';
  }
  if (key === 'person_gender' || key === 'gender') return genderText(value);
  if (key === 'snow_level') return snowLevelText(value);
  if (value === null || value === undefined || value === '') return '<span class="muted">-</span>';
  if (key === 'review_status') {
    const cls = value === 'approved' ? 'green' : value === 'rejected' ? 'red' : 'amber';
    const txt = value === 'approved' ? '通过' : value === 'rejected' ? '驳回' : '待审核';
    return `<span class="tag ${cls}">${txt}</span>`;
  }
  if (key === 'payment_status') return `<span class="tag ${value==='paid'?'green':'amber'}">${value==='paid'?'已付':'未付'}</span>`;
  if (key === 'status') {
    const cls = ['active','open','approved','on_sale','paid'].includes(value) ? 'green' : ['draft','pending'].includes(value) ? 'amber' : 'gray';
    return `<span class="tag ${cls}">${value}</span>`;
  }
  if (key === 'role') return `<span class="tag blue">${roleText(value)}</span>`;
  if (key === 'is_official') return value ? '<span class="tag blue">官方</span>' : '-';
  if (key === 'pinned') return Number(value) === 1 ? '<span class="tag blue">置顶</span>' : '-';
  if (key === 'category') {
    return `<span class="tag blue">${TRIP_CATEGORY_LABELS[value] || (value || '俱乐部参团')}</span>`;
  }
  if (key === 'indoor') return Number(value) === 1 ? '<span class="tag amber">室内</span>' : '<span class="muted">室外</span>';
  if (key === 'terms_agreed_at') return '<span class="tag green">已签署</span>';
  // 时间字段在列表里也按本地时区显示，避免 ISO 串被截断且时区不准。
  const formatted = formatTime(value);
  const s = String(formatted);
  return s.length > 22 ? s.slice(0, 22) + '…' : s;
}

function roleText(role) { return ({ super_admin: '高级管理员', admin: '管理员', coach: '教练', member: '会员' })[role] || role; }

// 把后端返回的 ISO 8601 UTC 时间（如 2026-12-15T08:43:21.828Z）按浏览器本地时区
// 格式化为「年-月-日 时:分:秒」24 小时制（YYYY-MM-DD HH:mm:ss），去掉毫秒与 Z。
// 本地时区显示才与用户的实际时间一致；非 ISO 字符串原样返回，避免误伤普通文本/证件号。
function formatTime(value) {
  if (typeof value !== 'string') return value;
  const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.\d+)?(Z|[+-]\d{2}:?\d{2})$/.exec(value);
  if (!m) return value;
  const d = new Date(value);
  if (isNaN(d.getTime())) return value;
  const pad = n => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} `
       + `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
}

// 解析图片字段：兼容 JSON 字符串、数组、单路径；过滤掉 preset: 卡通头像。
function imagePaths(value) {
  if (value === null || value === undefined || value === '') return [];
  let list = value;
  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (trimmed.indexOf('[') === 0) {
      try { list = JSON.parse(trimmed); } catch (e) { list = [value]; }
    } else {
      list = [value];
    }
  }
  if (!Array.isArray(list)) list = [list];
  return list.filter(p => p && typeof p === 'string' && p.indexOf('preset:') !== 0);
}

// 把一行渲染成完整的详情字段：每个字段都显示完整原始值（不截断、不丢时间），
// 状态/角色等额外给出可读中文标签，图片字段单独交给图片区渲染。
function detailFields(row, table) {
  // deactivated_* 三个字段为早期云端模型遗留、当前无任何写入逻辑；super_admin_key 为内部生成列。详情里隐藏不展示。
  // participants_json 是多名报名人的原始 JSON，详情里改由 peopleDetailHtml() 逐人可读展示。
  const skip = { images: true, avatar: true, participants_json: true, deactivated_at: true, deactivated_by: true, deactivation_reason: true, super_admin_key: true };
  const tagged = ['review_status', 'payment_status', 'status', 'role', 'is_official', 'terms_agreed_at'];
  return Object.keys(row).filter(k => !skip[k]).map(k => {
    const label = fieldLabel(table, k);
    const raw = row[k];
    if (raw === null || raw === undefined || raw === '') {
      return `<div class="detail-row"><span class="detail-label">${esc(label)}</span><span class="muted">-</span></div>`;
    }
    // 完整值，绝不截断（长文本、证件号等全部可见）；ISO 时间转为本地时区的年-月-日 时:分:秒。
    const text = `<div class="detail-text">${esc(formatTime(raw))}</div>`;
    // 性别/滑雪水平在详情里也以中文展示，与会员列表一致。
    const shown = (k === 'gender' || k === 'person_gender') ? `<div class="detail-text">${esc(genderText(raw))}</div>`
      : (k === 'snow_level') ? `<div class="detail-text">${esc(snowLevelText(raw))}</div>`
      : text;
    const prefix = tagged.indexOf(k) >= 0 ? cell(raw, k) + ' ' : '';
    return `<div class="detail-row"><span class="detail-label">${esc(label)}</span><span class="detail-value">${prefix}${shown}</span></div>`;
  }).join('');
}

// 拼车报名详情的活动关联区块：展示这条报名所属的滑雪搭子活动（发布者 + 活动详情）。
// 后端只下发展示型字段；这里逐项转义后展示，敏感字段一律不出现。
function relatedPostHtml(row) {
  const p = row && row.relatedPost;
  if (!p) {
    return `<h4 class="detail-section">所属活动</h4><p class="muted">信息 ID ${esc(row && row.post_id || '-')} 对应的活动不存在或已被删除</p>`;
  }
  const lines = [
    ['活动ID', p.id], ['活动标题', p.title], ['发布者', p.ownerName || p.ownerId],
    ['发布者标识', p.ownerId], ['类型', p.kind], ['雪场', p.resort],
    ['出发地', p.departPlace], ['出发时间', p.departTime],
    ['返回地', p.returnPlace], ['返回时间', p.returnTime],
    ['座位', p.seats], ['交通方式', p.transport], ['费用规则', p.feeRule],
    ['联系方式', p.contact], ['行程安排', p.itinerary],
    ['审核状态', p.reviewStatus], ['发布时间', p.createdAt],
  ];
  const fields = lines.map(item => {
    const raw = item[1];
    const val = (raw === null || raw === undefined || raw === '') ? '<span class="muted">-</span>'
      : `<div class="detail-text">${esc(formatTime(raw))}</div>`;
    return `<div class="detail-row"><span class="detail-label">${esc(item[0])}</span><span class="detail-value">${val}</span></div>`;
  }).join('');
  return `<h4 class="detail-section">所属活动 · 滑雪搭子 #${esc(p.id)}</h4>
    <div class="detail-fields">${fields}</div>
    <div class="detail-actions"><button class="btn sm" onclick="viewRelatedCarpoolPost(${p.id})">查看活动详情</button></div>`;
}

// 从拼车报名详情跳到关联活动详情：单独读取活动行，不覆盖当前报名列表缓存。
async function viewRelatedCarpoolPost(id) {
  const res = await api('/api/data/carpool_posts?options=' + encodeURIComponent(JSON.stringify({
    filters: [{ column: 'id', method: 'eq', value: id }], limit: 1,
  })));
  if (res.error) return toast(res.error.message);
  const p = res.data && res.data[0];
  if (!p) return toast('未找到该活动，可能已被删除');
  await viewDetail('carpool_posts', id, p);
}

// 把 carpool_posts 原始行归一化为报名详情所用的展示结构（兼容缓存缺失时的补查）。
function toRelatedPost(p) {
  if (!p) return null;
  return {
    id: p.id, title: p.title || '', ownerId: p.owner_id || '', ownerName: p.owner_name || '',
    kind: p.kind || '', resort: p.resort || '', departPlace: p.depart_place || '',
    departTime: p.depart_time || '', returnPlace: p.return_place || '', returnTime: p.return_time || '',
    seats: p.seats, contact: p.contact || '', transport: p.transport || '', feeRule: p.fee_rule || '',
    itinerary: p.itinerary || '', reviewStatus: p.review_status || '', createdAt: p.created_at || '',
  };
}

// 后台详情：查看某条记录的全部字段与图片。sourceRow 用于从关联活动跳转时直接传入行，避免污染列表缓存。
async function viewDetail(table, id, sourceRow) {
  const row = sourceRow || TABLE_CACHE.find(r => String(r.id) === String(id));
  if (!row) return toast('未找到该记录，请刷新后重试');
  // 拼车报名详情：列表接口已批量附带关联活动，优先使用缓存；缓存缺失时按 ID 补查，
  // 避免用户直接刷新后台详情或列表数据过期时看不到活动信息。
  if (table === 'carpool_signups' && row.post_id && !row.relatedPost) {
    const res = await api('/api/data/carpool_posts?options=' + encodeURIComponent(JSON.stringify({
      filters: [{ column: 'id', method: 'eq', value: row.post_id }], limit: 1,
    })));
    if (!res.error && res.data && res.data.length) row.relatedPost = toRelatedPost(res.data[0]);
  }
  $('modalTitle').textContent = `${TABLE_TITLES[table] || table} · 详情 #${row.id}`;
  $('modalSave').classList.add('hidden');
  document.querySelector('.modal-card').classList.add('wide');
  const imgRows = [];
  ['images', 'avatar'].forEach(key => {
    const paths = imagePaths(row[key]);
    if (paths.length) imgRows.push({ key, paths });
  });
  let imagesHtml = '<p class="muted">暂无图片</p>';
  if (imgRows.length) {
    const all = imgRows.reduce((acc, r) => acc.concat(r.paths), []);
    const res = await api('/api/storage/signed-urls', { method: 'POST', body: { paths: all, withThumb: true } });
    const signed = (res && res.data) || all.map(u => ({ url: u, thumb: '' }));
    // 兼容旧返回（字符串数组）：统一成 {url, thumb}。
    const urls = signed.map(u => (typeof u === 'string' ? { url: u, thumb: '' } : u));
    let cursor = 0;
    imagesHtml = imgRows.map(r => {
      const group = r.paths.map(() => urls[cursor++] || { url: '', thumb: '' });
      // 缩略图优先：列表只加载小图，点击 <a> 仍打开原图大图；无缩略图（如 preset/外链/历史图）时回退原图。
      return `<div class="detail-img-group"><div class="detail-label">${esc(fieldLabel(table, r.key))}</div><div class="detail-imgs">${group.map(g => {
        const preview = g.thumb || g.url;
        const onerror = g.thumb ? ` onerror="this.onerror=null;this.src='${esc(g.url)}'"` : '';
        return `<a href="${esc(g.url)}" target="_blank" rel="noopener" title="点击查看原图"><img src="${esc(preview)}" alt="图片" loading="lazy"${onerror}></a>`;
      }).join('')}</div></div>`;
    }).join('');
  }
  $('modalBody').innerHTML = `
    <div class="detail-fields">${detailFields(row, table)}</div>
    ${table === 'carpool_signups' ? relatedPostHtml(row) : ''}
    ${peopleDetailHtml(table, row)}
    <h4 class="detail-section">图片</h4>${imagesHtml}`;
  $('modal').classList.remove('hidden');
}

function actions(table, row) {
  if (table === 'members') {
    if (row.role === 'super_admin') return '<span class="tag blue">最高权限</span>';
    let html = '';
    if (row.status === 'pending' || row.status === 'draft') {
      html += `<button class="btn sm" onclick="reviewMember(${row.id},'active')">通过</button> `;
      html += `<button class="btn sm" onclick="reviewMember(${row.id},'rejected')">驳回</button> `;
    }
    html += `<select class="btn sm" onchange="setRole(${row.id},this.value)" style="max-width:96px">
      <option value="">改角色</option>
      <option value="member" ${row.role==='member'?'selected':''}>会员</option>
      <option value="coach" ${row.role==='coach'?'selected':''}>教练</option>
      <option value="admin" ${row.role==='admin'?'selected':''}>管理员</option>
    </select> `;
    html += `<button class="btn sm danger" onclick="delMember(${row.id})">删除</button>`;
    return html;
  }
  if (table === 'trip_activities') {
    const rev = row.review_status === 'approved'
      ? `<button class="btn sm" onclick="reviewContent('${table}',${row.id},'rejected')">下架</button>`
      : `<button class="btn sm" onclick="reviewContent('${table}',${row.id},'approved')">通过</button>`;
    const pin = Number(row.pinned) === 1
      ? `<button class="btn sm" onclick="togglePin(${row.id},0)">取消置顶</button>`
      : `<button class="btn sm" onclick="togglePin(${row.id},1)">设为置顶</button>`;
    return `${pin} ${rev} <button class="btn sm danger" onclick="delRow('${table}',${row.id})">删除</button>`;
  }
  if (['carpool_posts','coaches','gear_items'].includes(table)) {
    const rev = row.review_status === 'approved'
      ? `<button class="btn sm" onclick="reviewContent('${table}',${row.id},'rejected')">下架</button>`
      : `<button class="btn sm" onclick="reviewContent('${table}',${row.id},'approved')">通过</button>`;
    return `${rev} <button class="btn sm danger" onclick="delRow('${table}',${row.id})">删除</button>`;
  }
  // 参团记录：按人展开的报名台账，只读，不提供收款/删除等操作。
  if (table === 'trip_roster') return '';
  if (table === 'trip_orders') {
    // 订单管理：一单一行。未付款订单可「重新拉起付款」（生成小程序码供报名人扫码补付）。
    const repay = row.payment_status === 'paid' ? ''
      : `<button class="btn sm" onclick="repayOrder(${row.id})">重新拉起付款</button> `;
    const pay = row.payment_status === 'paid'
      ? `<button class="btn sm" onclick="setPaid(${row.id},false)">撤销收款</button>`
      : `<button class="btn sm" onclick="setPaid(${row.id},true)">确认收款</button>`;
    return `${repay}${pay} <button class="btn sm danger" onclick="delRow('${table}',${row.id})">删除</button>`;
  }
  if (table === 'ski_resorts') {
    return `<button class="btn sm" onclick="editSkiResort(${row.id})">编辑</button> <button class="btn sm danger" onclick="delRow('${table}',${row.id})">删除</button>`;
  }
  return `<button class="btn sm danger" onclick="delRow('${table}',${row.id})">删除</button>`;
}

async function reviewMember(id, status) {
  const res = await api(`/api/members/review/${id}`, { method: 'POST', body: { status, note: '' } });
  if (res.error) return toast(res.error.message);
  toast('审核已更新'); loadTable('members');
}
async function setRole(id, role) {
  if (!role) return;
  const res = await api(`/api/members/role/${id}`, { method: 'POST', body: { role } });
  if (res.error) { toast(res.error.message); return loadTable('members'); }
  toast('角色已更新'); loadTable('members');
}
async function delMember(id) {
  if (!confirm('确认删除该会员档案？此操作不可恢复。')) return;
  const res = await api(`/api/members/${id}`, { method: 'DELETE' });
  if (res.error) return toast(res.error.message);
  toast('已删除'); loadTable('members');
}
async function reviewContent(table, id, status) {
  const res = await api(`/api/data/${table}/${id}`, { method: 'PUT', body: { review_status: status } });
  if (res.error) return toast(res.error.message);
  toast('审核状态已更新'); loadTable(table);
}
// 分类置顶：每个分类最多一个置顶活动，服务端自动取消同分类旧置顶。
async function togglePin(id, pinned) {
  const tip = pinned ? '设为该分类置顶活动？同分类原有置顶将自动取消。' : '取消该活动的置顶？';
  if (!confirm(tip)) return;
  const res = await api(`/api/data/trip_activities/${id}`, { method: 'PUT', body: { pinned } });
  if (res.error) return toast(res.error.message);
  toast(pinned ? '已置顶' : '已取消置顶'); loadTable('trip_activities');
}
async function delRow(table, id) {
  if (!confirm('确认删除这条记录？此操作不可恢复。')) return;
  const res = await api(`/api/data/${realTable(table)}/${id}`, { method: 'DELETE' });
  if (res.error) return toast(res.error.message);
  toast('已删除'); loadTable(table);
}
// ---------- 雪场图录入 ----------
// 省份 → 主要城市（含国内主要滑雪目的地）。地区在库里仍以「省份 · 城市」字符串存储，
// 小程序端无需改动；这里只把录入控件从自由输入改为两级下拉，避免地区写法混乱。
const SKI_REGIONS = {
  '北京': ['北京'],
  '天津': ['天津'],
  '河北': ['石家庄', '张家口', '承德', '秦皇岛', '唐山', '保定', '邯郸', '邢台', '廊坊', '衡水', '沧州'],
  '山西': ['太原', '大同', '忻州', '朔州', '晋中', '长治', '晋城', '临汾', '运城', '吕梁'],
  '内蒙古': ['呼和浩特', '包头', '呼伦贝尔', '赤峰', '乌兰察布', '兴安盟', '锡林郭勒', '鄂尔多斯', '巴彦淖尔', '乌海'],
  '辽宁': ['沈阳', '大连', '鞍山', '抚顺', '本溪', '丹东', '锦州', '营口', '阜新', '辽阳', '盘锦', '铁岭', '朝阳', '葫芦岛'],
  '吉林': ['长春', '吉林', '松江河', '白山', '延边', '四平', '通化', '辽源', '松原', '白城'],
  '黑龙江': ['哈尔滨', '尚志', '齐齐哈尔', '牡丹江', '佳木斯', '大庆', '伊春', '双鸭山', '七台河', '鹤岗', '黑河', '绥化', '大兴安岭'],
  '上海': ['上海'],
  '江苏': ['南京', '苏州', '无锡', '常州', '徐州', '扬州', '南通', '盐城', '淮安', '连云港', '泰州', '镇江', '宿迁'],
  '浙江': ['杭州', '宁波', '温州', '嘉兴', '湖州', '绍兴', '金华', '衢州', '舟山', '台州', '丽水'],
  '安徽': ['合肥', '芜湖', '蚌埠', '淮南', '马鞍山', '安庆', '黄山', '滁州', '阜阳', '宿州', '六安', '亳州', '池州', '宣城'],
  '福建': ['福州', '厦门', '泉州', '漳州', '莆田', '三明', '南平', '龙岩', '宁德', '平潭'],
  '江西': ['南昌', '九江', '赣州', '上饶', '宜春', '吉安', '抚州', '萍乡', '景德镇', '新余', '鹰潭'],
  '山东': ['济南', '青岛', '淄博', '枣庄', '东营', '烟台', '潍坊', '济宁', '泰安', '威海', '日照', '临沂', '德州', '聊城', '滨州', '菏泽'],
  '河南': ['郑州', '开封', '洛阳', '平顶山', '安阳', '鹤壁', '新乡', '焦作', '濮阳', '许昌', '漯河', '三门峡', '南阳', '商丘', '信阳', '周口', '驻马店', '济源'],
  '湖北': ['武汉', '黄石', '襄阳', '宜昌', '荆州', '荆门', '鄂州', '孝感', '黄冈', '咸宁', '随州', '恩施', '仙桃', '潜江', '天门'],
  '湖南': ['长沙', '株洲', '湘潭', '衡阳', '邵阳', '岳阳', '常德', '张家界', '益阳', '郴州', '永州', '怀化', '娄底', '湘西'],
  '广东': ['广州', '深圳', '珠海', '汕头', '佛山', '韶关', '河源', '梅州', '惠州', '汕尾', '东莞', '中山', '江门', '阳江', '湛江', '茂名', '肇庆', '清远', '潮州', '揭阳', '云浮'],
  '广西': ['南宁', '柳州', '桂林', '梧州', '北海', '防城港', '钦州', '贵港', '玉林', '百色', '贺州', '河池', '来宾', '崇左'],
  '海南': ['海口', '三亚', '三沙', '儋州'],
  '重庆': ['重庆'],
  '四川': ['成都', '阿坝', '甘孜', '凉山', '绵阳', '德阳', '宜宾', '泸州', '乐山', '南充', '达州', '雅安', '广元', '攀枝花'],
  '贵州': ['贵阳', '遵义', '六盘水', '安顺', '毕节', '铜仁', '黔西南', '黔东南', '黔南'],
  '云南': ['昆明', '曲靖', '玉溪', '保山', '昭通', '丽江', '普洱', '临沧', '楚雄', '红河', '文山', '西双版纳', '大理', '德宏', '怒江', '迪庆'],
  '西藏': ['拉萨', '日喀则', '昌都', '林芝', '山南', '那曲', '阿里'],
  '陕西': ['西安', '宝鸡', '咸阳', '铜川', '渭南', '延安', '汉中', '榆林', '安康', '商洛', '杨凌'],
  '甘肃': ['兰州', '嘉峪关', '金昌', '白银', '天水', '武威', '张掖', '平凉', '酒泉', '庆阳', '定西', '陇南', '临夏', '甘南'],
  '青海': ['西宁', '海东', '海北', '黄南', '海南', '果洛', '玉树', '海西'],
  '宁夏': ['银川', '石嘴山', '吴忠', '固原', '中卫'],
  '新疆': ['乌鲁木齐', '阿勒泰', '伊犁', '昌吉', '哈密', '吐鲁番', '喀什', '阿克苏'],
  '中国台湾': ['台北', '新北', '台中', '台南', '高雄', '桃园', '花莲', '南投'],
  '中国香港': ['中国香港'],
  '中国澳门': ['中国澳门'],
};

// 解析库中已有的「省份 · 城市」字符串，兼容历史上手填的旧数据。
function splitSkiRegion(region) {
  const parts = String(region || '').split(/\s*·\s*/).filter(Boolean);
  return { province: parts[0] || '', city: parts.slice(1).join(' · ') };
}
// 省份下拉变更时联动刷新城市下拉。
function onSkiProvinceChange() {
  const sel = $('ski_city');
  if (!sel) return;
  const cities = SKI_REGIONS[$('ski_province').value] || [];
  sel.innerHTML = '<option value="">请选择城市</option>' + cities.map(c => `<option value="${esc(c)}">${esc(c)}</option>`).join('');
}

async function editSkiResort(id) {
  const row = id ? TABLE_CACHE.find(r => String(r.id) === String(id)) : null;
  SKI_EDIT_ID = row ? row.id : null;
  SKI_UPLOADS = row ? imagePaths(row.images).slice() : [];
  SKI_PENDING_FILES = [];
  $('modalTitle').textContent = row ? `编辑雪场图 #${row.id}` : '新增雪场';
  $('modalSave').classList.remove('hidden');
  $('modalSave').onclick = saveSkiResort;
  document.querySelector('.modal-card').classList.remove('wide');
  const v = (k, d) => esc(row && row[k] != null ? row[k] : (d || ''));
  const current = splitSkiRegion(row && row.region);
  const provinces = Object.keys(SKI_REGIONS);
  // 旧数据里若存在预置列表外的省份/城市，临时补进选项，保证编辑时能原样回填。
  if (current.province && provinces.indexOf(current.province) < 0) provinces.unshift(current.province);
  const citiesForCurrent = SKI_REGIONS[current.province] || (current.province ? [current.city].filter(Boolean) : []);
  if (current.city && citiesForCurrent.indexOf(current.city) < 0) citiesForCurrent.unshift(current.city);
  const provinceOpts = ['<option value="">请选择省份</option>']
    .concat(provinces.map(p => `<option value="${esc(p)}"${p === current.province ? ' selected' : ''}>${esc(p)}</option>`)).join('');
  const cityOpts = ['<option value="">请选择城市</option>']
    .concat(citiesForCurrent.map(c => `<option value="${esc(c)}"${c === current.city ? ' selected' : ''}>${esc(c)}</option>`)).join('');
  $('modalBody').innerHTML = `
    <div class="field"><label>雪场名称</label><input id="ski_name" value="${v('name')}" placeholder="如：亚布力阳光度假村"></div>
    <div class="field"><label>所在地区（省份 + 城市）</label>
      <div class="region-selects">
        <select id="ski_province" onchange="onSkiProvinceChange()">${provinceOpts}</select>
        <select id="ski_city">${cityOpts}</select>
      </div>
    </div>
    <div class="field"><label>地址</label><input id="ski_address" value="${v('address')}" placeholder="如：尚志市大青山滑雪旅游度假区"></div>
    <div class="field"><label>室内雪场</label><label class="inline-check"><input id="ski_indoor" type="checkbox" ${Number(row && row.indoor) === 1 ? 'checked' : ''}> 标注为室内雪场</label></div>
    <div class="field"><label>排序（数字越小越靠前）</label><input id="ski_sort" type="number" value="${v('sort_order', '0')}"></div>
    <div class="field"><label>雪道图（可多选，建议 JPG/PNG）</label>
      <input id="ski_files" type="file" accept="image/*" multiple>
      <button type="button" class="btn primary sm ski-upload-btn" id="ski_upload_btn" onclick="uploadSkiFiles()">⇧ 上传图片</button>
      <div id="ski_previews" class="ski-previews"></div>
    </div>
    <p class="muted">选好图片后点「上传图片」按钮，上传成功后会提示，再点底部「保存」写入雪场记录。删除已上传图片请点缩略图右上角 ×。</p>`;
  renderSkiPreviews();
  $('ski_files').onchange = onSkiFilesSelected;
  $('modal').classList.remove('hidden');
}

// 选择文件仅暂存到本地队列，不再自动上传；真正上传由「上传图片」按钮触发。
function onSkiFilesSelected(event) {
  const files = Array.from(event.target.files || []);
  if (files.length) SKI_PENDING_FILES = SKI_PENDING_FILES.concat(files);
  event.target.value = '';
  updateSkiUploadBtn();
  if (files.length) toast(`已选择 ${SKI_PENDING_FILES.length} 张图片，请点「上传图片」按钮`);
}

function renderSkiPreviews() {
  const box = $('ski_previews');
  if (!box) return;
  box.innerHTML = SKI_UPLOADS.map((p, i) => {
    const name = String(p).split('/').pop();
    const url = '/uploads/' + encodeURIComponent(name);
    const thumb = '/uploads/' + encodeURIComponent('thumb_' + name);
    // 优先加载缩略图，失败回退原图，避免大图预览卡顿。
    return `<span class="ski-thumb"><img src="${esc(thumb)}" alt="雪道图 ${i + 1}" onerror="this.onerror=null;this.src='${esc(url)}'"><b onclick="removeSkiUpload(${i})">×</b></span>`;
  }).join('') || '<span class="muted">暂无图片</span>';
}

function removeSkiUpload(index) {
  SKI_UPLOADS.splice(index, 1);
  renderSkiPreviews();
}

async function uploadSkiFiles() {
  const files = SKI_PENDING_FILES.slice();
  if (!files.length) { toast('请先选择要上传的图片'); return; }
  const btn = $('ski_upload_btn');
  if (btn) btn.disabled = true;
  let ok = 0, failed = 0;
  for (const file of files) {
    const form = new FormData();
    form.append('file', file);
    // 雪场图体积大，走 scene=ski_resort 无上限通道；其他模块仍受 5MB 限制。
    const res = await api('/api/storage/upload?scene=ski_resort', { method: 'POST', body: form });
    if (res.error) { failed++; continue; }
    SKI_UPLOADS.push(res.data);
    ok++;
  }
  SKI_PENDING_FILES = [];
  const input = $('ski_files');
  if (input) input.value = '';
  updateSkiUploadBtn();
  renderSkiPreviews();
  if (failed && !ok) return showMsg('上传失败', `${failed} 张图片上传失败，请检查图片格式（JPG/PNG/WEBP/GIF）后重试。雪道图不限大小。`);
  showMsg('上传成功', `成功上传 ${ok} 张图片${failed ? `，${failed} 张失败` : ''}。请点击「保存」把图片写入雪场记录。`);
}

function updateSkiUploadBtn() {
  const btn = $('ski_upload_btn');
  if (!btn) return;
  const n = SKI_PENDING_FILES.length;
  btn.textContent = n ? `⇧ 上传图片（${n}）` : '⇧ 上传图片';
  btn.disabled = !n;
}

// 通用消息弹窗：用于「上传成功」等需要用户明确确认的提示。
function showMsg(title, message) {
  $('msgModalTitle').textContent = title;
  const body = $('msgModalBody');
  body.textContent = '';
  const p = document.createElement('p');
  p.className = 'msg-text';
  p.textContent = message;
  body.appendChild(p);
  $('msgModal').classList.remove('hidden');
}
function closeMsgModal() { $('msgModal').classList.add('hidden'); }

async function saveSkiResort() {
  const body = {
    name: $('ski_name').value.trim(),
    region: [$('ski_province').value, $('ski_city').value].filter(Boolean).join(' · '),
    address: $('ski_address').value.trim(),
    indoor: $('ski_indoor').checked ? 1 : 0,
    sort_order: Number($('ski_sort').value) || 0,
    images: JSON.stringify(SKI_UPLOADS),
    status: 'active',
  };
  if (!body.name) return toast('请填写雪场名称');
  const res = SKI_EDIT_ID
    ? await api('/api/data/ski_resorts/' + SKI_EDIT_ID, { method: 'PUT', body })
    : await api('/api/data/ski_resorts', { method: 'POST', body });
  if (res.error) return toast(res.error.message);
  closeModal();
  toast(SKI_EDIT_ID ? '已保存修改' : '雪场已添加');
  loadTable('ski_resorts');
}

async function setPaid(id, paid) {
  const res = await api(`/api/payment/order/${id}/paid`, { method: 'POST', body: { paid } });
  if (res.error) return toast(res.error.message);
  toast(paid ? '已确认收款' : '已撤销收款'); loadTable('trip_orders');
}

// ---------- 退款审核 ----------
// 会员申请退款后在此审核：通过后服务端才调用微信退款接口，钱款原路退回；审核时可调实际退款金额。
const REFUND_STATUS_LABEL = { requesting: '待审核', failed: '退款失败', refunded: '已退款', rejected: '已驳回' };
const REFUND_STATUS_CLASS = { requesting: 'amber', failed: 'red', refunded: 'blue', rejected: 'gray' };

async function renderRefunds() {
  const content = $('content');
  content.innerHTML = '<div class="panel"><p class="muted">正在加载退款申请…</p></div>';
  const [listRes, readyRes] = await Promise.all([
    api('/api/refund/applications'),
    api('/api/refund/readiness'),
  ]);
  const ready = readyRes && !readyRes.error ? readyRes.data : null;
  let notice = '';
  if (ready && !ready.ready) {
    notice = `<div class="panel msg-text" style="margin-bottom:12px">退款接口未就绪：${esc(ready.reason)}。请先配置商户退款证书后再审核通过；未就绪时点通过不会扣款。</div>`;
  }
  if (listRes.error) {
    content.innerHTML = notice + `<div class="panel msg-text">${esc(listRes.error.message)}</div>`;
    return;
  }
  const rows = listRes.data || [];
  if (!rows.length) {
    content.innerHTML = notice + '<div class="panel"><p class="muted">暂无退款申请。会员对已支付订单提交退款后会出现在这里。</p></div>';
    return;
  }
  const cards = rows.map(r => {
    const statusLabel = REFUND_STATUS_LABEL[r.refund_status] || r.refund_status;
    const statusClass = REFUND_STATUS_CLASS[r.refund_status] || 'gray';
    const requested = r.refund_requested_amount != null ? Number(r.refund_requested_amount).toFixed(2) : '—';
    const decided = r.refund_amount != null ? Number(r.refund_amount).toFixed(2) : '';
    const reviewable = r.refund_status === 'requesting' || r.refund_status === 'failed';
    const actions = reviewable
      ? `<button class="btn sm" onclick="openRefundReview(${r.id},${requested})">通过并退款</button>
         <button class="btn sm ghost" onclick="reviewRefund(${r.id},'reject')">驳回</button>
         <button class="btn sm ghost" onclick="queryRefund(${r.id})">查询退款状态</button>`
      : (r.refund_status === 'refunded' ? `<button class="btn sm ghost" onclick="queryRefund(${r.id})">查询退款状态</button>` : '');
    return `<div class="panel" style="margin-bottom:12px">
      <div style="display:flex;align-items:center;justify-content:space-between;gap:10px"><div><strong>订单 #${r.id}</strong> · ${esc(r.option_name || '')} · ${esc(r.owner_name || r.member_display_name || '雪友')}</div>
        <span class="tag ${statusClass}">${statusLabel}</span></div>
      <div class="muted" style="margin:6px 0">申请金额 ¥${requested}${decided ? ` · 实际退款 ¥${decided}` : ''} · 订单金额 ¥${Number(r.amount || 0).toFixed(2)} · 业务单号 ${esc(r.out_trade_no || '')}</div>
      <div class="muted" style="margin:6px 0">退款原因：${esc(r.refund_reason || '未填写')}</div>
      ${r.refund_review_note ? `<div class="muted" style="margin:6px 0">审核意见：${esc(r.refund_review_note)}</div>` : ''}
      ${r.refund_failed_reason ? `<div class="msg-text" style="margin:6px 0">失败原因：${esc(r.refund_failed_reason)}</div>` : ''}
      <div style="margin-top:10px">${actions}</div>
    </div>`;
  }).join('');
  content.innerHTML = notice + cards;
}

// 打开审核弹窗：可调整实际退款金额（不超过订单金额），填写审核意见。
function openRefundReview(orderId, requested) {
  $('modalTitle').textContent = `审核退款 · 订单 #${orderId}`;
  $('modalBody').innerHTML = `
    <div style="margin-bottom:14px"><label style="display:block;margin-bottom:6px;font-size:12px;color:var(--muted)">实际退款金额（元）</label>
      <input id="refundAmountInput" type="number" step="0.01" min="0.01" value="${requested}" style="width:100%;box-sizing:border-box;padding:8px 10px;border:1px solid var(--line);border-radius:8px;background:var(--panel);color:var(--ink)"></div>
    <div style="margin-bottom:14px"><label style="display:block;margin-bottom:6px;font-size:12px;color:var(--muted)">审核意见（可选，将作为退款说明）</label>
      <input id="refundNoteInput" type="text" maxlength="200" placeholder="如：活动取消，全额退款" style="width:100%;box-sizing:border-box;padding:8px 10px;border:1px solid var(--line);border-radius:8px;background:var(--panel);color:var(--ink)"></div>
    <p class="muted">通过后服务端将调用微信退款接口，钱款原路退回；退款成功后订单自动退出报名名单与统计。</p>`;
  $('modalSave').textContent = '通过并退款';
  $('modalSave').classList.remove('hidden');
  document.querySelector('.modal-card').classList.remove('wide');
  $('modalSave').onclick = () => {
    const amount = Number($('refundAmountInput').value);
    const note = $('refundNoteInput').value || '';
    if (!(amount > 0)) return toast('请填写有效的退款金额');
    closeModal();
    reviewRefund(orderId, 'approve', amount, note);
  };
  $('modal').classList.remove('hidden');
}

async function reviewRefund(orderId, action, amount, note) {
  const body = { order_id: orderId, action, note: note || '' };
  if (action === 'approve') body.refund_amount = amount;
  if (action === 'reject' && !body.note) {
    body.note = '管理员驳回退款申请';
  }
  const res = await api('/api/refund/review', { method: 'POST', body });
  if (res.error) { toast(res.error.message); return renderRefunds(); }
  toast(action === 'approve' ? '退款已受理，钱款将原路退回' : '已驳回退款申请');
  renderRefunds();
}

async function queryRefund(orderId) {
  const res = await api('/api/refund/query', { method: 'POST', body: { order_id: orderId } });
  if (res.error) return toast(res.error.message);
  const status = (res.data && res.data.status) || '未知';
  const map = { SUCCESS: '退款成功', PROCESSING: '退款处理中', CLOSED: '退款关闭', ABNORMAL: '退款异常' };
  toast('微信退款状态：' + (map[status] || status));
}

// 重新拉起付款：后端为该未付款订单生成小程序码，管理员把码发给报名人，
// 报名人用自己的微信扫码进入小程序支付页完成补付（JSAPI 要求付款人与订单归属人一致）。
async function repayOrder(id) {
  $('repayQrImg').src = '';
  $('repayQrBody').innerHTML = '<p class="muted">正在生成支付码…</p>';
  $('modalSave').classList.add('hidden');
  $('repayModal').classList.remove('hidden');
  const res = await api('/api/wxpay/repay-code', { method: 'POST', body: { order_id: id } });
  if (res.error) {
    $('repayQrBody').innerHTML = `<p class="msg-text">${esc(res.error.message)}</p>`;
    return;
  }
  $('repayQrImg').src = res.data.image;
  $('repayQrBody').innerHTML = `<p class="muted">订单 #${id} · 请让报名人用其本人微信扫码完成支付。付款成功后订单会自动变为「已付」。</p>`;
}
function closeRepayModal() { $('repayModal').classList.add('hidden'); }

function esc(s) { return String(s == null ? '' : s).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/"/g,'&quot;'); }
function closeModal() {
  $('modal').classList.add('hidden');
  $('modalSave').classList.remove('hidden');
  document.querySelector('.modal-card').classList.remove('wide');
}

// 不再自动校验或恢复登录态：页面每次打开都停在登录页，必须手动输入账号密码。
