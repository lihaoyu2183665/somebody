/* 页面工具函数、权限守卫与支付状态机单元测试：node tools/unit-test.js */
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const ui = require('../utils/ui');
const payment = require('../utils/payment');
const profile = require('../utils/profile');
const xlsx = require('../utils/xlsx');
const roster = require('../utils/roster');
const personUtil = require('../utils/person');
const image = require('../utils/image');

// ui.js 的反馈函数引用小程序全局 wx，node 环境提供最小桩。
global.wx = {
    showToast: () => {},
    showModal: () => {},
    navigateTo: () => {},
    redirectTo: () => {},
    switchTab: () => {},
    navigateBack: () => {},
    setClipboardData: () => {},
};

let passed = 0;
function check(condition, label) {
    assert.ok(condition, label);
    passed += 1;
}
function eq(actual, expected, label) {
    assert.strictEqual(actual, expected, label);
    passed += 1;
}

eq(ui.money(12.5), '12.50', 'money');
eq(ui.money(undefined), '0.00', 'money empty');
assert.deepStrictEqual(ui.parseImages('["a","b"]'), ['a', 'b']); passed += 1;
assert.deepStrictEqual(ui.parseImages('bad'), []); passed += 1;
assert.deepStrictEqual(ui.parseImages(null), []); passed += 1;
assert.deepStrictEqual(ui.parseImages(['x']), ['x']); passed += 1;
eq(JSON.parse(ui.stringifyImages(['a', 'b']))[1], 'b', 'stringifyImages');
eq(ui.kindLabel('carpool'), '拼车', 'kindLabel');
eq(ui.kindLabel('partner'), '同行招募', 'kindLabel partner');
eq(ui.statusLabel('open'), '报名中', 'statusLabel');
eq(ui.statusLabel('on_sale'), '在售', 'statusLabel on_sale');
eq(ui.statusLabel('booked'), '已预约', 'statusLabel booked');
eq(ui.reviewLabel('pending'), '待审核', 'reviewLabel');
eq(ui.reviewLabel('approved'), '已通过', 'reviewLabel approved');
eq(ui.reviewLabel('rejected'), '已驳回', 'reviewLabel rejected');
eq(ui.memberStatusLabel('active'), '正式会员', 'memberStatusLabel');
eq(ui.memberStatusLabel('pending'), '待审核会员', 'memberStatusLabel pending');
eq(ui.memberStatusLabel('draft'), '资料待完善', 'memberStatusLabel draft');
eq(ui.roleLabel('admin'), '俱乐部管理员', 'roleLabel admin');
eq(ui.roleLabel('member'), '注册会员', 'roleLabel member');
eq(ui.roleLabel(undefined), '注册会员', 'roleLabel fallback');
check(ui.levelLabel('beginner').indexOf('初级') >= 0, 'levelLabel');
eq(ui.joinDateTime('2026-12-01', '07:30'), '2026-12-01 07:30', 'joinDateTime');
assert.deepStrictEqual(ui.splitDateTime('2026-12-01 07:30'), { date: '2026-12-01', time: '07:30' }); passed += 1;
check(/^\d{4}-\d{2}-\d{2}$/.test(ui.today()), 'today');
eq(ui.shortText('1234567890', 5), '12345…', 'shortText');
eq(ui.initial('雪友'), '雪', 'initial');
eq(ui.markMine([{ id: 1, owner_id: 'u1' }], 'u1')[0].isMine, true, 'markMine true');
eq(ui.markMine([{ id: 1, owner_id: 'u1' }], 'u2')[0].isMine, false, 'markMine false');
check(ui.TRANSPORTS.length >= 5, 'TRANSPORTS');
check(ui.GEAR_CATEGORIES.length >= 8, 'GEAR_CATEGORIES');
eq(ui.LEVELS.length, 3, 'LEVELS');
eq(ui.KINDS.length, 2, 'KINDS');

// 支付接入状态与订单状态机
const readiness = payment.readiness();
eq(readiness.ready, false, 'gateway not ready');
eq(readiness.canStartOnlinePayment, false, 'no online payment');
eq(readiness.status, 'pending_binding', 'gateway status');
// 兼容旧支付状态机断言（页面已移除待接入清单与收款配置）
const readyWithConfig = payment.readiness({ payeeReady: true, onlineRegistered: true, checkedAt: '2026-12-16 10:00' });
eq(readyWithConfig.ready, false, 'gateway still not ready after local config');
eq(readyWithConfig.canStartOnlinePayment, false, 'never start online payment');
eq(readyWithConfig.payeeReady, true, 'payeeReady reflected');
eq(readyWithConfig.onlineRegistered, true, 'onlineRegistered reflected');
eq(readyWithConfig.checkedAt, '2026-12-16 10:00', 'checkedAt reflected');
eq(readyWithConfig.localStatusText, '收款信息已完善', 'local status text ready');
eq(readyWithConfig.localStatusTone, 'chip-ok', 'local status tone ready');
check(readyWithConfig.summary.indexOf('已完善') >= 0, 'summary reflects real config');
eq(readiness.localStatusText, '收款信息待完善', 'default local status text');
eq(readiness.localStatusTone, 'chip-warn', 'default local status tone');
eq(readiness.checklist.length, 7, 'checklist size');
check(readiness.checklist.some(item => item.key === 'binding' && item.state === 'blocking'), 'binding blocking');
check(readiness.checklist.some(item => item.key === 'credential' && item.state === 'blocking'), 'credential blocking');
eq(payment.effectiveMethod('online'), 'offline', 'online degrades to offline');
eq(payment.effectiveMethod('offline'), 'offline', 'offline stays');
eq(payment.effectiveMethod(undefined), 'offline', 'default offline');
check(payment.methodLabel('online', true).indexOf('待接入') >= 0, 'degraded label');
eq(payment.methodLabel('offline'), '线下收款', 'offline label');
eq(payment.channelLabel('online'), '在线支付', 'channel label');
eq(payment.paymentStatusLabel('unpaid'), '待支付', 'unpaid label');
eq(payment.paymentStatusLabel('paid'), '已支付', 'paid label');
eq(payment.paymentTone('paid'), 'chip-ok', 'paid tone');
eq(payment.paymentTone('unpaid'), 'chip-warn', 'unpaid tone');
check(payment.paymentHint('unpaid').indexOf('管理员') >= 0, 'unpaid hint');
const no1 = payment.buildOutTradeNo('T12');
const no2 = payment.buildOutTradeNo('T12');
check(/^[A-Za-z0-9_\-|*@]{8,32}$/.test(no1), 'outTradeNo charset/length');
check(no1[0] !== '_', 'outTradeNo first char');
check(no1 !== no2, 'outTradeNo unique');
const decorated = payment.decorateOrder({ id: 1, payment_status: 'paid', payment_method: 'offline', out_trade_no: no1 });
eq(decorated.isPaid, true, 'decorate isPaid');
eq(decorated.paymentStatusText, '已支付', 'decorate status text');
eq(decorated.outTradeNoText, no1, 'decorate trade no');
eq(payment.decorateOrder({ payment_status: 'refunded' }).paymentStatusText, '已退款', 'refunded label');

// 合规断言：支付平台未就绪，项目代码不得出现任何支付 SDK / 签名 / 直连请求调用。
const sourceFiles = [];
const viewFiles = [];
function collect(dir) {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) {
            if (entry.name !== 'node_modules' && entry.name !== '.workbuddy') collect(full);
        } else if (entry.name.endsWith('.js')) {
            sourceFiles.push(full);
        } else if (/\.(wxml|wxss|json)$/.test(entry.name)) {
            viewFiles.push(full);
        }
    }
}
// 只扫描小程序运行时代码（测试脚本自身保存了这份禁用词清单，不参与扫描）。
const root = path.join(__dirname, '..');
// 拼搭子与模块名「滑雪搭子」统一更名为「同行招募」：导航、首页、分享、后台与类型映射一致。
{
    const indexView = fs.readFileSync(path.join(root, 'pages/index/index.wxml'), 'utf8');
    const indexJson = fs.readFileSync(path.join(root, 'pages/index/index.json'), 'utf8');
    const editView = fs.readFileSync(path.join(root, 'pages/carpool-edit/carpool-edit.wxml'), 'utf8');
    const detailJson = fs.readFileSync(path.join(root, 'pages/carpool-detail/carpool-detail.json'), 'utf8');
    const appJson = fs.readFileSync(path.join(root, 'app.json'), 'utf8');
    const appJs = fs.readFileSync(path.join(root, 'app.js'), 'utf8');
    const adminHtml = fs.readFileSync(path.join(root, 'server/public/admin/index.html'), 'utf8');
    const uiSource = fs.readFileSync(path.join(root, 'utils/ui.js'), 'utf8');
    check(indexView.indexOf('>同行招募</view>') >= 0
        && indexView.indexOf('<text class="hero-title">同行招募</text>') >= 0
        && indexJson.indexOf('"navigationBarTitleText": "同行招募"') >= 0
        && appJson.indexOf('"text": "同行招募"') >= 0
        && appJs.indexOf('雪狸俱乐部 · 同行招募、参团活动与二手雪具') >= 0
        && editView.indexOf('发布拼车 / 同行招募') >= 0
        && detailJson.indexOf('拼车 / 同行招募详情') >= 0
        && adminHtml.indexOf('>同行招募</button>') >= 0
        && uiSource.indexOf("label: '同行招募'") >= 0
        && indexView.indexOf('拼搭子') < 0 && editView.indexOf('拼搭子') < 0
        && uiSource.indexOf('拼搭子') < 0
        && appJson.indexOf('滑雪搭子') < 0 && indexView.indexOf('滑雪搭子') < 0
        && adminHtml.indexOf('滑雪搭子') < 0,
        '同行招募：模块名、底部导航、首页标题、分享标题、后台菜单与类型映射统一更名，无滑雪搭子/拼搭子残留');
}
['pages', 'utils', 'components'].forEach(dir => collect(path.join(root, dir)));
sourceFiles.push(path.join(root, 'app.js'));
// 密钥/签名算法属于服务端机密，前端任何文件都不得出现（防泄露）。
// paySig 用单词边界排除 paySign（后者是 wx.requestPayment 必传字段，非密钥）。
const secretLeak = /paySig\b|pay_sig|offerId|appKey|session_key|sessionKey|createHmac|HMAC-SHA256|VPAY_APP_KEY|apiV3Key|WPAY_API_KEY/;
const leakOffenders = sourceFiles.filter(file => secretLeak.test(fs.readFileSync(file, 'utf8')));
eq(leakOffenders.length, 0, 'no payment secret in frontend: ' + leakOffenders.join(','));
// 支付 SDK 调用只允许集中在 utils/payment.js 的集中封装里，页面不得直接调用。
const sdkCall = /requestVirtualPayment|wx\.requestPayment/;
const sdkOffenders = sourceFiles.filter(file => sdkCall.test(fs.readFileSync(file, 'utf8'))
    && path.basename(file) !== 'payment.js');
eq(sdkOffenders.length, 0, 'payment SDK centralized in utils/payment.js only: ' + sdkOffenders.join(','));
const genderOptionOffenders = sourceFiles.filter(file => /保密|其他 \/ 保密/.test(fs.readFileSync(file, 'utf8')));
eq(genderOptionOffenders.length, 0, 'no confidential gender option: ' + genderOptionOffenders.join(','));
const maskOffenders = sourceFiles.filter(file => /maskIdCard|脱敏/.test(fs.readFileSync(file, 'utf8')));
eq(maskOffenders.length, 0, 'no id card masking in runtime code: ' + maskOffenders.join(','));
// 登录方式只保留微信授权：运行时代码（含页面模板 / 配置 / 样式）不得残留邮箱验证码链路。
const runtimeFiles = sourceFiles.concat(viewFiles, [path.join(root, 'app.wxss'), path.join(root, 'app.json')]);
const emailLoginOffenders = runtimeFiles.filter(file =>
    /邮箱|sendOtp|verifyOtp|login-panel|showEmail|onEmailSignedIn|onToggleEmail|EMAIL_RE|获取验证码|challenge/.test(fs.readFileSync(file, 'utf8')));
eq(emailLoginOffenders.length, 0, 'no email otp login in runtime code: ' + emailLoginOffenders.join(','));
eq(fs.existsSync(path.join(root, 'components/login-panel')), false, 'email otp component removed');
const loginPageNow = fs.readFileSync(path.join(root, 'pages/login/login.js'), 'utf8');
const loginPageViewNow = fs.readFileSync(path.join(root, 'pages/login/login.wxml'), 'utf8');
const loginPageConfigNow = fs.readFileSync(path.join(root, 'pages/login/login.json'), 'utf8');
check(loginPageNow.indexOf('api.signInWithWechat') >= 0 && loginPageNow.indexOf('onEmailSignedIn') < 0,
    'wechat sign-in is the only login path');
check(loginPageViewNow.indexOf('微信授权登录') >= 0 && loginPageViewNow.indexOf('login-panel') < 0
    && loginPageViewNow.indexOf('btn-plain') < 0, 'login page shows only the wechat button');
check(loginPageConfigNow.indexOf('login-panel') < 0 && loginPageConfigNow.indexOf('微信授权登录') >= 0,
    'login page config no longer registers otp component');

// 用 mock 依赖加载 guard.js，避免引入小程序 wx 运行时。
let currentMember = null;
const mockApi = {
    getSession: async () => (currentMember === null ? null : { user: { id: 'u1', name: '测试' } }),
    ensureMember: async () => currentMember,
};
let navigated = '';
const sandbox = {
    module: { exports: {} },
    exports: {},
    console,
    require: name => (name === './api' ? mockApi : ui),
    wx: {
        navigateTo: options => { navigated = options.url; },
        showToast: () => {},
    },
};
vm.runInNewContext(fs.readFileSync(path.join(__dirname, '../utils/guard.js'), 'utf8'), sandbox);
const guard = sandbox.module.exports;

// 用 mock cloud 加载 api.js，验证提权 / 撤权写入的字段。
const apiCalls = [];
const mockTable = {
    update(patch) {
        apiCalls.push({ op: 'update', patch });
        return {
            eq(column, value) {
                apiCalls.push({ op: 'eq', column, value });
                return { select: async () => ({ data: [{ id: value }], error: null }) };
            },
        };
    },
    delete() {
        apiCalls.push({ op: 'delete' });
        return {
            eq(column, value) {
                apiCalls.push({ op: 'eq', column, value });
                return { select: async () => ({ data: [{ id: value }], error: null }) };
            },
        };
    },
};
const mockCloud = {
    database: { from: table => { apiCalls.push({ op: 'from', table }); return mockTable; } },
    auth: { getSession: async () => ({ data: { user: { id: 'u1', name: '测试' } }, error: null }) },
    storage: {},
};
// 新 api.js 走 REST：用 mock request 翻译回旧 apiCalls 形状，保持既有用例断言不变。
const mockRequest = (url, options) => {
    const config = options || {};
    const method = config.method || 'GET';
    const match = /^\/api\/data\/([^/?]+)(\/[^?]*)?/.exec(url);
    if (match) {
        const table = match[1];
        apiCalls.push({ op: 'from', table });
        const idPart = match[2] ? match[2].slice(1) : null;
        if (method === 'DELETE') {
            apiCalls.push({ op: 'delete' });
            apiCalls.push({ op: 'eq', column: 'id', value: Number(idPart) });
            return Promise.resolve({ data: { removed: 1 }, error: null });
        }
        if (method === 'PUT') {
            apiCalls.push({ op: 'update', patch: config.data || {} });
            apiCalls.push({ op: 'eq', column: 'id', value: Number(idPart) });
            return Promise.resolve({ data: Object.assign({ id: Number(idPart) }, config.data), error: null });
        }
        if (method === 'POST') {
            apiCalls.push({ op: 'insert', patch: config.data || {} });
            return Promise.resolve({ data: { id: 99 }, error: null });
        }
        return Promise.resolve({ data: [], error: null });
    }
    // 会员 / 收款等专用接口
    if (url.indexOf('/api/members/me') >= 0 && method === 'PATCH') {
        apiCalls.push({ op: 'update', patch: config.data || {} });
        // 后端按登录态定位本人行（owner_id = 当前用户），等价旧前端的 eq('owner_id', uid)。
        apiCalls.push({ op: 'eq', column: 'owner_id', value: 'u1' });
        return Promise.resolve({ data: Object.assign({ id: 1, owner_id: 'u1' }, config.data), error: null });
    }
    if (url.indexOf('/api/members/review/') >= 0) {
        const id = Number(url.split('/').pop());
        apiCalls.push({ op: 'update', patch: { status: (config.data || {}).status } });
        apiCalls.push({ op: 'eq', column: 'id', value: id });
        return Promise.resolve({ data: { id }, error: null });
    }
    if (url.indexOf('/api/members/role/') >= 0) {
        const id = Number(url.split('/').pop());
        const role = (config.data || {}).role;
        // 后端 setMemberRole 对 admin/coach 会同步激活为正式会员。
        apiCalls.push({ op: 'update', patch: (role === 'admin' || role === 'coach') ? { role, status: 'active', review_note: null } : { role } });
        apiCalls.push({ op: 'eq', column: 'id', value: id });
        return Promise.resolve({ data: { id }, error: null });
    }
    if (url.indexOf('/api/members/') >= 0 && method === 'DELETE') {
        const id = Number(url.split('/').pop());
        apiCalls.push({ op: 'from', table: 'members' });
        apiCalls.push({ op: 'delete' });
        apiCalls.push({ op: 'eq', column: 'id', value: id });
        return Promise.resolve({ data: { removed: 1 }, error: null });
    }
    if (url.indexOf('/api/auth/session') >= 0) return Promise.resolve({ data: { user: { id: 'u1', name: '测试' } }, error: null });
    if (url.indexOf('/api/members/ensure') >= 0) return Promise.resolve({ data: { id: 1, role: 'member', status: 'draft', owner_id: 'u1' }, error: null });
    return Promise.resolve({ data: null, error: null });
};
const mockUploadFile = () => Promise.resolve({ data: 'mock.jpg', error: null });
const apiSandbox = {
    module: { exports: {} },
    exports: {},
    console,
    require: name => (name === './cloud' ? { cloud: mockCloud, request: mockRequest, uploadFile: mockUploadFile } : null),
    getApp: () => ({ globalData: {} }),
    wx: {},
};
vm.runInNewContext(fs.readFileSync(path.join(__dirname, '../utils/api.js'), 'utf8'), apiSandbox);
const api = apiSandbox.module.exports;
eq(typeof api.setMemberRole, 'function', 'setMemberRole exported');
eq(typeof api.submitForReview, 'function', 'submitForReview exported');
eq(typeof api.withdrawReview, 'function', 'withdrawReview exported');
eq(typeof api.deleteMember, 'function', 'deleteMember exported');
eq(typeof api.cancelMember, 'undefined', 'cancelMember removed');
eq(typeof api.restoreMember, 'undefined', 'restoreMember removed');

eq(guard.gateData('pending').title, '注册申请已提交', 'gate pending');
eq(guard.gateData('draft').title, '请先完善基本信息', 'gate draft');
eq(guard.gateData('draft').showEdit, true, 'draft gate opens profile editor');
eq(guard.gateData('draft').primaryText, '去完善基本信息', 'draft gate primary action');
check(guard.gateData('draft').notice && guard.gateData('draft').notice.lines
    && guard.gateData('draft').notice.lines.length === 3,
    'draft gate carries onboarding notice with three lines');
check(guard.gateData('draft').notice.lines.join('').indexOf('提交审核') >= 0
    && guard.gateData('draft').notice.lines.join('').indexOf('刷新审核状态') >= 0,
    'draft notice explains submit-for-review and refresh-status');
check(!guard.gateData('pending').notice && !guard.gateData('rejected').notice,
    'onboarding notice only shows on draft gate, not other states');
eq(guard.STEPS.length, 5, 'registration flow has five steps');
eq(guard.actionHint('draft'), '请先完善基本信息并提交审核', 'draft action hint');
eq(guard.actionHint('pending'), '需管理员审核通过后才能使用', 'pending action hint');
eq(guard.gateData('rejected').primaryText, '刷新审核状态', 'gate rejected');
eq(guard.gateData('guest').showLogin, true, 'gate guest');
eq(guard.gateData('active'), null, 'gate active');
eq(guard.gateData('forbidden').showHome, true, 'gate forbidden');
eq(guard.gateData('forbiddenTrip').title, '仅管理员可发布', 'gate forbiddenTrip');
check(guard.gateData('forbiddenTrip').desc.indexOf('管理员') >= 0, 'forbiddenTrip desc');
assert.deepStrictEqual(
    guard.approvedOnly([
        { id: 1, review_status: 'pending' },
        { id: 2, review_status: 'approved' },
        { id: 3, review_status: 'rejected' },
    ]).map(row => row.id),
    [2],
); passed += 1;

(async () => {
    currentMember = null;
    const guest = await guard.access();
    eq(guest.state, 'guest', 'access guest');
    eq(guest.canView, false, 'guest canView');
    const guestAdmin = await guard.adminAccess();
    eq(guestAdmin.ok, false, 'guest is not admin');
    eq(guestAdmin.gate.state, 'guest', 'guest admin gate');

    currentMember = { role: 'member', status: 'draft' };
    const draft = await guard.access();
    eq(draft.state, 'draft', 'access draft');
    eq(draft.canView, false, 'draft cannot view');
    eq(draft.canPublish, false, 'draft cannot publish');
    eq(draft.gate.showEdit, true, 'draft gate requires profile');

    currentMember = { role: 'member', status: 'pending' };
    const pending = await guard.access();
    eq(pending.state, 'pending', 'access pending');
    eq(pending.canView, false, 'pending canView');
    eq(pending.canPublish, false, 'pending canPublish');
    eq(pending.gate.state, 'pending', 'pending gate');

    currentMember = { role: 'member', status: 'rejected' };
    eq((await guard.access()).state, 'rejected', 'access rejected');

    currentMember = { role: 'member', status: 'active' };
    const active = await guard.access();
    eq(active.state, 'active', 'access active');
    eq(active.canView, true, 'active canView');
    eq(active.canPublish, true, 'active canPublish');
    eq(active.gate, null, 'active gate');
    const memberAdmin = await guard.adminAccess();
    eq(memberAdmin.ok, false, 'active member is not admin');
    eq(memberAdmin.gate.state, 'forbiddenTrip', 'member admin gate');
    navigated = '';
    await guard.requireAdminPublish('/pages/trip-edit/trip-edit');
    eq(navigated, '', 'member cannot open admin publish');

    // 与数据库 is_admin() 一致：角色是管理员但状态失效时不授予管理权限。
    currentMember = { role: 'admin', status: 'rejected' };
    const inactiveAdmin = await guard.access();
    eq(inactiveAdmin.isAdmin, false, 'inactive admin has no admin rights');
    eq(inactiveAdmin.state, 'rejected', 'inactive admin state matches db');

    currentMember = { role: 'admin', status: 'active' };
    const admin = await guard.access();
    eq(admin.state, 'admin', 'access admin');
    eq(admin.isAdmin, true, 'admin isAdmin');
    eq(admin.gate, null, 'admin gate');
    const adminAccess = await guard.adminAccess();
    eq(adminAccess.ok, true, 'adminAccess ok');
    eq(adminAccess.gate, null, 'adminAccess gate');
    eq((await guard.requireAdminPage()).ok, true, 'requireAdminPage ok');
    await guard.requireAdminPublish('/pages/trip-edit/trip-edit');
    eq(navigated, '/pages/trip-edit/trip-edit', 'admin can open publish');

    // 历史已移除账号（兼容旧数据）：无论原角色是管理员还是会员，都只进入重新注册提示门禁。
    currentMember = { role: 'admin', status: 'cancelled' };
    const cancelledAdmin = await guard.access();
    eq(cancelledAdmin.state, 'cancelled', 'cancelled admin state');
    eq(cancelledAdmin.isAdmin, false, 'cancelled admin has no admin rights');
    eq(cancelledAdmin.canView, false, 'cancelled admin cannot view');
    eq(cancelledAdmin.gate.state, 'cancelled', 'cancelled gate shown');
    eq((await guard.adminAccess()).ok, false, 'cancelled admin blocked from admin pages');
    currentMember = { role: 'member', status: 'cancelled' };
    const cancelledMember = await guard.access();
    eq(cancelledMember.state, 'cancelled', 'cancelled member state');
    eq(cancelledMember.canPublish, false, 'cancelled member cannot publish');
    eq(guard.actionHint('cancelled'), '该账号已被管理员移除，请重新登录注册', 'removed account action hint');

    // getSession 必须返回裸 session 对象（含 user），而非 { data, error } 包装。
    // 所有页面按 session.user.id 读取；若返回包装对象，mine 页会卡在「正在加载会员信息」。
    const sessionNow = await api.getSession();
    check(sessionNow && sessionNow.user && sessionNow.user.id === 'u1' && !('data' in sessionNow),
        'getSession unwraps to bare session with user (pages use session.user.id)');

    // 删除用户走物理删除：不再通过改状态停用，也不再提供恢复动作。
    apiCalls.length = 0;
    const deletedResult = await api.deleteMember(9);
    eq(deletedResult.error, null, 'deleteMember returns no error');
    check(apiCalls.some(call => call.op === 'from' && call.table === 'members'), 'deleteMember targets members table');
    check(apiCalls.some(call => call.op === 'delete'), 'deleteMember issues a hard delete');
    check(apiCalls.some(call => call.op === 'eq' && call.column === 'id' && call.value === 9), 'deleteMember targets member id');
    check(apiCalls.every(call => call.op !== 'update'), 'deleteMember does not soft-delete by status');

    // 审核中心提权 / 撤权的请求字段
    apiCalls.length = 0;
    const promoted = await api.setMemberRole(7, 'admin');
    eq(promoted.error, null, 'promote returns no error');
    const promotePatch = apiCalls.find(call => call.op === 'update').patch;
    eq(promotePatch.role, 'admin', 'promote sets admin role');
    eq(promotePatch.status, 'active', 'promote activates member');
    eq(promotePatch.review_note, null, 'promote clears review note');
    check(apiCalls.some(call => call.op === 'eq' && call.column === 'id' && call.value === 7), 'promote targets member id');
    apiCalls.length = 0;
    const demoted = await api.setMemberRole(7, 'member');
    eq(demoted.error, null, 'demote returns no error');
    const demotePatch = apiCalls.find(call => call.op === 'update').patch;
    eq(demotePatch.role, 'member', 'demote resets role');
    eq(demotePatch.status, undefined, 'demote keeps audit status');

    // 会员主动提交 / 撤回审核：只写 status，完整度由云端触发器最终把关。
    apiCalls.length = 0;
    const submitted = await api.submitForReview();
    eq(submitted.error, null, 'submitForReview returns no error');
    const submitPatch = apiCalls.find(call => call.op === 'update').patch;
    eq(submitPatch.status, 'pending', 'submit writes pending status');
    check(apiCalls.some(call => call.op === 'eq' && call.column === 'owner_id'), 'submit targets own row');
    apiCalls.length = 0;
    const withdrawn = await api.withdrawReview();
    eq(withdrawn.error, null, 'withdrawReview returns no error');
    const withdrawPatch = apiCalls.find(call => call.op === 'update').patch;
    eq(withdrawPatch.status, 'draft', 'withdraw writes draft status');

    // 教练权限层级：三级角色、教练门禁、提权请求字段与页面接线。
    eq(ui.roleLabel('coach'), '认证教练', 'roleLabel coach');
    eq(guard.gateData('forbiddenCoach').title, '仅认证教练可用', 'gate forbiddenCoach');
    eq(typeof guard.coachAccess, 'function', 'coachAccess exported');
    eq(typeof guard.requireCoachPublish, 'function', 'requireCoachPublish exported');
    eq(typeof guard.requireCoachPage, 'function', 'requireCoachPage exported');

    currentMember = { role: 'member', status: 'active' };
    const memberCoach = await guard.coachAccess();
    eq(memberCoach.ok, false, 'member cannot host coaching');
    eq(memberCoach.gate.state, 'forbiddenCoach', 'member coach gate');
    eq((await guard.requireCoachPage()).ok, false, 'member blocked from coach page');
    navigated = '';
    await guard.requireCoachPublish('/pages/coach-edit/coach-edit');
    eq(navigated, '', 'member cannot open coach publish');

    currentMember = { role: 'coach', status: 'active' };
    const coach = await guard.access();
    eq(coach.state, 'active', 'coach keeps active state');
    eq(coach.isCoach, true, 'coach isCoach');
    eq(coach.canCoach, true, 'coach canCoach');
    eq(coach.isAdmin, false, 'coach is not admin');
    eq(coach.canView, true, 'coach canView');
    const coachState = await guard.coachAccess();
    eq(coachState.ok, true, 'coachAccess ok');
    eq(coachState.gate, null, 'coachAccess gate');
    eq((await guard.requireCoachPage()).ok, true, 'requireCoachPage ok');
    navigated = '';
    await guard.requireCoachPublish('/pages/coach-edit/coach-edit');
    eq(navigated, '/pages/coach-edit/coach-edit', 'coach can open publish');
    eq((await guard.adminAccess()).ok, false, 'coach is not admin');
    eq((await guard.requireAdminPage()).ok, false, 'coach blocked from admin page');

    currentMember = { role: 'coach', status: 'rejected' };
    const inactiveCoach = await guard.access();
    eq(inactiveCoach.isCoach, false, 'inactive coach loses rights');
    eq(inactiveCoach.canCoach, false, 'inactive coach cannot host');
    eq((await guard.coachAccess()).ok, false, 'inactive coach blocked');

    currentMember = { role: 'admin', status: 'active' };
    const adminCoach = await guard.access();
    eq(adminCoach.isCoach, false, 'admin is not coach tier');
    eq(adminCoach.canCoach, true, 'admin can host coaching');
    eq((await guard.coachAccess()).ok, true, 'admin coachAccess ok');

    apiCalls.length = 0;
    const coachResult = await api.setMemberRole(9, 'coach');
    eq(coachResult.error, null, 'set coach returns no error');
    const coachPatch = apiCalls.find(call => call.op === 'update').patch;
    eq(coachPatch.role, 'coach', 'set coach writes role');
    eq(coachPatch.status, 'active', 'set coach activates member');
    check(apiCalls.some(call => call.op === 'eq' && call.column === 'id' && call.value === 9), 'set coach targets member id');

    // 审核中心与教练页面的接线断言
    const adminSource = fs.readFileSync(path.join(root, 'pages/admin/admin.js'), 'utf8');
    const adminView = fs.readFileSync(path.join(root, 'pages/admin/admin.wxml'), 'utf8');
    const coachEditSource = fs.readFileSync(path.join(root, 'pages/coach-edit/coach-edit.js'), 'utf8');
    const coachesSource = fs.readFileSync(path.join(root, 'pages/coaches/coaches.js'), 'utf8');
    check(adminSource.indexOf("label: '教练'") >= 0, 'admin coach filter');
    check(adminSource.indexOf("setMemberRole(Number(id), 'coach')") >= 0, 'admin promote to coach');
    check(adminSource.indexOf('coachCount') >= 0, 'admin coach count');
    check(adminView.indexOf('onSetCoach') >= 0 && adminView.indexOf('onRevokeCoach') >= 0, 'admin coach buttons');
    check(coachEditSource.indexOf('requireCoachPage') >= 0, 'coach edit page gate');
    check(coachesSource.indexOf('requireCoachPublish') >= 0, 'coaches publish gate');

    // 权限配色、头像预设、快捷入口与管理员用户名录
    eq(ui.roleColor('admin', 'active'), '#B23A32', 'admin role is red');
    eq(ui.roleColor('coach', 'active'), '#2F6FB0', 'coach role is blue');
    eq(ui.roleColor('member', 'active'), '#374D62', 'formal member uses soft slate');
    eq(ui.roleColor('member', 'pending'), '#8FA8BC', 'plain member is soft blue grey');
    eq(ui.roleColor('admin', 'rejected'), '#8FA8BC', 'inactive admin falls back to soft grey');
    eq(ui.roleTone('coach', 'active'), 'coach', 'roleTone coach');
    eq(ui.roleTone('member', 'active'), 'formal', 'roleTone formal');
    eq(typeof ui.AVATAR_PRESETS, 'undefined', 'legacy text avatar presets are removed');
    eq(ui.avatarPreset('preset:2'), null, 'legacy text avatar no longer resolves');
    eq(ui.avatarPreset('preset:9'), null, 'unknown avatar preset');
    eq(ui.isPhotoAvatar('shared/u1/avatars/a.jpg'), true, 'photo avatar detected');
    eq(ui.isPhotoAvatar('preset:1'), false, 'preset avatar detected');
    eq(ui.isPhotoAvatar(''), false, 'empty avatar is not photo');
    eq(typeof api.uploadAvatar, 'function', 'uploadAvatar exported');

    const appJson = JSON.parse(fs.readFileSync(path.join(root, 'app.json'), 'utf8'));
    const mineSource = fs.readFileSync(path.join(root, 'pages/mine/mine.js'), 'utf8');
    const mineView = fs.readFileSync(path.join(root, 'pages/mine/mine.wxml'), 'utf8');
    const memberEditSource = fs.readFileSync(path.join(root, 'pages/member-edit/member-edit.js'), 'utf8');
    const memberEditView = fs.readFileSync(path.join(root, 'pages/member-edit/member-edit.wxml'), 'utf8');
    const recordsSource = fs.readFileSync(path.join(root, 'pages/my-records/my-records.js'), 'utf8');
    const membersSource = fs.readFileSync(path.join(root, 'pages/members/members.js'), 'utf8');
    const membersView = fs.readFileSync(path.join(root, 'pages/members/members.wxml'), 'utf8');
    const adminViewNow = fs.readFileSync(path.join(root, 'pages/admin/admin.wxml'), 'utf8');
    check(appJson.pages.indexOf('pages/members/members') >= 0, 'members page registered');
    check(mineSource.indexOf('/pages/members/members') >= 0, 'admin members entry');
    check(mineSource.indexOf('my-records?tab=${tab}') >= 0, 'stat quick link');
    check(mineView.indexOf('bindtap="onStat"') >= 0, 'stat cells tappable');
    check(mineView.indexOf('data-tab="roster"') >= 0 && mineView.indexOf('参与记录') >= 0
        && mineView.indexOf('data-tab="orders"') >= 0 && mineView.indexOf('订单管理') >= 0
        && mineView.indexOf('参团记录') < 0 && mineView.indexOf('参团订单') < 0,
        'mine stats split into participation records and orders');
    check(/roster:\s*count\(results\[5\]\)/.test(mineSource)
        && /orders:\s*count\(results\[5\]\)/.test(mineSource)
        && recordsSource.indexOf("this.data.tab === 'roster' || this.data.tab === 'orders'") >= 0
        && recordsSource.indexOf("const rows = records.data;") >= 0,
        'both participation records and orders list all signups');
    const recordsViewNow = fs.readFileSync(path.join(root, 'pages/my-records/my-records.wxml'), 'utf8');
    check(recordsSource.indexOf('const TAB_TITLES = {') >= 0
        && recordsSource.indexOf('tabTitle: TAB_TITLES.posts') >= 0
        && recordsViewNow.indexOf('class="hero-title">{{tabTitle}}</text>') >= 0
        && recordsViewNow.indexOf('<view class="filter-item filter-on">{{tabTitle}}</view>') >= 0
        && recordsViewNow.indexOf('data-value="posts"') < 0
        && recordsViewNow.indexOf('data-value="orders"') < 0,
        'records page title and single tab follow entry name');
    check(mineView.indexOf('style="color:{{roleColor}}"') >= 0, 'mine role color');
    check(memberEditSource.indexOf('uploadAvatar') >= 0 && memberEditSource.indexOf('onPickPreset') >= 0, 'avatar editor wired');
    check(memberEditView.indexOf('系统头像') < 0 && memberEditView.indexOf('系统文字头像') < 0
        && memberEditView.indexOf('wx:for="{{presets}}"') < 0
        && memberEditView.indexOf('卡通头像') >= 0
        && memberEditView.indexOf('上传照片作为头像') >= 0,
        'only cartoon presets are offered alongside photo upload');

    // 9 张内置卡通头像：本地资源、预设值、解析结果、选择界面与展示接线。
    eq(ui.AVATAR_ILLUSTRATIONS.length, 9, 'nine built-in cartoon avatars');
    eq(ui.avatarPreset('preset:art:1').label, '女1', 'cartoon avatar lookup by key');
    eq(ui.avatarImage('preset:art:1'), 'https://www.xueliski.top/assets/avatar-art-1.jpg', 'cartoon avatar resolves CDN image');
    eq(ui.avatarImage('preset:1'), '', 'legacy text preset has no built-in image');
    eq(ui.avatarImage('shared/u1/avatars/a.jpg'), '', 'uploaded photo has no built-in image');
    eq(ui.isPhotoAvatar('preset:art:1'), false, 'cartoon avatar is not a cloud photo object');
    check(ui.AVATAR_ILLUSTRATIONS.every(item => item.key.indexOf('preset:art:') === 0
        && item.label && item.image.indexOf('https://www.xueliski.top/assets/') === 0
        && fs.existsSync(path.join(root, 'assets/cdn', item.image.split('/').pop()))),
        'every cartoon avatar has a label, CDN url and a local backup asset');
    check(ui.AVATAR_ILLUSTRATIONS.every(item =>
        fs.statSync(path.join(root, 'assets/cdn', item.image.split('/').pop())).size > 5000),
        'cartoon avatar backup assets are real compressed images');
    const avatarSandbox = {
        module: { exports: {} },
        exports: {},
        console,
        require: name => (name === './api' ? { signedUrls: async () => [] } : ui),
        wx: {},
    };
    vm.runInNewContext(fs.readFileSync(path.join(root, 'utils/avatar.js'), 'utf8'), avatarSandbox);
    const resolvedArt = await avatarSandbox.module.exports.resolve('preset:art:1', '雪友');
    eq(resolvedArt.photoUrl, 'https://www.xueliski.top/assets/avatar-art-1.jpg', 'built-in avatar resolves to CDN image');
    eq(resolvedArt.isPhoto, true, 'built-in avatar renders as an image');
    const resolvedLegacy = await avatarSandbox.module.exports.resolve('preset:2', '雪友');
    eq(resolvedLegacy.photoUrl, '', 'legacy text avatar falls back to a glyph');
    eq(resolvedLegacy.className, '', 'legacy text avatar has no color class');
    eq(resolvedLegacy.glyph, '雪', 'legacy text avatar uses the nickname initial');
    const avatarUtilSource = fs.readFileSync(path.join(root, 'utils/avatar.js'), 'utf8');
    check(avatarUtilSource.indexOf('ui.avatarImage(value)') >= 0
        && avatarUtilSource.indexOf('photoUrl: builtin') >= 0,
        'avatar resolver prefers built-in images over cloud signed urls');
    check(memberEditSource.indexOf('artPresets: ui.AVATAR_ILLUSTRATIONS') >= 0
        && memberEditSource.indexOf('presets: ui.AVATAR_PRESETS') < 0
        && memberEditSource.indexOf('avatarUtil.resolve(key,') >= 0
        && memberEditSource.indexOf('原有文字头像已下线') >= 0,
        'avatar editor lists only cartoon avatars and guides legacy users');
    check(memberEditView.indexOf('wx:for="{{artPresets}}"') >= 0
        && memberEditView.indexOf('wx:for="{{presets}}"') < 0
        && memberEditView.indexOf('src="{{item.image}}"') >= 0
        && memberEditView.indexOf('卡通头像') >= 0,
        'cartoon avatar grid renders local images');
    check(recordsSource.indexOf('options.tab') >= 0, 'records read tab from query');
    check(membersSource.indexOf("api.list('members'") >= 0, 'members page loads all users');
    check(membersView.indexOf('完整注册信息') >= 0, 'members full profile');
    check(adminViewNow.indexOf('onMembers') >= 0, 'admin link to all users');

    // 实名资料：格式 / 校验位 / 完整展示 / 报名自动带入
    eq(profile.isValidIdCard('11010519491231002X'), true, 'valid id card checksum');
    eq(profile.isValidIdCard('110105198806150032'), true, 'second valid id card');
    eq(profile.isValidIdCard('110105194912310021'), false, 'invalid id card checksum');
    eq(profile.isValidIdCard('123'), false, 'short id card rejected');
    eq(profile.validateIdCard(''), '', 'empty id card is optional');
    check(profile.validateIdCard('1101051949123100').indexOf('18 位') >= 0, 'id card length error');
    eq(profile.normalizeIdCard(' 11010519491231002x '), '11010519491231002X', 'normalize id card');
    eq(profile.maskIdCard, undefined, 'id card masking removed');
    eq(profile.normalizeIdCard('11010519491231002X'), '11010519491231002X', 'full id card kept');
    eq(profile.maskPhone('13800138000'), '138****8000', 'mask phone');
    eq(profile.validatePhone('13800138000'), '', 'valid phone');
    check(profile.validatePhone('12345').indexOf('11 位') >= 0, 'invalid phone');
    eq(profile.validateRealName('张三'), '', 'valid real name');
    check(profile.validateRealName('A').indexOf('2-20') >= 0, 'short real name rejected');
    eq(profile.GENDERS.filter(item => item.value).length, 2, 'only male / female are selectable values');
    eq(profile.GENDERS.filter(item => item.value).map(item => item.label).join('/'), '男/女', 'gender option labels');
    eq(profile.GENDERS[0].value, '', 'gender placeholder has no value');
    eq(profile.GENDER_PLACEHOLDER, '请选择性别', 'gender placeholder');
    eq(profile.genderLabel('male'), '男', 'gender label male');
    eq(profile.genderLabel('female'), '女', 'gender label female');
    eq(profile.genderLabel('女'), '女', 'legacy chinese gender');
    eq(profile.genderLabel(''), '未填写', 'gender label empty');
    eq(profile.genderLabel('other'), '未填写', 'legacy other gender hidden');
    eq(profile.genderLabel('保密'), '未填写', 'legacy confidential gender hidden');
    const fullProfile = {
        real_name: '张三', id_card_no: '11010519491231002X', phone: '13800138000',
        gender: 'male', display_name: '雪友',
    };
    assert.deepStrictEqual(profile.signupValues(fullProfile), {
        realName: '张三', idCardNo: '11010519491231002X', phone: '13800138000', gender: 'male',
    }); passed += 1;
    eq(profile.signupValues({ display_name: '雪友' }).realName, '雪友', 'signup falls back to nickname');
    eq(profile.isComplete(fullProfile), true, 'complete profile');
    eq(profile.isComplete(Object.assign({}, fullProfile, { gender: 'other' })), false, 'other gender not complete');
    eq(profile.isComplete({ display_name: '雪友' }), false, 'incomplete profile');
    check(profile.completenessText(fullProfile).indexOf('已完整') >= 0, 'completeness text');
    assert.deepStrictEqual(profile.profileOf({}), {
        realName: '', idCardNo: '', phone: '', gender: '',
    }); passed += 1;

    // 真 .xlsx：ZIP 头、工作表 XML、长数字以文本保存、CSV / TSV 兜底
    const workbook = xlsx.buildWorkbook([
        {
            name: '参团人员名单',
            columns: [{ title: '序号', width: 8 }, { title: '姓名' }, { title: '身份证号' }, { title: '金额' }],
            rows: [[1, '张三', '11010519491231002X', 1280.5], [2, '<测试&', '', 0]],
        },
        { name: '活动汇总', columns: [{ title: '活动' }, { title: '订单数' }], rows: [['北大湖跨年团', 1]] },
    ]);
    check(workbook instanceof ArrayBuffer, 'workbook is ArrayBuffer');
    const wbBytes = Buffer.from(workbook);
    eq(wbBytes.slice(0, 4).toString('hex'), '504b0304', 'xlsx zip signature');
    const wbText = wbBytes.toString('utf8');
    check(wbText.indexOf('[Content_Types].xml') >= 0, 'xlsx content types part');
    check(wbText.indexOf('xl/worksheets/sheet1.xml') >= 0, 'xlsx sheet1 part');
    check(wbText.indexOf('xl/worksheets/sheet2.xml') >= 0, 'xlsx sheet2 part');
    check(wbText.indexOf('参团人员名单') >= 0 && wbText.indexOf('活动汇总') >= 0, 'xlsx sheet names');
    check(wbText.indexOf('11010519491231002X') >= 0, 'xlsx keeps id card as text');
    check(wbText.indexOf('<v>1280.5</v>') >= 0, 'xlsx numeric cell');
    check(wbText.indexOf('&lt;测试&amp;') >= 0, 'xml special chars escaped');
    const table = xlsx.tableRows({ columns: [{ title: '姓名' }, { title: '金额' }], rows: [['张三', 12]] });
    assert.deepStrictEqual(table, [['姓名', '金额'], ['张三', 12]]); passed += 1;
    eq(xlsx.toCsv([['姓名'], ['张三']]).charCodeAt(0), 0xFEFF, 'csv has UTF-8 BOM');
    check(xlsx.toCsv([['=1+1']]).indexOf("'=1+1") >= 0, 'csv formula injection guarded');
    eq(xlsx.toTsv([['姓名', '金额'], ['张三', 12]]), '姓名\t金额\n张三\t12', 'tsv for clipboard');

    // 页面接线：实名资料、报名自动带入；全站台账 / 导出已下线，只保留单活动导出。
    const appJsonNow = JSON.parse(fs.readFileSync(path.join(root, 'app.json'), 'utf8'));
    const memberEditNow = fs.readFileSync(path.join(root, 'pages/member-edit/member-edit.js'), 'utf8');
    const memberEditViewNow = fs.readFileSync(path.join(root, 'pages/member-edit/member-edit.wxml'), 'utf8');
    const tripDetailNow = fs.readFileSync(path.join(root, 'pages/trip-detail/trip-detail.js'), 'utf8');
    const tripDetailViewNow = fs.readFileSync(path.join(root, 'pages/trip-detail/trip-detail.wxml'), 'utf8');
    const mineViewNow = fs.readFileSync(path.join(root, 'pages/mine/mine.wxml'), 'utf8');
    const tripsViewNow = fs.readFileSync(path.join(root, 'pages/trips/trips.wxml'), 'utf8');
    const tripsLogicNow = fs.readFileSync(path.join(root, 'pages/trips/trips.js'), 'utf8');
    const actListViewNow = fs.readFileSync(path.join(root, 'pages/activity-list/activity-list.wxml'), 'utf8');
    const actListLogicNow = fs.readFileSync(path.join(root, 'pages/activity-list/activity-list.js'), 'utf8');
    check(appJsonNow.pages.indexOf('pages/trip-members/trip-members') < 0
        && appJsonNow.pages.indexOf('pages/carpool-members/carpool-members') < 0
        && !fs.existsSync(path.join(root, 'pages/trip-members/trip-members.js'))
        && !fs.existsSync(path.join(root, 'pages/carpool-members/carpool-members.js')),
        'global roster and export pages removed');
    check(memberEditNow.indexOf('real_name') >= 0 && memberEditNow.indexOf('id_card_no') >= 0
        && memberEditNow.indexOf('gender') >= 0, 'member edit saves profile');
    check(memberEditViewNow.indexOf('个人信息') >= 0 && memberEditViewNow.indexOf('onGenderChange') >= 0, 'profile form fields');
    // 资料页实名 + 基础信息合并为单一「个人信息」折叠区块：标题点击切换，wx:if 控制，徽章反映整体完成度。
    const memberEditStyleNow = fs.readFileSync(path.join(root, 'pages/member-edit/member-edit.wxss'), 'utf8');
    check(memberEditNow.indexOf('infoExpanded: false') >= 0
        && memberEditNow.indexOf('infoDone: false') >= 0
        && memberEditNow.indexOf('onToggleInfo()') >= 0
        && memberEditNow.indexOf('infoDone: check.complete') >= 0
        && memberEditNow.indexOf('realInfoExpanded') < 0
        && memberEditNow.indexOf('basicInfoExpanded') < 0,
        'merged personal-info section tracks collapse state and overall completion');
    check(memberEditViewNow.indexOf('bindtap="onToggleInfo"') >= 0
        && memberEditViewNow.indexOf('wx:if="{{infoExpanded}}"') >= 0
        && memberEditViewNow.indexOf('{{infoDone ? \'已填写完整\' : \'待补充\'}}') >= 0
        && memberEditViewNow.indexOf('class="fold-arrow {{infoExpanded ? \'fold-arrow-open\' : \'\'}}"') >= 0
        && memberEditViewNow.indexOf('onToggleRealInfo') < 0
        && memberEditViewNow.indexOf('onToggleBasicInfo') < 0,
        'profile renders one collapsible personal-info head with badge and rotating arrow');
    // 所有 6 个必填字段都收在同一折叠区块内。
    check(['onDisplayNameInput', 'onRealNameInput', 'onIdCardInput', 'onPhoneInput', 'onGenderChange', 'onLevelChange']
        .every(handler => memberEditViewNow.indexOf(handler) >= 0),
        'merged section keeps all six required profile fields');
    check(memberEditStyleNow.indexOf('.fold-head') >= 0
        && memberEditStyleNow.indexOf('.fold-arrow-open') >= 0
        && /\.fold-arrow\s*\{[^}]*transform:\s*rotate\(-90deg\)/.test(memberEditStyleNow)
        && /\.fold-arrow-open\s*\{[^}]*transform:\s*rotate\(0deg\)/.test(memberEditStyleNow),
        'collapse styles rotate the arrow between folded and open states');
    check(tripDetailNow.indexOf('onUseProfile') >= 0 && tripDetailNow.indexOf('participant_id_card') >= 0,
        'signup autofill and participant snapshot');
    check(tripDetailViewNow.indexOf('调用我的资料') >= 0 && tripDetailViewNow.indexOf('onIdCardInput') >= 0,
        'signup form has real-name fields');
    const rosterSource = fs.readFileSync(path.join(root, 'utils/roster.js'), 'utf8');
    const exportFileSource = fs.readFileSync(path.join(root, 'utils/export-file.js'), 'utf8');
    check(tripDetailNow.indexOf('roster.buildOrderSheets') >= 0
        && tripDetailNow.indexOf('onExportRoster') >= 0
        && tripDetailNow.indexOf('onShareRoster') >= 0
        && tripDetailNow.indexOf('onCopyRoster') >= 0
        && exportFileSource.indexOf('xlsx.buildWorkbook') >= 0
        && tripDetailNow.indexOf('onRoster') < 0,
        'only the in-activity export remains');
    // 名单转发修复：同步写 xlsx + 点击手势内打开文档预览(右上角菜单转发)，失败自动复制名单兜底。
    const shareRosterBody = tripDetailNow.slice(tripDetailNow.indexOf('onShareRoster()'), tripDetailNow.indexOf('onCopyRoster()'));
    const exportRosterBody = tripDetailNow.slice(tripDetailNow.indexOf('onExportRoster()'), tripDetailNow.indexOf('onShareRoster()'));
    check(exportFileSource.indexOf('writeFileSync') >= 0
        && exportFileSource.indexOf('shareWorkbookSync') >= 0
        && exportFileSource.indexOf('downloadWorkbookSync') >= 0
        && exportFileSource.indexOf('openDocumentSync') >= 0
        && exportFileSource.indexOf('showMenu: true') >= 0
        && exportFileSource.indexOf('名单已复制，可直接粘贴到 Excel 或微信') >= 0
        && exportFileSource.indexOf('文件转发失败') < 0
        && tripDetailNow.indexOf('exporter.shareWorkbookSync') >= 0
        && tripDetailNow.indexOf('exporter.downloadWorkbookSync') >= 0
        && shareRosterBody.indexOf('await') < 0
        && exportRosterBody.indexOf('await') < 0,
        'roster export/share open xlsx synchronously inside user tap with positive clipboard fallback');
    {
        const exporter = require('../utils/export-file');
        const savedWx = {
            env: global.wx.env,
            getFileSystemManager: global.wx.getFileSystemManager,
            shareFileMessage: global.wx.shareFileMessage,
            openDocument: global.wx.openDocument,
            setClipboardData: global.wx.setClipboardData,
            showToast: global.wx.showToast,
        };
        const events = [];
        global.wx.env = { USER_DATA_PATH: '/mock/user' };
        global.wx.getFileSystemManager = () => ({
            writeFileSync: (filePath, data) => {
                check(typeof filePath === 'string' && filePath.indexOf('/mock/user/') === 0,
                    'writeFileSync receives filePath as string positional argument');
                events.push(['write', filePath, data.length]);
            },
        });
        global.wx.shareFileMessage = ({ filePath, fileName, success, fail }) => {
            events.push(['share', filePath, fileName]);
            if (global.wx.__shareFail) fail({ errMsg: 'shareFileMessage:fail' });
            else success();
        };
        global.wx.openDocument = ({ filePath, showMenu, fail }) => {
            events.push(['open', filePath, showMenu]);
            if (global.wx.__openFail) fail({ errMsg: 'openDocument:fail' });
        };
        global.wx.setClipboardData = ({ data }) => events.push(['copy', data]);
        global.wx.showToast = ({ title }) => events.push(['toast', title]);
        const sampleSheets = [{ name: '参团人员名单', columns: [{ title: '姓名' }], rows: [['张三']] }];
        try {
            events.length = 0;
            exporter.shareWorkbookSync(sampleSheets, 'trip_1_members', '测试活动_活动报名名单');
            check(events[0][0] === 'write' && events[1][0] === 'open'
                && events[1][1].indexOf('.xlsx') > 0 && events[1][2] === true,
                'shareWorkbookSync writes xlsx and opens preview with forward menu synchronously');
            events.length = 0;
            global.wx.__openFail = true;
            exporter.downloadWorkbookSync(sampleSheets, 'trip_1_members', '测试活动_活动报名名单');
            check(events.map(item => item[0]).join(',') === 'write,open,copy,toast'
                && events[3][1].indexOf('名单已复制') >= 0,
                'preview failure auto-copies roster with positive toast');
            events.length = 0;
            global.wx.openDocument = undefined;
            global.wx.__shareFail = true;
            exporter.shareWorkbookSync(sampleSheets, 'trip_1_members', '测试活动_活动报名名单');
            check(events.map(item => item[0]).join(',') === 'write,share,copy,toast',
                'no preview capability falls back to shareFileMessage then clipboard');
        } finally {
            Object.keys(savedWx).forEach(key => { global.wx[key] = savedWx[key]; });
            delete global.wx.__shareFail;
            delete global.wx.__openFail;
        }
    }
    check(tripDetailNow.indexOf('maskIdCard') < 0 && rosterSource.indexOf('idCardFull') >= 0
        && rosterSource.indexOf("['证件号处理', '完整身份证号']") >= 0 && rosterSource.indexOf('活动汇总') >= 0,
        'roster shows full id and builds summary sheet');
    check(tripsViewNow.indexOf('onRoster') < 0 && tripsLogicNow.indexOf('onRoster') < 0
        && tripsViewNow.indexOf('参团人员台账') < 0 && tripsViewNow.indexOf('Excel 导出') < 0,
        'trip module has no global export entry');
    check(mineViewNow.indexOf('onTripMembers') < 0 && mineViewNow.indexOf('参团人员台账') < 0
        && adminViewNow.indexOf('onTripMembers') < 0 && adminViewNow.indexOf('item.detail.realName') >= 0,
        'admin entries no longer link to global ledger; review keeps real-name info');

    // 提交审核前的资料完整度：与云端 member_profile_complete 保持同一套必填项
    const completeForReview = {
        display_name: '雪友', real_name: '张三', id_card_no: '11010519491231002X',
        phone: '13800138000', gender: 'male', snow_level: 'beginner',
    };
    eq(profile.REVIEW_FIELDS.length, 6, 'six mandatory fields');
    eq(profile.reviewCheck(completeForReview).complete, true, 'complete registration profile');
    eq(profile.reviewCheck(completeForReview).missing.length, 0, 'no missing fields');
    eq(profile.reviewChecklist(completeForReview).length, 6, 'checklist has all fields');
    check(profile.reviewChecklist(completeForReview).every(item => item.done), 'checklist all done');
    // 紧急联系人已下线：运行时代码、页面与导出列都不应再出现该字段或该项。
    const removedFieldFiles = ['utils/api.js', 'utils/profile.js', 'utils/guard.js',
        'pages/member-edit/member-edit.js', 'pages/member-edit/member-edit.wxml',
        'pages/admin/admin.js', 'pages/admin/admin.wxml', 'pages/members/members.js',
        'pages/members/members.wxml', 'pages/mine/mine.wxml'];
    const fieldOffenders = removedFieldFiles.filter(file =>
        /emergency_contact|emergencyContact|紧急联系人/.test(fs.readFileSync(path.join(root, file), 'utf8')));
    eq(fieldOffenders.length, 0, 'emergency contact fully removed: ' + fieldOffenders.join(','));
    const badCard = Object.assign({}, completeForReview, { id_card_no: '110105194912310021' });
    check(profile.reviewCheck(badCard).missing.some(item => item.indexOf('身份证号') >= 0), 'invalid id card blocks submit');
    const badPhone = Object.assign({}, completeForReview, { phone: '12345' });
    check(profile.reviewCheck(badPhone).missing.some(item => item.indexOf('手机号') >= 0), 'invalid phone blocks submit');
    const noGender = Object.assign({}, completeForReview, { gender: '' });
    check(profile.reviewCheck(noGender).missing.indexOf('性别') >= 0, 'missing gender blocks submit');
    const otherGender = Object.assign({}, completeForReview, { gender: 'other' });
    check(profile.reviewCheck(otherGender).missing.indexOf('性别') >= 0, 'other gender cannot submit review');
    check(memberEditViewNow.indexOf('genderLabels[genderIndex]') >= 0
        && tripDetailViewNow.indexOf('genderLabels[genderIndex]') >= 0,
        'gender pickers render selected label');
    eq(profile.GENDERS[0].label, profile.GENDER_PLACEHOLDER, 'picker starts at placeholder');
    check(tripDetailNow.indexOf('请选择性别') >= 0, 'signup requires gender selection');
    eq(profile.reviewCheck({}).complete, false, 'empty profile cannot submit');
    check(profile.reviewHint(completeForReview).indexOf('可以提交审核') >= 0, 'complete hint');
    check(profile.reviewHint(Object.assign({}, completeForReview, { gender: '' })).indexOf('性别') >= 0,
        'incomplete hint lists missing');

    // 资料完整 → 提交审核 → 管理员审批 的页面与云函数接线
    const reviewEdit = fs.readFileSync(path.join(root, 'pages/member-edit/member-edit.js'), 'utf8');
    const reviewEditView = fs.readFileSync(path.join(root, 'pages/member-edit/member-edit.wxml'), 'utf8');
    const membersDraft = fs.readFileSync(path.join(root, 'pages/members/members.js'), 'utf8');
    const loginSource = fs.readFileSync(path.join(root, 'pages/login/login.js'), 'utf8');
    const gateSource = fs.readFileSync(path.join(root, 'components/access-gate/access-gate.js'), 'utf8');
    const apiSource = fs.readFileSync(path.join(root, 'utils/api.js'), 'utf8');
    // 保存与提交合并为一步：草稿/驳回时一次 updateMember 同时写资料与 status=pending。
    check(reviewEdit.indexOf('async onSubmit()') >= 0
        && reviewEdit.indexOf("payload.status = 'pending'") >= 0
        && reviewEdit.indexOf('api.updateMember(payload)') >= 0
        && reviewEdit.indexOf('onSubmitReview') < 0
        && reviewEdit.indexOf('api.submitForReview') < 0,
        'save and submit merged into one updateMember call with pending status');
    check(reviewEdit.indexOf('onWithdraw') >= 0 && reviewEdit.indexOf('api.withdrawReview') >= 0,
        'withdraw review action wired');
    check(reviewEdit.indexOf('refreshReview') >= 0 && reviewEdit.indexOf('buildPayload') >= 0,
        'profile payload built before saving');
    check(reviewEditView.indexOf('保存并提交审核') >= 0 && reviewEditView.indexOf('撤回申请') >= 0
        && reviewEditView.indexOf('bindtap="onSubmitReview"') < 0,
        'single save-and-submit button visible, separate submit button removed');
    check(adminSource.indexOf("label: '未提交'") >= 0
        && adminSource.indexOf("canApprove: row.status === 'pending'") >= 0,
        'admin only approves submitted requests');
    check(membersDraft.indexOf("label: '未提交'") >= 0, 'user directory has draft filter');
    check(mineSource.indexOf("draft: { text: '资料待完善'") >= 0, 'mine draft state');
    check(loginSource.indexOf("member.status === 'draft'") >= 0, 'login draft toast');
    check(gateSource.indexOf('showEdit') >= 0, 'gate routes to profile editor');
    const gateViewNotice = fs.readFileSync(path.join(root, 'components/access-gate/access-gate.wxml'), 'utf8');
    const gateStyleNotice = fs.readFileSync(path.join(root, 'components/access-gate/access-gate.wxss'), 'utf8');
    check(gateViewNotice.indexOf('gate.notice') >= 0
        && gateViewNotice.indexOf('gate-notice-title') >= 0
        && gateViewNotice.indexOf('gate.notice.lines') >= 0,
        'access-gate renders onboarding notice block');
    check(gateStyleNotice.indexOf('.gate-notice') >= 0 && gateStyleNotice.indexOf('#FFF8E8') >= 0,
        'access-gate styles notice block with warm highlight');
    check(apiSource.indexOf('function submitForReview') >= 0 && apiSource.indexOf('function withdrawReview') >= 0,
        'api review actions exported');

    // 共享名单模块：参团 / 拼车两套列定义、装饰字段与三工作表真 .xlsx。
    eq(roster.ORDER_COLUMNS.length, 22, 'order export has 22 columns');
    eq(roster.CARPOOL_COLUMNS.length, 19, 'carpool export has 19 columns');
    eq(roster.ORDER_COLUMNS[9].title, '身份证号', 'order export includes id card');
    eq(roster.CARPOOL_COLUMNS[10].title, '身份证号', 'carpool export includes id card');
    const orderFixture = {
        id: 31, trip_id: 8, owner_id: 'u1', owner_name: '雪友',
        option_name: '标准档', quantity: 2, amount: 400,
        participant_name: '张三', participant_id_card: '11010519491231002X',
        participant_phone: '13800138000', participant_gender: 'male',
        payment_status: 'unpaid', payment_method: 'offline', out_trade_no: 'SKI31',
        status: 'pending', note: '靠窗', payment_note: '',
        created_at: '2026-11-10T10:00:00Z',
    };
    const tripFixture = {
        id: 8, title: '北大湖跨年团', depart_time: '2026-12-01 07:00',
        return_time: '2026-12-01 18:00', gather_place: '东门',
    };
    const memberFixture = {
        owner_id: 'u1', display_name: '雪友一号', real_name: '张三',
        id_card_no: '11010519491231002X', phone: '13800138000', gender: 'male',
        snow_level: 'beginner', role: 'admin', status: 'active',
    };
    const decoratedOrder = roster.decorateOrder(orderFixture, tripFixture, memberFixture);
    eq(decoratedOrder.idCardFull, '11010519491231002X', 'order roster keeps full id card');
    eq(decoratedOrder.roleText, '俱乐部管理员', 'order roster shows admin role');
    eq(decoratedOrder.idCardSource, '报名时填写', 'order roster prefers order snapshot');
    eq(decoratedOrder.realName, '张三', 'order roster shows real name');
    const carpoolFixture = {
        id: 7, post_id: 5, owner_id: 'u1', owner_name: '雪友一号', seats: 2,
        note: '可带装备', contact: '', status: 'joined', created_at: '2026-11-10T10:00:00Z',
    };
    const postFixture = {
        id: 5, kind: 'carpool', title: '周末拼车', depart_time: '2026-12-01 07:00',
        return_time: '2026-12-01 18:00', depart_place: '市区', resort: '北大湖', owner_name: '发起人',
    };
    const decoratedSignup = roster.decorateSignup(carpoolFixture, postFixture, memberFixture);
    eq(decoratedSignup.idCardFull, '11010519491231002X', 'carpool roster keeps full id card');
    eq(decoratedSignup.kindText, '拼车', 'carpool roster labels kind');
    eq(decoratedSignup.seats, 2, 'carpool roster keeps seats');
    eq(decoratedSignup.hasProfile, true, 'carpool roster marks linked profile');
    eq(roster.decorateSignup(carpoolFixture, postFixture, {}).idCardText, '未填写', 'missing profile degrades gracefully');
    const orderSheets = roster.buildOrderSheets({ rows: [decoratedOrder], adminName: '管理员', scopeText: '本活动' });
    const carpoolSheets = roster.buildCarpoolSheets({ rows: [decoratedSignup], adminName: '管理员', scopeText: '全部信息' });
    eq(orderSheets.length, 3, 'order export has three sheets');
    eq(carpoolSheets.length, 3, 'carpool export has three sheets');
    eq(orderSheets[0].rows[0].length, roster.ORDER_COLUMNS.length, 'order rows align with columns');
    eq(carpoolSheets[0].rows[0].length, roster.CARPOOL_COLUMNS.length, 'carpool rows align with columns');
    eq(orderSheets[0].rows[0][9], '11010519491231002X', 'order sheet writes full id card');
    eq(carpoolSheets[0].rows[0][10], '11010519491231002X', 'carpool sheet writes full id card');
    // 多人报名：participants_json 里性别是英文 male/female，导出表格必须显示为中文。
    const multiPeople = [
        { name: '本人', idCardNo: '11010519491231002X', phone: '13800138000', gender: 'male' },
        { name: '李四', idCardNo: '11010519491231003X', phone: '13900139000', gender: 'female' },
    ];
    const multiOrderRows = roster.buildOrderSheets({ rows: [Object.assign({}, decoratedOrder, { participants: multiPeople })] })[0].rows;
    eq(multiOrderRows[0][8], '男', 'order sheet renders male as Chinese for multi signup');
    eq(multiOrderRows[1][8], '女', 'order sheet renders female as Chinese for multi signup');
    const multiCarpoolRows = roster.buildCarpoolSheets({ rows: [Object.assign({}, decoratedSignup, { participants: multiPeople })] })[0].rows;
    eq(multiCarpoolRows[0][9], '男', 'carpool sheet renders male as Chinese for multi signup');
    eq(multiCarpoolRows[1][9], '女', 'carpool sheet renders female as Chinese for multi signup');
    [orderSheets, carpoolSheets].forEach((sheets, index) => {
        const bytes = Buffer.from(xlsx.buildWorkbook(sheets));
        eq(bytes.slice(0, 4).toString('hex'), '504b0304', `roster ${index} xlsx zip signature`);
        check(bytes.toString('utf8').indexOf('11010519491231002X') >= 0, `roster ${index} xlsx keeps full id card`);
    });

    // 页面接线：拼车 / 同行招募报名人员信息、单活动名单导出、管理员可报名。
    const carpoolDetailNow = fs.readFileSync(path.join(root, 'pages/carpool-detail/carpool-detail.js'), 'utf8');
    const carpoolDetailViewNow = fs.readFileSync(path.join(root, 'pages/carpool-detail/carpool-detail.wxml'), 'utf8');
    const indexViewNow = fs.readFileSync(path.join(root, 'pages/index/index.wxml'), 'utf8');
    const indexLogicNow = fs.readFileSync(path.join(root, 'pages/index/index.js'), 'utf8');
    check(carpoolDetailNow.indexOf('api.carpoolRoster(id)') >= 0
        && carpoolDetailNow.indexOf('buildWallAvatars') >= 0
        && carpoolDetailNow.indexOf('canSeeRoster = isAdmin || isHost') >= 0,
        'carpool detail loads member-only roster wall for host/admin');
    check(carpoolDetailViewNow.indexOf('报名人员（{{signupPeople}} 人）') >= 0
        && carpoolDetailViewNow.indexOf('roster-wall') >= 0
        && carpoolDetailViewNow.indexOf('onCarpoolMembers') < 0
        && carpoolDetailViewNow.indexOf('member-detail') < 0
        && carpoolDetailViewNow.indexOf('onOpenWallAvatar') >= 0,
        'carpool detail shows avatar wall with click-through details only');
    check(carpoolDetailNow.indexOf('canJoin = !isHost && !isAdmin') >= 0
        && carpoolDetailNow.indexOf('api.carpoolJoin(this.data.id)') >= 0
        && carpoolDetailNow.indexOf("onOpenWallAvatar") >= 0
        && carpoolDetailNow.indexOf('carpool_signup_contacts') < 0,
        'regular members join with own profile; roster wall gated to host/admin');
    check(carpoolDetailViewNow.indexOf('bindtap="onOpenWallAvatar"') >= 0
        && carpoolDetailViewNow.indexOf('person-panel') >= 0
        && carpoolDetailViewNow.indexOf('onClosePerson') >= 0,
        'avatar names open a detail popup with three elements');
    check(indexViewNow.indexOf('报名人员汇总') < 0 && indexViewNow.indexOf('onCarpoolMembers') < 0
        && indexLogicNow.indexOf('onCarpoolMembers') < 0
        && mineSource.indexOf('/pages/carpool-members/carpool-members') < 0,
        'buddy module and mine have no roster summary entry');
    check(tripDetailNow.indexOf('roster.buildOrderSheets') >= 0
        && tripDetailNow.indexOf('onExportRoster') >= 0 && tripDetailNow.indexOf('onShareRoster') >= 0
        && tripDetailNow.indexOf('onCopyRoster') >= 0 && tripDetailNow.indexOf("api.list('members'") >= 0,
        'trip detail exports single-activity roster');
    // 头像墙点头像查看报名信息：仅管理员可看，ownerId 精确关联实名名单。
    check(tripDetailNow.indexOf('onOpenRosterAvatar') >= 0
        && tripDetailNow.indexOf('ownerId: row.ownerId') >= 0
        && tripDetailNow.indexOf("ui.toast('仅俱乐部管理员可查看报名信息')") >= 0
        && tripDetailNow.indexOf('if (!this.data.isAdmin)') >= 0,
        'roster avatar opens real signup info for admins only, guests get no permission toast');
    check(tripDetailViewNow.indexOf('data-owner-id="{{item.ownerId}}" bindtap="onOpenRosterAvatar"') >= 0
        && tripDetailViewNow.indexOf('detailPerson.sections') >= 0,
        'roster avatars are tappable and detail popup supports multi-person sections');
    check(tripDetailViewNow.indexOf('导出本活动名单') >= 0
        && tripDetailViewNow.indexOf('onOpenRosterAvatar') >= 0
        && tripDetailViewNow.indexOf('onOpenPerson') < 0
        && tripDetailViewNow.indexOf('onToggleOrderDetail') < 0
        && tripDetailViewNow.indexOf('全部活动台账') < 0
        && tripDetailViewNow.indexOf('member-detail') < 0,
        'trip detail keeps in-activity export and avatar click-through, no inline person list');
    check(tripDetailNow.indexOf('contactText: row.contact_name') >= 0,
        'my orders keep contact text after roster refactor');
    check(tripDetailViewNow.indexOf('wx:if="{{trip.isOpen}}"') >= 0
        && tripDetailViewNow.indexOf('wx:if="{{!loading && !error}}"') >= 0
        && tripDetailViewNow.indexOf('!canManage && trip.isOpen') < 0,
        'admin can sign up for a trip');
    // 同行招募：普通会员用「加入」按钮一键报名（不使用填表）；报名人员只对发起人/管理员可见。
    check(carpoolDetailViewNow.indexOf('bindtap="onJoin"') >= 0
        && carpoolDetailViewNow.indexOf('>加入<') >= 0
        && carpoolDetailViewNow.indexOf('取消报名') < 0
        && carpoolDetailViewNow.indexOf('加入这次出行') < 0
        && carpoolDetailNow.indexOf('async onJoin()') >= 0
        && carpoolDetailNow.indexOf('async onSignup()') < 0
        && carpoolDetailNow.indexOf('async onCancelSignup()') < 0
        && carpoolDetailNow.indexOf('people_input') < 0,
        'carpool join button uses own profile, no multi-person form; roster gated by role');

    // 旧收款配置与接入说明页已移除：真实支付走服务端 wxpay/vpay 配置，不再维护线下收款信息。
    const paymentUtilNow = fs.readFileSync(path.join(root, 'utils/payment.js'), 'utf8');
    check(!fs.existsSync(path.join(root, 'pages/payment/payment.js'))
        && !fs.existsSync(path.join(root, 'pages/payment/payment.wxml'))
        && appJsonNow.pages.indexOf('pages/payment/payment') < 0,
        'legacy payment settings page and registration removed');
    check(mineViewNow.indexOf('收款与支付接入') < 0
        && mineViewNow.indexOf('bindtap="onPayment"') < 0
        && mineSource.indexOf('onPayment()') < 0
        && mineSource.indexOf('仅管理员可查看收款与支付说明') < 0,
        'mine page removes legacy payment settings entry');
    check(tripsViewNow.indexOf('onPayment') < 0
        && tripsLogicNow.indexOf('onPayment()') < 0
        && tripsLogicNow.indexOf('gatewayReady') < 0,
        'trips page removes legacy payment entry');
    check(actListLogicNow.indexOf('onPayment()') < 0
        && actListLogicNow.indexOf('payment.readiness()') < 0,
        'activity list drops legacy payment readiness');
    check(actListViewNow.indexOf('class="small muted" wx:if="{{isAdmin}}">{{item.paymentText}}') >= 0,
        'activity list hides payment method from members');
    check(tripDetailViewNow.indexOf('收款与支付（管理员）') < 0
        && tripDetailViewNow.indexOf('复制收款账号') < 0
        && tripDetailViewNow.indexOf('当前为线下收款') < 0,
        'trip detail admin payee/payment card is hidden');
    check(tripDetailViewNow.indexOf('合计金额<block wx:if="{{isAdmin}}">') >= 0
        && tripDetailViewNow.indexOf('paymentChannelText') < 0,
        'trip detail hides payment channel from members');
    check(tripDetailNow.indexOf('getPaymentSettings') < 0
        && tripDetailNow.indexOf('settings.payee_account') < 0
        && tripDetailNow.indexOf('onOpenPayment') < 0
        && tripDetailNow.indexOf('onCopyAccount') < 0
        && tripDetailNow.indexOf('const isAdmin = access.isAdmin') >= 0,
        'trip detail no longer loads or displays legacy payee settings');
    check(tripDetailNow.indexOf('请按收款说明付款') < 0
        && paymentUtilNow.indexOf('请按收款说明付款') < 0,
        'signup wording is neutral');
    check(apiSource.indexOf('getPaymentSettings') < 0
        && apiSource.indexOf('savePaymentSettings') < 0
        && apiSource.indexOf('仅管理员可读可保存') < 0,
        'api no longer exposes legacy payment settings');
    check(tripDetailViewNow.indexOf('提交后请联系俱乐部管理员完成付款确认') >= 0,
        'members get a neutral payment next step without seeing payee details');
    check(tripDetailViewNow.indexOf('确认收款') < 0
        && tripDetailViewNow.indexOf('撤销收款') < 0
        && tripDetailViewNow.indexOf('onConfirmPaid') < 0,
        'trip detail removes admin confirm-paid / revoke-paid buttons');
    check(tripDetailViewNow.indexOf('我的订单') < 0
        && tripDetailViewNow.indexOf('你还没有报名这次活动') < 0
        && tripDetailViewNow.indexOf('myOrders') < 0,
        'trip detail removes the my-orders section');

    // 管理员用户管理：物理删除用户（不可恢复、下次登录重新注册、本人与最后一名管理员受保护）。
    const deleteApiNow = fs.readFileSync(path.join(root, 'utils/api.js'), 'utf8');
    const memberAdminNow = fs.readFileSync(path.join(root, 'utils/member-admin.js'), 'utf8');
    const membersLogicNow = fs.readFileSync(path.join(root, 'pages/members/members.js'), 'utf8');
    const membersViewNow = fs.readFileSync(path.join(root, 'pages/members/members.wxml'), 'utf8');
    const adminLogicNow = fs.readFileSync(path.join(root, 'pages/admin/admin.js'), 'utf8');
    const mineLogicNow = fs.readFileSync(path.join(root, 'pages/mine/mine.js'), 'utf8');
    const memberEditLogicNow = fs.readFileSync(path.join(root, 'pages/member-edit/member-edit.js'), 'utf8');
    const loginLogicNow = fs.readFileSync(path.join(root, 'pages/login/login.js'), 'utf8');
    const guardLogicNow = fs.readFileSync(path.join(root, 'utils/guard.js'), 'utf8');
    eq(ui.memberStatusLabel('cancelled'), '账号已被移除', 'legacy removed status label');
    check(guardLogicNow.indexOf("cancelled: {") >= 0 && guardLogicNow.indexOf("state = 'cancelled'") >= 0
        && guardLogicNow.indexOf('该账号已被管理员移除，请重新登录注册') >= 0,
        'legacy removed accounts are told to re-register');
    check(deleteApiNow.indexOf('async function deleteMember') >= 0
        && deleteApiNow.indexOf("/api/members/${id}") >= 0
        && deleteApiNow.indexOf("method: 'DELETE'") >= 0
        && deleteApiNow.indexOf('async function cancelMember') < 0
        && deleteApiNow.indexOf('async function restoreMember') < 0,
        'api hard-deletes members with no cancel / restore path');
    check(deleteApiNow.indexOf('async function ensureMember') >= 0
        && deleteApiNow.indexOf('/api/members/ensure') >= 0
        && deleteApiNow.indexOf('method: \'POST\'') >= 0,
        'deleted account re-registers automatically on next login');
    check(loginLogicNow.indexOf("const active = member && member.status === 'active'") >= 0
        && loginLogicNow.indexOf('该账号已被管理员移除，请重新登录注册') >= 0,
        'login shows re-register guidance for legacy removed accounts');
    check(memberEditLogicNow.indexOf("member.status === 'cancelled'") >= 0
        && memberEditLogicNow.indexOf("wx.switchTab({ url: '/pages/mine/mine' })") >= 0
        && mineLogicNow.indexOf("cancelled: { text: '账号已被移除'") >= 0,
        'legacy removed accounts stay blocked from profile editing');
    check(memberAdminNow.indexOf("title: '删除用户'") >= 0
        && memberAdminNow.indexOf("confirmText: '确认删除'") >= 0
        && memberAdminNow.indexOf('editable') < 0
        && memberAdminNow.indexOf('placeholderText') < 0
        && memberAdminNow.indexOf('请输入「删除」') < 0
        && memberAdminNow.indexOf("resolve(!!result.confirm)") >= 0
        && memberAdminNow.indexOf('api.deleteMember') >= 0
        && memberAdminNow.indexOf('下次使用同一微信登录') >= 0,
        'delete needs only one confirm tap with no typed input, and explains re-registration');
    check(membersLogicNow.indexOf('canDelete: !isSelf') >= 0
        && membersLogicNow.indexOf('async onDeleteMember(event)') >= 0
        && membersLogicNow.indexOf('memberAdmin.remove(id, name)') >= 0
        && membersLogicNow.indexOf("{ value: 'cancelled', label: '已注销' }") < 0,
        'member management exposes delete only, with self protection');
    check(membersViewNow.indexOf('bindtap="onDeleteMember">删除用户') >= 0
        && membersViewNow.indexOf('「删除用户」会永久删除') < 0
        && membersViewNow.indexOf('恢复账号') < 0 && membersViewNow.indexOf('注销留档') < 0,
        'member management keeps delete button but hides the long explanatory text');
    check(adminLogicNow.indexOf('canDelete: row.owner_id !== selfUid') >= 0
        && adminLogicNow.indexOf('async onDeleteMember(event)') >= 0
        && adminViewNow.indexOf('bindtap="onDeleteMember">删除用户') >= 0
        && adminViewNow.indexOf('恢复账号') < 0,
        'review center shares the same delete flow');
    const hardDeleteOffenders = sourceFiles.filter(file => {
        const text = fs.readFileSync(file, 'utf8');
        return /remove\(['"]members['"]/.test(text) || /\/api\/members\/\$\{id\}/.test(text);
    });
    eq(hardDeleteOffenders.length, 1, 'only api.js can hard-delete member profiles: ' + hardDeleteOffenders.join(','));

    // 用户信息查看页：角色标签后直接附实名姓名，历史已移除账号无名可显则只显示角色。
    const uiSourceNow = fs.readFileSync(path.join(root, 'utils/ui.js'), 'utf8');
    eq(ui.memberRoleName('member', '张三'), '注册会员 · 张三', 'member role with real name');
    eq(ui.memberRoleName('admin', '李四'), '俱乐部管理员 · 李四', 'admin role with real name');
    eq(ui.memberRoleName('coach', ' 王五 '), '认证教练 · 王五', 'coach role trims real name');
    eq(ui.memberRoleName('member', ''), '注册会员', 'member role without real name');
    eq(ui.memberRoleName('member', '   '), '注册会员', 'member role with blank real name');
    eq(ui.memberRoleName('member', null), '注册会员', 'member role with null real name');
    check(uiSourceNow.indexOf('function memberRoleName') >= 0
        && membersLogicNow.indexOf('ui.memberRoleName(row.role, row.real_name)') >= 0
        && membersLogicNow.indexOf(': ui.roleLabel(row.role)') >= 0
        && membersViewNow.indexOf('{{isAdmin ? item.roleNameText : item.roleText}}') >= 0
        && adminLogicNow.indexOf('ui.memberRoleName(row.role, row.real_name)') >= 0
        && adminViewNow.indexOf('{{isAdmin ? item.roleNameText : item.typeText}}') >= 0
        && adminLogicNow.indexOf('roleNameText: source.typeText') >= 0,
        'member info views show real name right after role label');

    // 实名姓名与完整实名资料只有管理员可见：页面门禁、按权限生成字段、条件渲染、展开区实名行四层。
    const tripDetailViewPrivacy = fs.readFileSync(path.join(root, 'pages/trip-detail/trip-detail.wxml'), 'utf8');
    const carpoolDetailViewPrivacy = fs.readFileSync(path.join(root, 'pages/carpool-detail/carpool-detail.wxml'), 'utf8');
    check(membersLogicNow.indexOf('if (!access.isAdmin)') >= 0
        && adminLogicNow.indexOf('if (!access.isAdmin)') >= 0
        && membersLogicNow.indexOf('isAdmin: access.isAdmin') >= 0
        && adminLogicNow.indexOf('isAdmin: access.isAdmin') >= 0
        && membersViewNow.indexOf('<block wx:if="{{isAdmin}}">') >= 0
        && adminViewNow.indexOf('<block wx:if="{{isAdmin}}">') >= 0
        && membersViewNow.indexOf('<text class="chip chip-muted" wx:if="{{isAdmin}}">手机号') >= 0,
        'member info pages gate real-name fields behind admin role');
    check(tripDetailViewPrivacy.indexOf('<block wx:if="{{isAdmin}}">') >= 0
        && tripDetailNow.indexOf('const orders = isAdmin ? decorated : []') >= 0
        && tripDetailNow.indexOf('const people = isAdmin ?') >= 0
        && tripDetailNow.indexOf("api.list('members'") >= 0
        && carpoolDetailViewPrivacy.indexOf('报名人员信息（仅管理员可见）') < 0
        && carpoolDetailNow.indexOf('canSeeRoster = isAdmin || isHost') >= 0
        && carpoolDetailNow.indexOf('carpool_signup_contacts') < 0,
        'activity roster stays admin only; carpool roster gated to host/admin, hidden from regular members');
    check(membersViewNow.indexOf('仅管理员可查看：角色标签后的实名姓名') < 0
        && membersViewNow.indexOf('「删除用户」会永久删除') < 0
        && adminViewNow.indexOf('角色标签后的实名姓名，以及展开资料中的姓名') < 0,
        'member info pages hide the long admin-only visibility explanation');

    // 雪狸品牌 LOGO：透明资源、可复现脚本与四个展示位置。
    const brandLogoPath = path.join(root, 'assets/cdn/brand-logo.png');
    const brandMarkPath = path.join(root, 'assets/cdn/brand-mark.png');
    check(fs.existsSync(brandLogoPath) && fs.existsSync(brandMarkPath), 'brand logo assets exist');
    check(fs.existsSync(path.join(root, 'tools/brand-source.png'))
        && fs.existsSync(path.join(root, 'tools/build_brand_assets.py')), 'brand assets are reproducible');
    const brandPng = fs.readFileSync(brandLogoPath);
    const brandMarkPng = fs.readFileSync(brandMarkPath);
    check(brandPng.slice(1, 4).toString() === 'PNG' && brandPng[25] === 6
        && brandMarkPng[25] === 6, 'brand assets are transparent RGBA PNGs');
    check(brandPng.readUInt32BE(16) >= 400 && brandPng.readUInt32BE(20) > brandPng.readUInt32BE(16)
        && brandMarkPng.readUInt32BE(16) === brandMarkPng.readUInt32BE(20),
        'full logo is portrait while the mark is square');
    const brandIndexView = fs.readFileSync(path.join(root, 'pages/index/index.wxml'), 'utf8');
    const brandLoginView = fs.readFileSync(path.join(root, 'pages/login/login.wxml'), 'utf8');
    const brandGateView = fs.readFileSync(path.join(root, 'components/access-gate/access-gate.wxml'), 'utf8');
    const brandMineView = fs.readFileSync(path.join(root, 'pages/mine/mine.wxml'), 'utf8');
    const brandAppStyle = fs.readFileSync(path.join(root, 'app.wxss'), 'utf8').replace(/\r\n/g, '\n');
    const brandGateStyle = fs.readFileSync(path.join(root, 'components/access-gate/access-gate.wxss'), 'utf8');
    check(brandLoginView.indexOf('https://www.xueliski.top/assets/brand-logo.png') >= 0
        && brandGateView.indexOf('https://www.xueliski.top/assets/brand-logo.png') >= 0
        && brandIndexView.indexOf('https://www.xueliski.top/assets/brand-mark.png') >= 0
        && brandMineView.indexOf('https://www.xueliski.top/assets/brand-mark.png') >= 0,
        'brand logo visible on login, access gate, home and profile');
    check(brandIndexView.indexOf('class="brand-bar"') >= 0
        && brandIndexView.indexOf('雪狸 · ARCTIC CIVET') >= 0
        && brandMineView.indexOf('class="brand-footer"') >= 0,
        'home brand bar and profile brand footer carry the brand name');
    // 我的页底部「联系我们」：点击弹出面板展示两位联系人微信，游客也可用。
    const mineSourceNow = fs.readFileSync(path.join(root, 'pages/mine/mine.js'), 'utf8');
    check(brandMineView.indexOf('class="contact-entry"') >= 0
        && brandMineView.indexOf('bindtap="onOpenContact"') >= 0
        && brandMineView.indexOf('wx:if="{{contactVisible}}"') >= 0
        && brandMineView.indexOf('bindtap="onCloseContact"') >= 0,
        'profile footer has a contact entry that opens a dismissible panel');
    check(mineSourceNow.indexOf('api.contacts()') >= 0
        && mineSourceNow.indexOf('contactList: []') >= 0
        && mineSourceNow.indexOf('preset:art:8') < 0,
        'contact panel reads live contacts from backend, no hardcoded avatar keys');
    check(brandMineView.indexOf('wx:for="{{contactList}}"') >= 0
        && brandMineView.indexOf('src="{{item.photoUrl}}"') >= 0
        && brandMineView.indexOf('微信号：{{item.wechat}}') >= 0
        && brandMineView.indexOf('frameClass') >= 0,
        'contact panel renders live avatars, frames and wechat from contact list');
    check(mineSourceNow.indexOf('avatarUtil.resolve(item.avatar, item.displayName || item.name)') >= 0
        && mineSourceNow.indexOf('avatarUtil.frameClass(item.activeFrame)') >= 0,
        'contact avatars and frames resolved through shared avatar util');
    check(mineSourceNow.indexOf('contactVisible: false') >= 0
        && mineSourceNow.indexOf('onOpenContact()') >= 0
        && mineSourceNow.indexOf('onCloseContact()') >= 0,
        'contact panel visibility is toggled by mine page methods');
    check(brandAppStyle.indexOf('.contact-entry') >= 0
        && brandAppStyle.indexOf('.contact-row') >= 0
        && brandAppStyle.indexOf('.contact-wechat') >= 0,
        'contact entry and list styled in app theme');
    check(brandAppStyle.indexOf('.brand-bar-mark') >= 0
        && brandAppStyle.indexOf('.login-logo {\n    width: 230rpx;') >= 0
        && brandGateStyle.indexOf('.gate-art {\n    display: block;\n    width: 200rpx;') >= 0,
        'brand logo sizes fit login, gate and home layouts');

    // 护眼淡蓝主题：低饱和主色、淡蓝底、柔和近白卡片；语义色保留。
    const themeAppJson = JSON.parse(fs.readFileSync(path.join(root, 'app.json'), 'utf8'));
    const themeStyle = fs.readFileSync(path.join(root, 'app.wxss'), 'utf8');
    const themeGateStyle = fs.readFileSync(path.join(root, 'components/access-gate/access-gate.wxss'), 'utf8');
    const themeAssetScript = fs.readFileSync(path.join(root, 'tools/generate_assets.py'), 'utf8');
    eq(themeAppJson.window.navigationBarBackgroundColor, '#E9F3FA', 'nav bar uses soft pale blue');
    eq(themeAppJson.window.backgroundColor, '#E9F3FA', 'page background uses soft pale blue');
    eq(themeAppJson.tabBar.selectedColor, '#3D78A8', 'selected tab uses muted blue');
    eq(themeAppJson.tabBar.color, '#8FA8BC', 'idle tab uses soft blue grey');
    eq(themeAppJson.tabBar.backgroundColor, '#F7FBFD', 'tab bar avoids pure white glare');
    check(themeStyle.indexOf('background: #E9F3FA;') >= 0
        && themeStyle.indexOf('background: #F7FBFD;') >= 0
        && themeStyle.indexOf('#3D78A8') >= 0
        && themeStyle.indexOf('#0B6CC0') < 0 && themeStyle.indexOf('#F3F8FD') < 0
        && themeStyle.indexOf('background: #FFFFFF') < 0
        && themeStyle.indexOf('rgba(60, 88, 110,') >= 0
        && themeStyle.indexOf('rgba(38, 49, 42') < 0
        && themeStyle.indexOf('#5C8A6B') < 0 && themeStyle.indexOf('#F7F5EF') < 0,
        'global style uses the eye-friendly pale blue palette');
    const accentRgb = [1, 3, 5].map(i => parseInt('#3D78A8'.slice(i, i + 2), 16));
    const accentSat = (Math.max(...accentRgb) - Math.min(...accentRgb)) / Math.max(...accentRgb);
    check(accentSat < 0.7, 'accent is desaturated for eye comfort');
    check(themeStyle.indexOf('.avatar-preset-1') < 0, 'legacy text avatar styles are removed');
    check(themeGateStyle.indexOf('#5C8A6B') < 0 && themeGateStyle.indexOf('#3D78A8') >= 0,
        'access gate shares the pale blue theme');
    check(themeAssetScript.indexOf('BRAND = (61, 120, 168, 255)') >= 0
        && themeAssetScript.indexOf('MUTED = (143, 168, 188, 255)') >= 0
        && themeAssetScript.indexOf('GREEN') < 0,
        'tab icons, page icons and hero art are drawn in muted blue');
    eq(ui.ROLE_COLORS.admin, '#B23A32', 'admin red role color stays semantic');
    eq(ui.ROLE_COLORS.coach, '#2F6FB0', 'coach blue role color stays semantic');

    // 卡片状态标签统一：珊瑚=进行中/可操作，淡蓝=中性，灰=结束/暂停，红=失败/驳回。
    eq(ui.statusTone('open'), 'coral', 'open activity is coral');
    eq(ui.statusTone('on_sale'), 'coral', 'on-sale gear is coral');
    eq(ui.statusTone('active'), 'coral', 'active coach is coral');
    eq(ui.statusTone('reserved'), 'blue', 'reserved is neutral blue');
    eq(ui.statusTone('full'), 'muted', 'full is muted');
    eq(ui.statusTone('closed'), 'muted', 'closed is muted');
    eq(ui.statusTone('rejected'), 'danger', 'rejected is danger red');
    eq(ui.statusTone('unknown'), 'blue', 'unknown status defaults to blue');
    check(themeStyle.indexOf('.status-tag {') >= 0
        && themeStyle.indexOf('.status-tag::before') >= 0
        && themeStyle.indexOf('.status-tag--coral') >= 0
        && themeStyle.indexOf('.status-tag--blue') >= 0
        && themeStyle.indexOf('.status-tag--muted') >= 0
        && themeStyle.indexOf('.status-tag--danger') >= 0
        && themeStyle.indexOf('.btn-coral') >= 0
        && themeStyle.indexOf('#C25E45') >= 0
        && themeStyle.indexOf('#C96A50') >= 0,
        'global style defines unified status tags with coral accent and core button');
    const cardListPages = [
        ['pages/index/index', 'isOpen'],
        ['pages/activity-list/activity-list', 'isOpen'],
        ['pages/coaches/coaches', 'statusText'],
        ['pages/gears/gears', 'statusText'],
    ];
    cardListPages.forEach(([base]) => {
        const js = fs.readFileSync(path.join(root, base + '.js'), 'utf8');
        const view = fs.readFileSync(path.join(root, base + '.wxml'), 'utf8');
        check(js.indexOf('ui.statusTone(row.status)') >= 0
            && view.indexOf('status-tag status-tag--{{item.statusTone}}') >= 0,
            base + ' renders unified status tag with semantic tone');
    });
    // 活动卡片人数进度条：与详情页 enrollment 同口径，满员转珊瑚，名额不限只显示文字。
    const partial = ui.enrollmentProgress(8, 12);
    eq(partial.percent, 67, 'enrollmentProgress rounds 8/12 to 67%');
    eq(partial.text, '8 / 12 人', 'enrollmentProgress text for limited capacity');
    eq(partial.tone, 'blue', 'enrollmentProgress blue before full');
    const full = ui.enrollmentProgress(12, 12);
    eq(full.percent, 100, 'enrollmentProgress caps at 100%');
    check(full.full === true && full.tone === 'coral', 'enrollmentProgress full turns coral');
    const over = ui.enrollmentProgress(15, 12);
    eq(over.percent, 100, 'enrollmentProgress over capacity still caps at 100%');
    const unlimited = ui.enrollmentProgress(8, 0);
    check(unlimited.unlimited === true && unlimited.percent === 0
        && unlimited.text.indexOf('名额不限') >= 0,
        'enrollmentProgress unlimited shows text only');
    check(themeStyle.indexOf('.enroll-track') >= 0
        && themeStyle.indexOf('.enroll-fill--blue') >= 0
        && themeStyle.indexOf('.enroll-fill--coral') >= 0
        && themeStyle.indexOf('.enroll-count') >= 0,
        'global style defines enrollment progress bar in blue with coral full state');
    const actListJsNow = fs.readFileSync(path.join(root, 'pages/activity-list/activity-list.js'), 'utf8');
    const actListViewNow2 = fs.readFileSync(path.join(root, 'pages/activity-list/activity-list.wxml'), 'utf8');
    check(actListJsNow.indexOf('enroll: ui.enrollmentProgress(row.enrolled, row.capacity)') >= 0
        && actListViewNow2.indexOf('class="enroll-progress"') >= 0
        && actListViewNow2.indexOf('style="width: {{item.enroll.percent}}%"') >= 0
        && actListViewNow2.indexOf('{{item.enroll.text}}') >= 0,
        'activity-list renders enrollment progress bar from backend enrolled count');
    // 「正在发生」区块已从同行招募首页移除，活动 tab 页也不再展示（活动页仅保留分类入口）。
    const homeJsUp = fs.readFileSync(path.join(root, 'pages/index/index.js'), 'utf8');
    const homeViewUp = fs.readFileSync(path.join(root, 'pages/index/index.wxml'), 'utf8');
    check(homeJsUp.indexOf('buildUpcoming') < 0
        && homeJsUp.indexOf("api.list('trip_activities'") < 0
        && homeViewUp.indexOf('正在发生') < 0,
        'buddy home no longer renders the upcoming activities section');
    const tripsUpJs = fs.readFileSync(path.join(root, 'pages/trips/trips.js'), 'utf8');
    const tripsUpView = fs.readFileSync(path.join(root, 'pages/trips/trips.wxml'), 'utf8');
    check(tripsUpJs.indexOf('buildUpcoming') < 0
        && tripsUpJs.indexOf('onOpenActivities()') < 0
        && tripsUpJs.indexOf('async loadPinned()') >= 0
        && tripsUpJs.indexOf('Number(row.pinned) === 1') >= 0
        && tripsUpView.indexOf('class="upcoming"') < 0
        && tripsUpView.indexOf('正在发生') < 0,
        'trips page no longer renders the upcoming activities section, only per-category activity overview');
    check(themeStyle.indexOf('.upcoming-card') >= 0
        && themeStyle.indexOf('.upcoming-cover') >= 0
        && themeStyle.indexOf('.section-head') >= 0,
        'global style still defines the reusable upcoming card styles');
    // 同行招募同步人数进度：列表卡片与详情页都复用全局进度条，分母用发布时的可拼人数。
    check(homeJsUp.indexOf('enroll: ui.enrollmentProgress(row.enrolled, row.seats)') >= 0
        && homeViewUp.indexOf('style="width: {{item.enroll.percent}}%"') >= 0
        && homeViewUp.indexOf('{{item.enroll.text}}') >= 0
        && homeViewUp.indexOf('可拼 {{item.seats}} 人') >= 0,
        'carpool list cards render enrollment progress from backend enrolled count');
    const carpoolProgressJs = fs.readFileSync(path.join(root, 'pages/carpool-detail/carpool-detail.js'), 'utf8');
    const carpoolProgressView = fs.readFileSync(path.join(root, 'pages/carpool-detail/carpool-detail.wxml'), 'utf8');
    check(carpoolProgressJs.indexOf('enroll: ui.enrollmentProgress(raw.enrolled, raw.seats)') >= 0
        && carpoolProgressView.indexOf('style="width: {{post.enroll.percent}}%"') >= 0
        && carpoolProgressView.indexOf('{{post.enroll.text}}') >= 0,
        'carpool detail renders enrollment progress while roster stays private');
    // 成就头像框：四款动态框 + 资料页选择入口 + 全站头像展示位。
    const achUtilSrc = fs.readFileSync(path.join(root, 'utils/avatar.js'), 'utf8');
    const editJsAch = fs.readFileSync(path.join(root, 'pages/member-edit/member-edit.js'), 'utf8');
    const editViewAch = fs.readFileSync(path.join(root, 'pages/member-edit/member-edit.wxml'), 'utf8');
    check(achUtilSrc.indexOf("first_snow: 'frame-frost'") >= 0
        && achUtilSrc.indexOf("gold_coach: 'frame-gold'") >= 0
        && achUtilSrc.indexOf("night_driver: 'frame-night'") >= 0
        && achUtilSrc.indexOf("slope_veteran: 'frame-veteran'") >= 0
        && achUtilSrc.indexOf("club_admin: 'frame-admin'") >= 0,
        'achievement frame map lives in avatar util, including admin-only frame');
    // 回归保护：所有页面都从 avatar.js 取 frameClass，不得再 require 独立 achievement 模块
    // （新增 js 文件在开发者工具增量编译中可能不被纳入模块表，导致 module is not defined）。
    const achPages = ['pages/mine/mine.js', 'pages/coaches/coaches.js', 'pages/members/members.js',
        'pages/carpool-detail/carpool-detail.js', 'pages/trip-detail/trip-detail.js',
        'pages/coach-detail/coach-detail.js', 'pages/coach-edit/coach-edit.js'];
    achPages.forEach(page => {
        const src = fs.readFileSync(path.join(root, page), 'utf8');
        check(src.indexOf("require('../../utils/achievement')") < 0
            && src.indexOf('avatarUtil.frameClass(') >= 0,
            page + ' uses avatar.frameClass, not the removed achievement module');
    });
    check(editJsAch.indexOf('api.achievements()') >= 0
        && editJsAch.indexOf('api.setAchievementFrame(key)') >= 0
        && editJsAch.indexOf('onPickFrame(event)') >= 0
        && editViewAch.indexOf('成就头像框') >= 0
        && editViewAch.indexOf('bindtap="onPickFrame"') >= 0
        && editViewAch.indexOf('{{unlockedCount}}/{{achievementList.length}}') >= 0,
        'member profile exposes achievement frame picker');
    check(themeStyle.indexOf('@keyframes frame-spin') >= 0
        && themeStyle.indexOf('@keyframes frame-breathe') >= 0
        && themeStyle.indexOf('.frame-gold::before') >= 0
        && themeStyle.indexOf('.frame-night::before') >= 0
        && themeStyle.indexOf('.frame-veteran::before') >= 0,
        'global style defines four animated achievement frames');
    // 头像框增强：加粗光环 + 高光扫过 + 每款独立呼吸光晕色，视觉更醒目。
    check(themeStyle.indexOf('inset: -6rpx') >= 0
        && themeStyle.indexOf('inset: 5rpx') >= 0
        && themeStyle.indexOf('conic-gradient(#2E6DA4, #C8E6FA, #F4FAFF') >= 0
        && /\.avatar-frame::before\s*\{[^}]*box-shadow: 0 0 20rpx/.test(themeStyle),
        'achievement frame ring is widened with highlight sweep and glow');
    // 四款成就框：各成就独立主题徽章图片（薄荷青绿松枝 / 香槟金月桂 / 星紫星轨 / 古铜橙雪板），
    // 中心镂空、底部立体中文名；::before 铺图并置头像之上，高光扫过，无旋转/呼吸。
    const ACH_FRAMES = [
        ['.frame-frost::before', 'frame-frost.png'],
        ['.frame-gold::before', 'frame-gold.png'],
        ['.frame-night::before', 'frame-night.png'],
        ['.frame-veteran::before', 'frame-veteran.png'],
    ];
    const achFramesOk = ACH_FRAMES.every(([sel, file]) => {
        const blocks = themeStyle.match(new RegExp(sel.replace('.', '\\.') + '\\s*\\{[\\s\\S]*?\\}', 'g')) || [];
        return blocks.some(b => b.indexOf('https://www.xueliski.top/assets/' + file + '?v=1') >= 0
            && b.indexOf('inset: -20rpx') >= 0
            && b.indexOf('z-index: 3') >= 0
            && b.indexOf('animation: frame-sweep') >= 0);
    });
    check(achFramesOk
        && /\.frame-frost,\s*\.frame-gold,\s*\.frame-night,\s*\.frame-veteran\s*\{[^}]*animation:\s*none/.test(themeStyle)
        && /\.frame-frost::after,\s*\.frame-gold::after,\s*\.frame-night::after,\s*\.frame-veteran::after\s*\{[^}]*background:\s*transparent/.test(themeStyle),
        'four achievement frames use themed emblem images above avatars with sweeping highlight, no rotate/breathe');
    // 四款框图 PNG 必须抠成透明、体积受控，本地 cdn 备份存在。
    ACH_FRAMES.forEach(([, file]) => {
        const img = path.join(root, 'assets/cdn', file);
        check(fs.existsSync(img) && fs.statSync(img).size < 200 * 1024,
            file + ' exists in cdn backup and stays under 200KB');
        const png = fs.readFileSync(img);
        check(png.readUInt32BE(0) === 0x89504e47 && png[25] === 6,
            file + ' PNG has an alpha channel so the frame center is transparent');
    });
    // 管理员专属框：冰晶羽翼框 CDN 图片（底部「雪狸Ski」立体字、银白羽翼与浪花），
    // 用 ::before 铺满头像框，高光带从左到右扫过（无旋转/呼吸）；::after 内垫圈置透明。
    const ICE_CDN = 'https://www.xueliski.top/assets/frame-admin-ice.png';
    check(themeStyle.indexOf('.frame-admin::before') >= 0
        && themeStyle.indexOf(ICE_CDN) >= 0
        && /\.frame-admin::before\s*\{[^}]*background-image:[\s\S]{0,300}url\('https:\/\/www\.xueliski\.top\/assets\/frame-admin-ice\.png(\?v=\d+)?'\)/.test(themeStyle)
        && /\.frame-admin::before\s*\{[^}]*inset:\s*-20rpx/.test(themeStyle)
        && /\.frame-admin::after\s*\{[^}]*background:\s*transparent/.test(themeStyle)
        && themeStyle.indexOf('@keyframes frame-sweep') >= 0
        && themeStyle.indexOf('animation: frame-sweep') >= 0
        && /\.frame-admin\s*\{[^}]*animation:\s*none/.test(themeStyle)
        && /\.frame-admin::before\s*\{[^}]*linear-gradient\(115deg/.test(themeStyle)
        && /\.frame-admin::before\s*\{[^}]*z-index:\s*3/.test(themeStyle),
        'admin-only frame uses an icy winged emblem image with a sweeping highlight, no rotate/breathe');
    // 冰晶框图必须抠成透明、体积受控（主包内资源总量限制），本地 cdn 备份存在。
    const iceImg = path.join(root, 'assets/cdn/frame-admin-ice.png');
    check(fs.existsSync(iceImg) && fs.statSync(iceImg).size < 200 * 1024,
        'ice emblem image exists in cdn backup and stays under 200KB');
    const icePng = fs.readFileSync(iceImg);
    check(icePng.readUInt32BE(0) === 0x89504e47 && icePng[25] === 6,
        'ice emblem PNG has an alpha channel so the black background is cut out');
    // 头像墙版覆盖 glow 蓝环，改用同一张冰晶框图；卡片内 inset 收小避免溢出。
    check(/\.avatar-frame-glow\.frame-admin::before\s*\{[^}]*frame-admin-ice\.png/.test(themeStyle)
        && /\.avatar-frame-glow\.frame-admin::before\s*\{[^}]*inset:\s*-20rpx/.test(themeStyle)
        && /\.avatar-frame-glow\.frame-admin::before\s*\{[^}]*z-index:\s*3/.test(themeStyle)
        && /\.avatar-frame-glow\.frame-admin::after\s*\{[^}]*background:\s*transparent/.test(themeStyle),
        'roster admin frame overrides glow blue ring with the same ice image above the avatar');
    check(/\.frame-option\s+\.frame-admin::before\s*\{[^}]*inset:\s*-12rpx/.test(themeStyle),
        'compact achievement cards shrink ice emblem inset to avoid overflow');
    // 成就卡片内四款框：头像仅 56rpx，主题框图 inset 收小到 -12rpx 避免溢出相邻卡片，
    // 卡片内取消高光扫过避免小尺寸闪烁；不再用径向遮罩（会裁切图片）。仅卡片作用域。
    const cardRingInset = /\.frame-option \.frame-frost::before,\s*\.frame-option \.frame-gold::before,\s*\.frame-option \.frame-night::before,\s*\.frame-option \.frame-veteran::before\s*\{[^}]*inset:\s*-12rpx/.test(themeStyle);
    const cardNoSweep = /\.frame-option \.frame-frost::before,\s*\.frame-option \.frame-gold::before,\s*\.frame-option \.frame-night::before,\s*\.frame-option \.frame-veteran::before\s*\{[^}]*animation:\s*none/.test(themeStyle);
    check(cardRingInset && cardNoSweep,
        'achievement card frames shrink emblem inset to -12rpx and disable highlight sweep, scoped to cards only');
    // 成就头像框卡片：五款在一行紧凑排列，头像缩小、描述收起、状态单行省略。
    const frameGridMatch = /\.frame-grid\s*\{[^}]*flex-wrap:\s*nowrap/.test(themeStyle);
    const frameOptionMatch = /\.frame-option\s*\{[^}]*flex:\s*1/.test(themeStyle);
    const frameAvatarMatch = /\.frame-option\s+\.avatar\s*\{[^}]*width:\s*56rpx/.test(themeStyle);
    const frameDescMatch = /\.frame-desc\s*\{[^}]*display:\s*none/.test(themeStyle);
    const frameEllipsisMatch = /\.frame-state\s*\{[^}]*text-overflow:\s*ellipsis/.test(themeStyle);
    check(frameGridMatch && frameOptionMatch && frameAvatarMatch && frameDescMatch && frameEllipsisMatch,
        'achievement frame cards render in one compact row with small avatars and hidden descriptions');
    // "不使用头像框"：frameClass 在无框时返回 frame-none，全局样式关闭基类光环伪元素，
    // 资料页网格内常驻一张可点选卡片（data-key=""），点击即清空，不再依赖旧的条件按钮。
    const avatarUtil = require('../utils/avatar');
    check(avatarUtil.frameClass('') === 'frame-none'
        && avatarUtil.frameClass(undefined) === 'frame-none'
        && avatarUtil.frameClass('unknown_frame') === 'frame-none'
        && avatarUtil.frameClass('first_snow') === 'frame-frost'
        && avatarUtil.frameClass('club_admin') === 'frame-admin',
        'frameClass returns frame-none when no frame is used, known keys still map to frame classes');
    check(/\.avatar-frame\.frame-none\s*\{[^}]*animation:\s*none/.test(themeStyle)
        && /\.avatar-frame\.frame-none::before,\s*\.avatar-frame\.frame-none::after\s*\{[^}]*display:\s*none/.test(themeStyle),
        'frame-none suppresses the default glow ring and breathing on every avatar');
    check(editViewAch.indexOf('class="frame-option frame-option-none') >= 0
        && editViewAch.indexOf('data-key="" bindtap="onPickFrame"') >= 0
        && editViewAch.indexOf('>不使用</text>') >= 0
        && editViewAch.indexOf("activeFrame === '' ? '使用中' : '点击使用'") >= 0
        && editViewAch.indexOf('>不使用头像框</button>') < 0,
        'profile frame grid has a permanent no-frame option card that clears via empty key');
    check(editJsAch.indexOf('frameClass: avatarUtil.frameClass(activeFrame)') >= 0
        && editJsAch.indexOf('frameClass: avatarUtil.frameClass(key)') >= 0
        && achUtilSrc.indexOf("FRAME_CLASSES[key] || 'frame-none'") >= 0,
        'no-frame state flows through avatarUtil so every page renders a truly bare avatar');
    ['pages/mine/mine.wxml', 'pages/coaches/coaches.wxml', 'pages/members/members.wxml',
        'pages/coach-detail/coach-detail.wxml', 'pages/coach-edit/coach-edit.wxml'].forEach(page => {
        const view = fs.readFileSync(path.join(root, page), 'utf8');
        check(view.indexOf('class="avatar-frame {{') >= 0, page + ' renders achievement frame on avatars');
    });
    // 报名头像墙：保留发光圆环，但用柔光无框修饰（去掉实色内垫圈、模糊外扩），光不被框住。
    ['pages/carpool-detail/carpool-detail.wxml', 'pages/trip-detail/trip-detail.wxml'].forEach(page => {
        const view = fs.readFileSync(path.join(root, page), 'utf8');
        check(view.indexOf('class="avatar-frame avatar-frame-glow {{item.frameClass}}') >= 0,
            page + ' roster avatars keep the glow frame with soft no-border modifier');
    });
    const glowStyleMatch = /\.avatar-frame-glow::after\s*\{[^}]*background:\s*transparent/.test(themeStyle)
        && /\.avatar-frame-glow::before\s*\{[^}]*inset:\s*-3rpx/.test(themeStyle)
        && /\.avatar-frame-glow::before\s*\{[^}]*box-shadow:\s*0 0 10rpx/.test(themeStyle)
        && /\.avatar-frame-glow::before\s*\{[^}]*mask-image:\s*radial-gradient/.test(themeStyle)
        && themeStyle.indexOf('.avatar-frame-glow.frame-gold::before') >= 0
        && themeStyle.indexOf('.avatar-frame-glow.frame-night::before') >= 0
        && themeStyle.indexOf('.avatar-frame-glow.frame-veteran::before') >= 0
        && themeStyle.indexOf('.avatar-frame-glow.frame-admin::before') >= 0;
    check(glowStyleMatch,
        'roster glow frame narrows the ring with a feathered outer edge via radial mask, no near-white gap');
    // 管理员冰晶框必须显式取消基础 glow 的径向羽化遮罩，否则羽翼/文字被裁掉。
    check(/\.avatar-frame-glow\.frame-admin::before\s*\{[^}]*mask-image:\s*none/.test(themeStyle),
        'roster admin frame opts out of the glow radial mask so the ice emblem stays intact');
    // 头像墙容器不得裁剪光环：overflow-x:auto 会连带把 overflow-y 算成 auto，四边都裁，
    // 导致首行头像的左侧 / 上侧光晕被切平。两页均改为换行布局并留出光晕扩散空间。
    const carpoolWallCss = fs.readFileSync(path.join(root, 'pages/carpool-detail/carpool-detail.wxss'), 'utf8');
    const tripWallCss = fs.readFileSync(path.join(root, 'pages/trip-detail/trip-detail.wxss'), 'utf8');
    const carpoolWallBlock = carpoolWallCss.match(/\.roster-wall\s*\{[^}]*\}/);
    const tripWallBlock = tripWallCss.match(/\.roster-wall\s*\{[^}]*\}/);
    check(carpoolWallBlock && tripWallBlock
        && carpoolWallBlock[0].indexOf('overflow') < 0
        && tripWallBlock[0].indexOf('overflow') < 0
        && carpoolWallBlock[0].indexOf('flex-wrap: wrap') >= 0
        && tripWallBlock[0].indexOf('flex-wrap: wrap') >= 0
        && carpoolWallBlock[0].indexOf('padding') >= 0,
        'roster wall containers never clip the glow: no overflow, wrap layout, pad for glow spread');

    const walk = (dir, out) => {
        fs.readdirSync(dir, { withFileTypes: true }).forEach(entry => {
            const full = path.join(dir, entry.name);
            if (entry.isDirectory()) {
                if (!['node_modules', '.workbuddy', 'assets', 'tools'].includes(entry.name)) walk(full, out);
            } else if (/\.(wxss|wxml|js|json)$/.test(entry.name)) out.push(full);
        });
        return out;
    };
    const greenOffenders = walk(root, []).filter(file => (fs.readFileSync(file, 'utf8').match(/#[0-9A-Fa-f]{6}\b/g) || [])
        .some(hex => {
            const r = parseInt(hex.slice(1, 3), 16);
            const g = parseInt(hex.slice(3, 5), 16);
            const b = parseInt(hex.slice(5, 7), 16);
            return g > r + 12 && g > b + 12;
        }));
    eq(greenOffenders.length, 0, 'no green palette remains in runtime source: ' + greenOffenders.join(','));

    // 教练头像：点击可上传照片或选内置卡通图；所有头像网格只显示图片，不显示名称。
    const pickerDir = path.join(root, 'components/avatar-picker');
    ['avatar-picker.js', 'avatar-picker.json', 'avatar-picker.wxml', 'avatar-picker.wxss'].forEach(name => {
        check(fs.existsSync(path.join(pickerDir, name)), `avatar picker provides ${name}`);
    });
    const pickerJs = fs.readFileSync(path.join(pickerDir, 'avatar-picker.js'), 'utf8');
    const pickerWxml = fs.readFileSync(path.join(pickerDir, 'avatar-picker.wxml'), 'utf8');
    const pickerJson = JSON.parse(fs.readFileSync(path.join(pickerDir, 'avatar-picker.json'), 'utf8'));
    eq(pickerJson.component, true, 'avatar picker is registered as a component');
    check(pickerJs.indexOf('ui.AVATAR_ILLUSTRATIONS') >= 0
        && pickerJs.indexOf('api.uploadAvatar(photo)') >= 0
        && pickerJs.indexOf("triggerEvent('change'") >= 0
        && pickerJs.indexOf('wx.chooseMedia') >= 0 && pickerJs.indexOf('wx.chooseImage') >= 0,
        'avatar picker offers cartoon presets and photo upload with a legacy fallback');
    check(pickerWxml.indexOf('wx:for="{{presets}}"') >= 0
        && pickerWxml.indexOf('src="{{item.image}}"') >= 0
        && pickerWxml.indexOf('{{item.label}}') < 0
        && pickerWxml.indexOf('avatar-option-label') < 0
        && pickerWxml.indexOf('bindtap="onUpload"') >= 0
        && pickerWxml.indexOf('bindtap="onReset"') >= 0,
        'avatar picker shows images only, with upload and reset actions');

    const coachDetailJs = fs.readFileSync(path.join(root, 'pages/coach-detail/coach-detail.js'), 'utf8');
    const coachDetailWxml = fs.readFileSync(path.join(root, 'pages/coach-detail/coach-detail.wxml'), 'utf8');
    const coachDetailJson = JSON.parse(fs.readFileSync(path.join(root, 'pages/coach-detail/coach-detail.json'), 'utf8'));
    const coachEditJs = fs.readFileSync(path.join(root, 'pages/coach-edit/coach-edit.js'), 'utf8');
    const coachEditWxml = fs.readFileSync(path.join(root, 'pages/coach-edit/coach-edit.wxml'), 'utf8');
    const coachEditJson = JSON.parse(fs.readFileSync(path.join(root, 'pages/coach-edit/coach-edit.json'), 'utf8'));
    const coachListJs = fs.readFileSync(path.join(root, 'pages/coaches/coaches.js'), 'utf8');
    const coachListView = fs.readFileSync(path.join(root, 'pages/coaches/coaches.wxml'), 'utf8');
    eq(coachDetailJson.usingComponents['avatar-picker'], undefined, 'coach detail no longer registers avatar picker');
    eq(coachEditJson.usingComponents['avatar-picker'], undefined, 'coach editor no longer registers avatar picker');
    check(coachDetailWxml.indexOf('bindtap="onOpenPicker"') < 0
        && coachDetailWxml.indexOf('<avatar-picker') < 0
        && coachDetailWxml.indexOf('coach.avatarUrl') >= 0
        && coachDetailWxml.indexOf('来自会员资料') >= 0,
        'coach homepage shows member-synced avatar with no edit entry');
    check(coachDetailJs.indexOf('avatarUtil.resolve(raw.avatar, raw.name)') >= 0
        && coachDetailJs.indexOf('onAvatarChange') < 0
        && coachDetailJs.indexOf("api.update('coaches', this.data.id, { avatar: value || null })") < 0,
        'coach detail has no avatar write-back, only displays member avatar');
    check(coachEditWxml.indexOf('bindtap="onOpenPicker"') < 0
        && coachEditWxml.indexOf('<avatar-picker') < 0
        && coachEditWxml.indexOf('同步自会员资料') >= 0
        && coachEditJs.indexOf('onAvatarChange') < 0
        && coachEditJs.indexOf("api.update('coaches', this.data.id, { avatar: value || null })") < 0,
        'coach editor does not change avatar locally, points to member profile');

    // 可约时段：日历式日期、1-10 人/不限选择式人数、时段免审核。
    const calGrid = ui.calendarMonth(2026, 12, '2026-12-19');
    check(calGrid.label === '2026 年 12 月'
        && calGrid.cells.filter(c => !c.muted).length === 31
        && calGrid.cells.some(c => c.key === '2026-12-19' && c.selected)
        && calGrid.cells.length % 7 === 0,
        'calendarMonth builds a full-week grid and marks the selected date');
    check(calGrid.cells[0].muted && calGrid.cells[0].key === '',
        'calendarMonth pads leading blanks before the 1st');
    // 组件运行时：build / 翻月 / 选日 / 回到今天。
    const calSrc = fs.readFileSync(path.join(root, 'components/calendar-picker/calendar-picker.js'), 'utf8');
    let calDef = null;
    const calDir = path.join(root, 'components/calendar-picker');
    const calRequire = id => require(id.indexOf('.') === 0 ? path.resolve(calDir, id) : id);
    vm.runInNewContext(calSrc, {
        require: calRequire, module: { exports: {} }, exports: {},
        Component: def => { calDef = def; },
    });
    const calCtx = {
        data: {}, properties: { show: true, value: '2026-12-19' },
        setData(patch) { Object.assign(this.data, patch); },
        triggerEvent(name, detail) { (this.events || (this.events = [])).push({ name, detail }); },
    };
    const calMethods = Object.assign({}, calDef.data);
    calDef.methods.build.call(Object.assign(calCtx, calMethods), '2026-12-19');
    check(calCtx.data.label === '2026 年 12 月' && calCtx.data.cells.length % 7 === 0,
        'calendar component build shows the selected month');
    calDef.methods.onShift.call(calCtx, { currentTarget: { dataset: { delta: 1 } } });
    check(calCtx.data.label === '2027 年 1 月', 'calendar component shifts to next month');
    calCtx.events = [];
    calDef.methods.onPick.call(calCtx, { currentTarget: { dataset: { key: '2027-01-08' } } });
    check(calCtx.events.length === 1 && calCtx.events[0].name === 'change'
        && calCtx.events[0].detail.value === '2027-01-08', 'calendar component emits change on pick');
    calDef.methods.onPick.call(calCtx, { currentTarget: { dataset: { key: '' } } });
    check(calCtx.events.length === 1, 'calendar component ignores blank cells');
    const countTag = (text, re) => (text.match(re) || []).length;
    check(countTag(coachEditWxml, /<block\b/g) === countTag(coachEditWxml, /<\/block>/g)
        && countTag(coachEditWxml, /<view\b/g) === countTag(coachEditWxml, /<\/view>/g),
        'coach editor wxml tags are balanced');
    check(coachEditJson.usingComponents['calendar-picker'] === '../../components/calendar-picker/calendar-picker'
        && coachEditWxml.indexOf('<calendar-picker') >= 0
        && coachEditWxml.indexOf('bind:change="onCalendarChange"') >= 0
        && coachEditWxml.indexOf('mode="date"') < 0,
        'coach editor date uses calendar picker, not native wheel');
    check(coachEditWxml.indexOf('开始日期') >= 0
        && coachEditWxml.indexOf('结束日期') >= 0
        && coachEditWxml.indexOf('bindtap="onOpenStartCalendar"') >= 0
        && coachEditWxml.indexOf('bindtap="onOpenEndCalendar"') >= 0
        && coachEditWxml.indexOf("calendarTarget === 'end' ? slotEndDate : slotDate") >= 0,
        'coach editor has start/end date, both open the calendar');
    const range3 = ui.dateRange('2026-12-15', '2026-12-17');
    assert.deepStrictEqual(range3, ['2026-12-15', '2026-12-16', '2026-12-17']); passed += 1;
    eq(ui.dateRange('2026-12-15', '2026-12-15').length, 1, 'dateRange single day');
    eq(ui.dateRange('2026-12-17', '2026-12-15'), null, 'dateRange reversed is invalid');
    eq(ui.dateRange('2026-12-15', '2027-01-30', 31), null, 'dateRange over 31 days rejected');
    check(coachEditJs.indexOf('ui.dateRange(data.slotDate, data.slotEndDate, 31)') >= 0
        && coachEditJs.indexOf('for (const date of dates)') >= 0
        && coachEditJs.indexOf('api.create(\'coach_slots\'') >= 0,
        'coach editor expands start/end range into daily slots');
    check(coachEditJs.indexOf('CAPACITY_OPTIONS') >= 0
        && coachEditJs.indexOf("{ value: 0, label: '不限' },") >= 0
        && /const CAPACITY_OPTIONS = \[\s*\{ value: 0, label: '不限' \},/.test(coachEditJs)
        && coachEditJs.indexOf('capacityIndex: 0,') >= 0
        && coachEditWxml.indexOf('range="{{capacityLabels}}"') >= 0
        && coachEditWxml.indexOf('type="number" value="{{slotCapacity}}"') < 0,
        'coach editor capacity is a selector with unlimited first and default, not free text');
    check(coachEditJs.indexOf("ui.success(dates.length > 1 ? `已添加 ${dates.length} 天时段` : '时段已添加')") >= 0
        && coachEditJs.indexOf('时段已提交审核') < 0
        && coachEditWxml.indexOf('可约时段保存后立即生效，无需审核') >= 0,
        'coach editor no longer tells coaches that slots need review');
    check(coachDetailJs.indexOf('.filter(row => row.status === \'open\')') >= 0
        && coachDetailJs.indexOf("row.review_status === 'approved'") < 0
        && coachDetailWxml.indexOf('{{item.capacityText}}') >= 0,
        'coach detail shows open slots regardless of review and renders unlimited label');
    check(adminSource.indexOf("table: 'coach_slots'") < 0
        && adminSource.indexOf('可约时段无需审核，不进入审核中心列表') >= 0,
        'admin review center no longer lists coach slots');

    // 联系方式：类型选择（手机号/微信号），输入内容不允许汉字，带前缀存储以便详情页区分类型。
    eq(ui.stripChinese('微信号abc123'), 'abc123', 'stripChinese removes Chinese characters');
    eq(ui.stripChinese('13800138000'), '13800138000', 'stripChinese keeps digits');
    assert.deepStrictEqual(ui.parseContact('手机号:13800138000'), { type: 'phone', value: '13800138000' });
    assert.deepStrictEqual(ui.parseContact('微信号:wx_123'), { type: 'wechat', value: 'wx_123' });
    assert.deepStrictEqual(ui.parseContact('13800138000'), { type: 'phone', value: '13800138000' });
    assert.deepStrictEqual(ui.parseContact(''), { type: 'wechat', value: '' });
    eq(ui.formatContact('phone', '13800138000'), '手机号:13800138000', 'formatContact phone');
    eq(ui.formatContact('wechat', 'wx_123'), '微信号:wx_123', 'formatContact wechat');
    eq(ui.formatContact('wechat', '微信abc'), '微信号:abc', 'formatContact strips Chinese');
    eq(ui.formatContact('phone', '   '), '', 'formatContact empty value');
    const contactGearJs = fs.readFileSync(path.join(root, 'pages/gear-edit/gear-edit.js'), 'utf8');
    const contactGearView = fs.readFileSync(path.join(root, 'pages/gear-edit/gear-edit.wxml'), 'utf8');
    const contactCarpoolJs = fs.readFileSync(path.join(root, 'pages/carpool-edit/carpool-edit.js'), 'utf8');
    const contactCarpoolView = fs.readFileSync(path.join(root, 'pages/carpool-edit/carpool-edit.wxml'), 'utf8');
    const contactStyle = fs.readFileSync(path.join(root, 'app.wxss'), 'utf8');
    [['coach', coachEditJs, coachEditWxml], ['gear', contactGearJs, contactGearView],
     ['carpool', contactCarpoolJs, contactCarpoolView]].forEach(([key, js, view]) => {
        check(js.indexOf('contactTypeLabels: ui.CONTACT_TYPES.map') >= 0
            && js.indexOf('onContactTypeChange(event)') >= 0
            && js.indexOf('ui.stripChinese(event.detail.value)') >= 0
            && js.indexOf('ui.parseContact(') >= 0
            && js.indexOf('ui.formatContact(') >= 0
            && view.indexOf('bindchange="onContactTypeChange"') >= 0
            && view.indexOf('class="contact-row"') >= 0
            && view.indexOf('placeholder="{{contactTypeText}}') >= 0
            && view.indexOf('微信号 / 手机号') < 0,
            key + ' editor contact is a type selector with Chinese filtered out of input');
    });
    check(contactStyle.indexOf('.contact-row') >= 0 && contactStyle.indexOf('.contact-type') >= 0,
        'contact-row/type styles defined globally for the three editors');
    check(coachListJs.indexOf('avatarUtil.resolve(row.avatar, row.name)') >= 0
        && coachListView.indexOf('item.avatarUrl') >= 0,
        'coach list renders the member-synced avatar image');
    const avatarNameEditJs = fs.readFileSync(path.join(root, 'pages/member-edit/member-edit.js'), 'utf8');
    const avatarNameMembersJs = fs.readFileSync(path.join(root, 'pages/members/members.js'), 'utf8');
    const avatarNameStyle = fs.readFileSync(path.join(root, 'app.wxss'), 'utf8');
    check(memberEditViewNow.indexOf('avatar-option-label') < 0
        && avatarNameEditJs.indexOf('preset.label') < 0
        && avatarNameMembersJs.indexOf('preset.label') < 0
        && avatarNameStyle.indexOf('.avatar-option-label') < 0,
        'avatar names are removed from every grid, hint and style');

    // 「我的」不再单列「自定义头像」或「基本信息 / 会员资料」菜单，头像即基本信息页唯一入口。
    const avatarEntryMineView = fs.readFileSync(path.join(root, 'pages/mine/mine.wxml'), 'utf8');
    const avatarEntryMineJs = fs.readFileSync(path.join(root, 'pages/mine/mine.js'), 'utf8');
    const avatarEntryEditView = fs.readFileSync(path.join(root, 'pages/member-edit/member-edit.wxml'), 'utf8');
    const avatarEntryEditJs = fs.readFileSync(path.join(root, 'pages/member-edit/member-edit.js'), 'utf8');
    check(avatarEntryMineView.indexOf('自定义头像') < 0
        && avatarEntryMineView.indexOf('onAvatar') < 0
        && avatarEntryMineView.indexOf('bindtap="onEditMember"') >= 0
        && avatarEntryMineView.indexOf('基本信息 / 会员资料') < 0
        && avatarEntryMineView.indexOf('<view class="menu-item" bindtap="onEditMember"') < 0
        && avatarEntryMineView.indexOf('class="avatar avatar-lg') >= 0
        && avatarEntryMineJs.indexOf('onAvatar') < 0
        && avatarEntryMineJs.indexOf('section=avatar') < 0
        && avatarEntryMineJs.indexOf('onEditMember') >= 0
        && avatarEntryEditView.indexOf('自定义头像') < 0
        && avatarEntryEditView.indexOf('avatarSection') < 0
        && avatarEntryEditView.indexOf('上传照片作为头像') >= 0
        && avatarEntryEditJs.indexOf('avatarSection') < 0,
        'mine has no standalone avatar or profile menu entry; avatar is the only way in');
    check(avatarEntryMineView.indexOf('参团人员台账') < 0
        && avatarEntryMineView.indexOf('拼车 / 同行招募报名人员') < 0
        && avatarEntryMineJs.indexOf('onTripMembers') < 0
        && avatarEntryMineJs.indexOf('onCarpoolMembers') < 0,
        'mine no longer links to global roster ledgers');

    // 四大模块顶部照片背景：压缩资源、逐页接线、渐变遮罩与可复现脚本。
    const moduleBackgrounds = [
        ['buddy', 'pages/index/index.wxml', '同行招募'],
        ['trip', 'pages/trips/trips.wxml', '活动'],
        ['coach', 'pages/coaches/coaches.wxml', '教练平台'],
        ['gear', 'pages/gears/gears.wxml', '二手交易'],
    ];
    moduleBackgrounds.forEach(item => {
        const key = item[0];
        const asset = path.join(root, 'assets/cdn/module-' + key + '.jpg');
        check(fs.existsSync(asset) && fs.statSync(asset).size > 30000,
            key + ' module background CDN backup exists');
        const bytes = fs.readFileSync(asset);
        check(bytes[0] === 0xFF && bytes[1] === 0xD8, key + ' background is a real JPEG');
        const view = fs.readFileSync(path.join(root, item[1]), 'utf8');
        check(view.indexOf('class="hero hero-photo"') >= 0
            && view.indexOf('https://www.xueliski.top/assets/module-' + key + '.jpg') >= 0
            && view.indexOf('class="hero-photo-mask"') >= 0
            && view.indexOf('hero-mountain.png') < 0
            && view.indexOf(item[2]) >= 0,
            key + ' module hero renders its own photo behind a gradient mask');
    });
    const bgStyle = fs.readFileSync(path.join(root, 'app.wxss'), 'utf8').replace(/\r\n/g, '\n');
    check(bgStyle.indexOf('.hero-photo-bg') >= 0
        && bgStyle.indexOf('.hero-photo-mask') >= 0
        && bgStyle.indexOf('linear-gradient(90deg, rgba(233, 243, 250') >= 0
        && bgStyle.indexOf('.hero-art') < 0,
        'photo hero keeps title readable and replaces the old illustration');
    check(fs.existsSync(path.join(root, 'tools/build_module_backgrounds.py'))
        && moduleBackgrounds.every(item =>
            fs.existsSync(path.join(root, 'tools/backgrounds/' + item[0] + '-source.jpg'))),
        'module backgrounds are reproducible from bundled source photos');

    // 原生 tabBar：未启用自定义 tabBar，custom-tab-bar 目录与 utils/tabbar.js 均已移除
    const tabAppJson = JSON.parse(fs.readFileSync(path.join(root, 'app.json'), 'utf8'));
    eq(tabAppJson.tabBar.custom, undefined, 'app.json uses the native tab bar (custom not enabled)');
    check(!fs.existsSync(path.join(root, 'custom-tab-bar'))
        && !fs.existsSync(path.join(root, 'utils/tabbar.js')),
        'custom tab bar component and sync helper are removed');
    ['index/index', 'trips/trips', 'coaches/coaches', 'gears/gears', 'mine/mine'].forEach(page => {
        const source = fs.readFileSync(path.join(root, 'pages', page + '.js'), 'utf8');
        const tabRequire = 'require(' + "'../../utils/" + "tabbar')";
        check(source.indexOf(tabRequire) < 0
            && source.indexOf('tabbar.activate(') < 0,
            'page ' + page + ' no longer drives the custom tab bar');
    });
    const layoutStyle = fs.readFileSync(path.join(root, 'app.wxss'), 'utf8').replace(/\r\n/g, '\n');
    check(layoutStyle.indexOf('padding: 0 28rpx 180rpx') >= 0
        && layoutStyle.indexOf('bottom: 60rpx') >= 0,
        'page content and floating action button clear the native tab bar');

    // 报名人员 / 拼团人详情：普通会员三要素、管理员全字段，弹层展示而非直接展开。
    const fullPerson = {
        name: '张三', phone: '13800138000', genderText: '男', nickname: '雪友',
        idCardText: '11010519491231002X', idCardSource: '会员档案',
        roleText: '正式会员', roleColor: '#374D62', level: '初级', hasProfile: true,
        extraLines: [personUtil.line('备注', '自带装备')],
    };
    const publicLines = personUtil.detailLines(fullPerson, false);
    eq(publicLines.length, 3, 'public person detail has exactly three fields');
    assert.deepStrictEqual(publicLines.map(item => item.key), personUtil.PUBLIC_KEYS, 'public detail keys'); passed += 1;
    check(publicLines.every(item => item.value.indexOf('110105') < 0), 'public detail never leaks id card');
    const adminLines = personUtil.detailLines(fullPerson, true);
    check(adminLines.length > publicLines.length
        && adminLines.some(item => item.key === '身份证号' && item.value === '11010519491231002X')
        && adminLines.some(item => item.key === '权限角色')
        && adminLines.some(item => item.key === '备注')
        && adminLines.some(item => item.key === '资料状态'),
        'admin person detail keeps full profile and business lines');
    eq(personUtil.detailTitle('host', '张三'), '拼团人 · 张三', 'host detail title');
    eq(personUtil.detailTitle('signup', '李四'), '报名人 · 李四', 'signup detail title');
    check(publicLines.every(item => item.color === personUtil.DEFAULT_TEXT_COLOR),
        'detail lines always carry a readable color');
    const personStyle = fs.readFileSync(path.join(root, 'app.wxss'), 'utf8');
    check(personStyle.indexOf('.person-mask') >= 0 && personStyle.indexOf('.person-panel') >= 0
        && personStyle.indexOf('.person-name') >= 0, 'detail popup styles available globally');
    const carpoolPopup = fs.readFileSync(path.join(root, 'pages/carpool-detail/carpool-detail.wxml'), 'utf8');
    const tripPopup = fs.readFileSync(path.join(root, 'pages/trip-detail/trip-detail.wxml'), 'utf8');
    check(carpoolPopup.indexOf('person-mask') >= 0 && tripPopup.indexOf('person-mask') >= 0
        && carpoolPopup.indexOf('member-detail') < 0 && tripPopup.indexOf('member-detail') < 0,
        'both details use popup instead of inline expansion');
    check(carpoolPopup.indexOf('报名人员汇总') < 0 && carpoolPopup.indexOf('报名名单') < 0
        && tripPopup.indexOf('导出本活动名单') >= 0,
        'buddy summary removed and only in-activity export kept');

    // 二手交易等全站上传：图片压缩至最长边 1080px（等比缩放，不放大、不变形，失败返回原图）。
    eq(image.MAX_EDGE, 1080, 'image compression caps at 1080p');
    eq(image.fit480, image.fitToMaxEdge, 'legacy fit480 alias points to fitToMaxEdge');
    eq(image.compressTo480, image.compressToMaxEdge, 'legacy compressTo480 alias points to compressToMaxEdge');
    const storageLogic = fs.readFileSync(path.join(root, 'server/src/routes/storage.js'), 'utf8');
    const apiLogic = fs.readFileSync(path.join(root, 'utils/api.js'), 'utf8');
    const skiMapDetailLogic = fs.readFileSync(path.join(root, 'pages/ski-map-detail/ski-map-detail.js'), 'utf8');
    check(storageLogic.indexOf('480px') < 0 && apiLogic.indexOf('480px') < 0
        && skiMapDetailLogic.indexOf('480px') < 0 && storageLogic.indexOf('THUMB_MAX_WIDTH = 480') >= 0,
        'thumbnail comments reference THUMB_MAX_WIDTH instead of hardcoded 480px');
    const wide = image.fitToMaxEdge(1920, 1080);
    eq(wide.width, 1080, '1080p caps wide image width');
    eq(wide.height, 608, '1080p keeps wide image aspect ratio');
    eq(wide.scaled, true, '1080p flags large image for compression');
    const tall = image.fitToMaxEdge(1080, 1920);
    eq(tall.width, 608, '1080p caps tall image width');
    eq(tall.height, 1080, '1080p keeps tall image aspect ratio');
    const small = image.fitToMaxEdge(320, 240);
    eq(small.scaled, false, '1080p leaves small images untouched');
    eq(small.width, 320, '1080p does not upscale small images');
    const edge = image.fitToMaxEdge(1080, 1280);
    eq(edge.scaled, true, '1080p flags image with one edge over limit');
    eq(Math.max(edge.width, edge.height), 1080, '1080p caps the long edge at exactly 1080');
    const gearEditLogic = fs.readFileSync(path.join(root, 'pages/gear-edit/gear-edit.js'), 'utf8');
    const gearEditView = fs.readFileSync(path.join(root, 'pages/gear-edit/gear-edit.wxml'), 'utf8');
    check(gearEditLogic.indexOf('utils/image') >= 0
        && gearEditLogic.indexOf('image.compressAll(temps)') >= 0
        && gearEditLogic.indexOf('compressing: false') >= 0,
        'gear editor compresses picked photos before preview and upload');
    check(gearEditView.indexOf('1080p') >= 0 && gearEditView.indexOf('!compressing') >= 0
        && gearEditView.indexOf('正在压缩图片') >= 0,
        'gear editor hints 1080p compression and guards the add button');
    // 头像上传同样压缩至最长边 1080px：教练头像选择器与会员资料编辑页两处入口都要接。
    const avatarPickerLogic = fs.readFileSync(path.join(root, 'components/avatar-picker/avatar-picker.js'), 'utf8');
    const memberAvatarLogic = fs.readFileSync(path.join(root, 'pages/member-edit/member-edit.js'), 'utf8');
    check(avatarPickerLogic.indexOf('utils/image') >= 0
        && avatarPickerLogic.indexOf('image.compressToMaxEdge(temp)') >= 0
        && avatarPickerLogic.indexOf('api.uploadAvatar(photo)') >= 0
        && avatarPickerLogic.indexOf('480p') < 0,
        'avatar picker compresses picked photo before upload with 1080px comments');
    check(memberAvatarLogic.indexOf('utils/image') >= 0
        && memberAvatarLogic.indexOf('image.compressToMaxEdge(path)') >= 0
        && memberAvatarLogic.indexOf('api.uploadAvatar(photo)') >= 0,
        'member editor compresses cropped avatar photo before upload');

    // 个人主页头像：选图后先进入裁剪弹层，缩放/拖动框选，确认后导出正方形头像再上传。
    const cropUtil = require('../utils/crop');
    const memberAvatarView = fs.readFileSync(path.join(root, 'pages/member-edit/member-edit.wxml'), 'utf8');
    const memberAvatarCfg = fs.readFileSync(path.join(root, 'pages/member-edit/member-edit.json'), 'utf8');
    const cropperLogic = fs.readFileSync(path.join(root, 'components/avatar-cropper/avatar-cropper.js'), 'utf8');
    const cropperView = fs.readFileSync(path.join(root, 'components/avatar-cropper/avatar-cropper.wxml'), 'utf8');
    check(memberAvatarLogic.indexOf('cropShow: true') >= 0
        && memberAvatarLogic.indexOf('onCropConfirm') >= 0
        && memberAvatarLogic.indexOf('onCropCancel') >= 0,
        'member editor opens cropper on pick and handles crop result');
    check(memberAvatarCfg.indexOf('avatar-cropper') >= 0
        && memberAvatarView.indexOf('<avatar-cropper') >= 0
        && memberAvatarView.indexOf('bind:crop="onCropConfirm"') >= 0,
        'member editor registers and renders avatar cropper component');
    check(cropperLogic.indexOf('movable') >= 0 || cropperView.indexOf('movable-view') >= 0
        && cropperView.indexOf('scale="{{true}}"') >= 0
        && cropperView.indexOf('direction="all"') >= 0,
        'avatar cropper supports pinch zoom and drag');
    check(cropperView.indexOf('ac-frame') >= 0 && cropperView.indexOf('bindtap="onConfirm"') >= 0,
        'avatar cropper renders fixed crop frame and confirm button');
    check(cropperLogic.indexOf('exportSquare') >= 0
        && cropperLogic.indexOf('wx.canvasToTempFilePath') >= 0
        && cropperLogic.indexOf('const size = image.MAX_EDGE') >= 0
        && cropperLogic.indexOf('triggerEvent(\'crop\'') >= 0,
        'avatar cropper exports 1080px square image and emits crop event');
    // 纯函数：coverFrame 让图片盖满方框；cropRect 在 scale=1 且居中时取正方形中央区域。
    const frame = cropUtil.coverFrame(400, 300, 200);
    check(frame && frame.dispW > 200 && frame.dispH >= 200,
        'coverFrame scales image to cover square frame');
    eq(frame.dispW, 400 * (200 / 300), 'coverFrame dispW matches cover scale');
    const centered = cropUtil.cropRect({ W: 400, H: 300, dispW: frame.dispW, dispH: frame.dispH, area: 200 }, { x: frame.x, y: frame.y, scale: 1 });
    check(centered && centered.side > 0 && centered.side <= 300,
        'cropRect returns in-bounds square region');
    check(centered.sx >= 0 && centered.sy >= 0
        && centered.sx + centered.side <= 400 + 0.001
        && centered.sy + centered.side <= 300 + 0.001,
        'cropRect never exceeds natural image bounds');
    const zoomed = cropUtil.cropRect({ W: 400, H: 300, dispW: frame.dispW, dispH: frame.dispH, area: 200 }, { x: -100, y: -60, scale: 2 });
    check(zoomed && zoomed.side < centered.side,
        'cropRect picks smaller image region when zoomed in');
    eq(cropUtil.cropRect(null, null), null, 'cropRect returns null for missing natural size');

    // 初始入口：访客无需登录即可浏览全部模块概览；点开任意详情仍需注册并通过审核。
    const guestIndex = fs.readFileSync(path.join(root, 'pages/index/index.js'), 'utf8');
    const guestTripsLogic = fs.readFileSync(path.join(root, 'pages/trips/trips.js'), 'utf8');
    const guestCoachesLogic = fs.readFileSync(path.join(root, 'pages/coaches/coaches.js'), 'utf8');
    const guestGearsLogic = fs.readFileSync(path.join(root, 'pages/gears/gears.js'), 'utf8');
    // 活动列表从 trips 入口页迁到 activity-list，列表页访客规则由新页面承接。
    const guestViews = ['index/index', 'activity-list/activity-list', 'coaches/coaches', 'gears/gears']
        .map(page => fs.readFileSync(path.join(root, 'pages', page + '.wxml'), 'utf8'));
    const guestDetailLogic = fs.readFileSync(path.join(root, 'pages/trip-detail/trip-detail.js'), 'utf8');
    const guestCarpoolDetail = fs.readFileSync(path.join(root, 'pages/carpool-detail/carpool-detail.js'), 'utf8');
    const guestCoachDetail = fs.readFileSync(path.join(root, 'pages/coach-detail/coach-detail.js'), 'utf8');
    const guestGearDetail = fs.readFileSync(path.join(root, 'pages/gear-detail/gear-detail.js'), 'utf8');
    check([guestIndex, actListLogicNow, guestCoachesLogic, guestGearsLogic]
        .every(source => source.indexOf('if (!access.canView)') < 0
            && source.indexOf('guard.visitorState(access)') >= 0
            && source.indexOf('gate: null') >= 0
            && source.indexOf('guard.approvedOnly') >= 0),
        'all four module lists are open to visitors and show approved content only');
    check(guestTripsLogic.indexOf('guard.visitorState(access)') >= 0
        && guestTripsLogic.indexOf('gate: null') >= 0
        && guestTripsLogic.indexOf('loadAccess') >= 0,
        'trips entry page renders visitor overview without loading the activity list');
    check(guestIndex.indexOf("wx.switchTab({ url: '/pages/trips/trips' })") < 0
        && guestIndex.indexOf('_guestRedirected') < 0,
        'visitor stays on the first tab instead of being redirected');
    check(guestViews.every(view => view.indexOf('访客浏览 · 内容概览') < 0
        && view.indexOf('bindtap="onOpen"') >= 0),
        'visitor overview cards are removed from module lists while detail entries remain');
    const tripsEntryView = fs.readFileSync(path.join(root, 'pages/trips/trips.wxml'), 'utf8');
    check(tripsEntryView.indexOf('俱乐部统一发布') < 0
        && tripsEntryView.indexOf('访客浏览 · 内容概览') < 0
        && tripsEntryView.indexOf('onCategory') >= 0,
        'activity entry drops club-release and visitor-overview cards but keeps category buttons');
    check(actListLogicNow.indexOf('const canAct = access.canView') >= 0,
        'activity list still limits signup and publishing to active members');
    // trip 详情页对青少年儿童（kids）活动开放浏览，其余三类详情仍保持注册 / 审核门禁。
    check(guestDetailLogic.indexOf('if (!access.canView && !isKids)') >= 0
        && guestDetailLogic.indexOf('gate: access.gate') >= 0,
        'trip detail keeps gate for non-kids activities');
    check([guestCarpoolDetail, guestCoachDetail, guestGearDetail]
        .every(source => source.indexOf('if (!access.canView)') >= 0
            && source.indexOf('gate: access.gate') >= 0),
        'other three detail pages keep the registration and review gate');
    check(guestDetailLogic.indexOf('const orders = isAdmin ? decorated : []') >= 0,
        'trip orders remain admin-only behind the detail gate');
    const visitorGuest = guard.visitorState({ state: 'guest', canView: false });
    const visitorActive = guard.visitorState({ state: 'active', canView: true });
    check(visitorGuest.canView === false && visitorGuest.guest === true
        && visitorActive.canView === true && visitorActive.guest === false
        && visitorGuest.actHint.indexOf('详细信息') >= 0,
        'visitorState separates public browsing from gated detail access');
    check(guard.gateData('guest').desc.indexOf('全部模块的内容概览对所有访客开放') >= 0
        && guard.gateData('guest').desc.indexOf('查看详细信息') >= 0,
        'guest gate copy reflects public browsing and gated details');

    // 报名风险告知：提交报名前弹出告知书，勾选确认后才真正生成订单。
    const riskLogic = fs.readFileSync(path.join(root, 'pages/trip-detail/trip-detail.js'), 'utf8');
    const riskView = fs.readFileSync(path.join(root, 'pages/trip-detail/trip-detail.wxml'), 'utf8');
    const riskStyle = fs.readFileSync(path.join(root, 'pages/trip-detail/trip-detail.wxss'), 'utf8');
    const riskStart = riskLogic.indexOf('const RISK_LINES');
    const riskBlock = riskLogic.slice(riskStart, riskLogic.indexOf('];', riskStart));
    check(riskBlock.split('\n').filter(line => line.trim().charAt(0) === "'").length === 7
        && riskBlock.indexOf('滑雪属于高风险体育运动') >= 0
        && riskBlock.indexOf('本人已经完整阅读并理解全部风险提示') >= 0,
        'risk notice contains all seven disclosure clauses');
    check(riskView.indexOf('滑雪活动风险告知书') >= 0
        && riskView.indexOf('wx:for="{{riskLines}}"') >= 0
        && riskView.indexOf('我已阅读并自愿承担以上风险') >= 0
        && riskView.indexOf('bindtap="onRiskToggle"') >= 0
        && riskView.indexOf('bindtap="onAgreeRisk"') >= 0
        && riskView.indexOf('bindtap="onCloseRisk"') >= 0,
        'signup shows a checkbox-gated risk notice before ordering');
    check(riskLogic.indexOf('this.setData({ riskVisible: true, riskAgreed: false })') >= 0
        && riskLogic.indexOf('if (!this.data.riskAgreed)') >= 0
        && riskLogic.indexOf("ui.toast('请先阅读并勾选") >= 0
        && riskLogic.indexOf("api.create('trip_orders'") >= 0,
        'order is created only after the risk checkbox is confirmed');
    check(riskStyle.indexOf('.risk-panel') >= 0 && riskStyle.indexOf('.risk-checkbox-on') >= 0,
        'risk notice has dedicated panel and checkbox styles');

    // 用户服务协议：完善资料时强制阅读勾选，同意时间写入云端档案留痕。
    const terms = require('../utils/agreement');
    const termsLogic = fs.readFileSync(path.join(root, 'pages/member-edit/member-edit.js'), 'utf8');
    const termsView = fs.readFileSync(path.join(root, 'pages/member-edit/member-edit.wxml'), 'utf8');
    const termsStyle = fs.readFileSync(path.join(root, 'pages/member-edit/member-edit.wxss'), 'utf8');
    check(terms.TITLE === '用户服务协议'
        && terms.INTRO.indexOf('欢迎使用【雪狸ski滑雪小程序】') >= 0
        && terms.CHECKBOX_TEXT.indexOf('我已阅读并同意') >= 0
        && terms.SECTIONS.length === 8
        && terms.SECTIONS[0].title === '第一条 业务范围说明'
        && terms.SECTIONS[7].title === '第八条 争议管辖',
        'service agreement exposes all eight sections');
    check(terms.SECTIONS.some(section => section.lines.some(line => line.indexOf('不属于旅行社包价旅游业务') >= 0))
        && terms.SECTIONS.some(section => section.lines.some(line => line.indexOf('不核验教练资质') >= 0))
        && terms.SECTIONS.some(section => section.lines.some(line => line.indexOf('由东营有管辖权人民法院管辖') >= 0)),
        'agreement keeps business scope, free boards and jurisdiction clauses');
    check(termsLogic.indexOf('require' + "('../../utils/agreement')") >= 0
        && termsLogic.indexOf('terms_agreed_at: new Date().toISOString()') >= 0
        && termsLogic.indexOf('async onAgreeAgreement()') >= 0
        && termsLogic.indexOf('onDeclineAgreement()') >= 0
        && termsLogic.indexOf('请先阅读并同意《用户服务协议》') >= 0,
        'consent is required before saving and stored in the cloud member record');
    check(termsView.indexOf('用户服务协议') >= 0
        && termsView.indexOf('wx:for="{{agreementSections}}"') >= 0
        && termsView.indexOf('{{agreementCheckboxText}}') >= 0
        && termsView.indexOf('bindtap="onAgreeAgreement"') >= 0
        && termsView.indexOf('bindtap="onOpenAgreement"') >= 0
        && termsView.indexOf('charAt') < 0,
        'agreement view renders full text with a gated checkbox');
    check(termsStyle.indexOf('.agreement-panel') >= 0 && termsStyle.indexOf('.agreement-checkbox-on') >= 0,
        'agreement has dedicated scrollable panel and checkbox styles');

    // 高级管理员：唯一最高层级，继承全部管理员能力，档案对其他用户不可见。
    const hierarchyGuard = fs.readFileSync(path.join(root, 'utils/guard.js'), 'utf8');
    const hierarchyMine = fs.readFileSync(path.join(root, 'pages/mine/mine.js'), 'utf8');
    const hierarchyEdit = fs.readFileSync(path.join(root, 'pages/member-edit/member-edit.js'), 'utf8');
    const hierarchyMembers = fs.readFileSync(path.join(root, 'pages/members/members.js'), 'utf8');
    const hierarchyAdmin = fs.readFileSync(path.join(root, 'pages/admin/admin.js'), 'utf8');
    eq(ui.roleLabel('super_admin'), '高级管理员', 'super admin role label');
    eq(ui.roleTone('super_admin', 'active'), 'super', 'super admin tone');
    eq(ui.roleColor('super_admin', 'active'), '#6B3FA0', 'super admin colour');
    check(hierarchyGuard.indexOf("member.role === 'super_admin'") >= 0
        && hierarchyGuard.indexOf('isSuperAdmin') >= 0,
        'guard recognises super admin with full admin powers');
    check(hierarchyMembers.indexOf("filter(row => row.role !== 'super_admin')") >= 0
        && hierarchyAdmin.indexOf("filter(row => row.role !== 'super_admin')") >= 0
        && hierarchyMine.indexOf("access.isSuperAdmin ? '高级管理员'") >= 0
        && hierarchyEdit.indexOf("isSuperAdmin ? '高级管理员'") >= 0,
        'super admin profile is hidden from member lists and labelled in profile pages');
    currentMember = { role: 'super_admin', status: 'active' };
    const superAdminAccess = await guard.access();
    eq(superAdminAccess.state, 'admin', 'super admin keeps admin state');
    eq(superAdminAccess.isAdmin, true, 'super admin inherits admin rights');
    eq(superAdminAccess.isSuperAdmin, true, 'super admin is flagged');
    eq(superAdminAccess.canView, true, 'super admin can view all details');
    currentMember = { role: 'admin', status: 'active' };
    const ordinaryAdminAccess = await guard.access();
    eq(ordinaryAdminAccess.isSuperAdmin, false, 'ordinary admin is not super admin');

    // 雪场图模块：列表与详情四件套、仅「我的」页入口、公开可浏览、大图预览、后台录入链路。
    const skiListJs = fs.readFileSync(path.join(root, 'pages/ski-maps/ski-maps.js'), 'utf8');
    const skiListView = fs.readFileSync(path.join(root, 'pages/ski-maps/ski-maps.wxml'), 'utf8');
    const skiDetailView = fs.readFileSync(path.join(root, 'pages/ski-map-detail/ski-map-detail.wxml'), 'utf8');
    const skiDetailJs = fs.readFileSync(path.join(root, 'pages/ski-map-detail/ski-map-detail.js'), 'utf8');
    const skiMineView = fs.readFileSync(path.join(root, 'pages/mine/mine.wxml'), 'utf8');
    const skiIndexView = fs.readFileSync(path.join(root, 'pages/index/index.wxml'), 'utf8');
    const skiIndexLogic = fs.readFileSync(path.join(root, 'pages/index/index.js'), 'utf8');
    const skiMineLogic = fs.readFileSync(path.join(root, 'pages/mine/mine.js'), 'utf8');
    const appCfg = JSON.parse(fs.readFileSync(path.join(root, 'app.json'), 'utf8'));
    check(appCfg.pages.indexOf('pages/ski-maps/ski-maps') >= 0
        && appCfg.pages.indexOf('pages/ski-map-detail/ski-map-detail') >= 0,
        'ski map pages registered in app.json');
    check(fs.existsSync(path.join(root, 'pages/ski-maps/ski-maps.wxss'))
        && fs.existsSync(path.join(root, 'pages/ski-maps/ski-maps.json'))
        && fs.existsSync(path.join(root, 'pages/ski-map-detail/ski-map-detail.wxss'))
        && fs.existsSync(path.join(root, 'pages/ski-map-detail/ski-map-detail.json')),
        'ski map pages have full four-file set');
    check(skiListJs.indexOf("api.list('ski_resorts'") >= 0 && skiListJs.indexOf('api.signedUrls') >= 0
        && skiListJs.indexOf('ui.parseImages') >= 0 && skiListJs.indexOf('sort_order') >= 0,
        'ski map list loads resorts, signs images and sorts them');
    check(skiListJs.indexOf('byProvince') >= 0
        && skiListJs.indexOf('onToggleGroup') >= 0 && skiListJs.indexOf('onToggleAll') >= 0
        && skiListJs.indexOf('onRegion') < 0 && skiListView.indexOf('scroll-filters') < 0,
        'ski map list groups resorts by province with collapsible groups, no top province filter bar');
    check(skiListJs.indexOf('isIndoor') >= 0 && skiListView.indexOf('indoor-tag') >= 0,
        'ski map list marks indoor resorts');
    check(skiListView.indexOf('雪场图') >= 0 && skiListView.indexOf('公开资料 · 无需登录') >= 0
        && skiListView.indexOf('雪道图待上传') >= 0,
        'ski map list shows public notice and placeholder for missing images');
    check(skiDetailJs.indexOf("api.get('ski_resorts'") >= 0 && skiDetailJs.indexOf('wx.previewImage') >= 0
        && skiDetailJs.indexOf('imageUrls') >= 0,
        'ski map detail previews full-size images with pinch zoom');
    check(skiDetailView.indexOf('雪道图（') >= 0 && skiDetailView.indexOf('双指缩放') >= 0,
        'ski map detail explains zoom gesture and image count');
    check(skiDetailJs.indexOf('isIndoor') >= 0 && skiDetailView.indexOf('indoor-tag') >= 0,
        'ski map detail marks indoor resorts');
    check(skiIndexView.indexOf('onSkiMaps') < 0 && skiIndexLogic.indexOf('onSkiMaps') < 0,
        'ski maps has no entry on home page');
    check(skiMineView.indexOf('onSkiMaps') >= 0 && skiMineLogic.indexOf('onSkiMaps') >= 0,
        'ski maps reachable only from mine page entry');

    const configJs = fs.readFileSync(path.join(root, 'utils/config.js'), 'utf8');
    const cloudJs = fs.readFileSync(path.join(root, 'utils/cloud.js'), 'utf8');
    check(configJs.indexOf('USE_CLOUD') >= 0 && configJs.indexOf('https://www.xueliski.top') >= 0,
        'production API base url configured to the filing domain');
    check(configJs.indexOf("CLOUD_SHARE_CODE = ''") >= 0
        && cloudJs.indexOf('X-Share-Code') < 0 && cloudJs.indexOf('withShareCode') < 0,
        'sharecode header removed for production domain');
    check(cloudJs.indexOf('X-Ski-Token') < 0 && cloudJs.indexOf('if (token) header.Authorization = `Bearer ${token}`') >= 0,
        'cloud requests use standard Authorization Bearer only, no proxy token workaround');

    const projectCfg = JSON.parse(fs.readFileSync(path.join(root, 'project.config.json'), 'utf8'));
    check(projectCfg.setting.urlCheck === true,
        'urlCheck enabled so all environments validate the legal request domain');

    const appLogic = fs.readFileSync(path.join(root, 'app.js'), 'utf8');
    check(appLogic.indexOf('autoEnableDebugForTrial') < 0 && appLogic.indexOf('wx.setEnableDebug') < 0,
        'no auto debug / vConsole floating window in any build (legal domain registered)');

    // 活动模块：tabBar 改名「活动」，顶部三类图片入口，编辑页与数据层分类字段齐全。
    const tabCfg = JSON.parse(fs.readFileSync(path.join(root, 'app.json'), 'utf8'));
    const tripTab = tabCfg.tabBar.list.find(t => t.pagePath === 'pages/trips/trips');
    check(tripTab && tripTab.text === '活动', 'trip tab renamed to 活动');
    const tripView = fs.readFileSync(path.join(root, 'pages/trips/trips.wxml'), 'utf8');
    const tripLogic = fs.readFileSync(path.join(root, 'pages/trips/trips.js'), 'utf8');
    const tripStyle = fs.readFileSync(path.join(root, 'pages/trips/trips.wxss'), 'utf8');
    check(tripView.indexOf('act-entries') >= 0 && tripView.indexOf('bindtap="onCategory"') >= 0
        && tripView.indexOf('{{item.image}}') >= 0 && tripView.indexOf('{{item.label}}') >= 0
        && tripStyle.indexOf('.act-entry-img') >= 0 && tripStyle.indexOf('.act-entry-on') >= 0,
        'trips page renders image category entries in reference style');
    // 图片按钮改为跳转到分类列表页，trips 不再渲染活动详情列表。
    check(tripLogic.indexOf('onCategory(event)') >= 0
        && tripLogic.indexOf('/pages/activity-list/activity-list?category=') >= 0
        && tripLogic.indexOf('wx.navigateTo') >= 0,
        'trips category buttons navigate to activity-list page');
    check(tripView.indexOf('wx:for="{{list}}"') < 0 && tripView.indexOf('bindtap="onOpen"') < 0,
        'trips no longer renders the activity detail list');
    // 分类入口下方报名滚动播报：胶囊条逐条轮播（昵称打码、公开可读），每条 GO 直达活动详情。
    const apiFeedSrc = fs.readFileSync(path.join(root, 'utils/api.js'), 'utf8');
    check(apiFeedSrc.indexOf('async function tripFeed()') >= 0
        && apiFeedSrc.indexOf("request('/api/trips/feed')") >= 0
        && apiFeedSrc.indexOf('tripEnrollment, tripRoster, tripFeed,') >= 0,
        'api exposes public trip feed for activity signup broadcast');
    check(tripLogic.indexOf('api.tripFeed()') >= 0
        && tripLogic.indexOf('startFeedTimer()') >= 0
        && tripLogic.indexOf('stopFeedTimer()') >= 0
        && tripLogic.indexOf('onFeedGo()') >= 0
        && tripLogic.indexOf('/pages/trip-detail/trip-detail?id=${item.tripId}') >= 0,
        'trips loads signup feed, rotates entries and GO navigates to the activity');
    check(tripView.indexOf('class="signup-feed"') >= 0
        && tripView.indexOf('class="feed-text"') >= 0
        && tripView.indexOf('bindtap="onFeedGo"') >= 0
        && tripView.indexOf('{{item.text}}') >= 0,
        'trips renders signup broadcast bar under category entries with GO button');
    check(tripStyle.indexOf('.signup-feed') >= 0
        && tripStyle.indexOf('.feed-go') >= 0
        && tripStyle.indexOf('@keyframes feed-fade-in') >= 0,
        'trips signup broadcast has capsule styling and fade-in animation');
    check(tabCfg.pages.indexOf('pages/activity-list/activity-list') >= 0,
        'activity-list page is registered in app.json');
    check(actListLogicNow.indexOf('options.category') >= 0
        && actListLogicNow.indexOf('wx.setNavigationBarTitle') >= 0
        && actListLogicNow.indexOf('categoryLabel') >= 0
        && actListViewNow.indexOf('class="hero-title">{{categoryLabel}}') >= 0,
        'activity-list title shows the actual entry category');
    check(actListLogicNow.indexOf("this.setData({ category, categoryLabel: label })") >= 0
        && actListLogicNow.indexOf("row.category || 'club'") >= 0
        && actListLogicNow.indexOf('onFilter') < 0
        && actListViewNow.indexOf('data-value="official"') < 0
        && actListViewNow.indexOf('data-value="other"') < 0
        && actListViewNow.indexOf('class="filters"') < 0,
        'activity-list shows only activities matching the entry category with no source filter bar');

    // 青少年儿童活动：开放浏览（访客看详情但不给报名），家长可为多名儿童报名，一人一订单。
    check(tripDetailNow.indexOf("raw.category === 'kids'") >= 0
        && tripDetailNow.indexOf('if (!access.canView && !isKids)') >= 0
        && tripDetailNow.indexOf('this.setData({ gate: null, canAct, isKids, isTicket, guest, actHint })') >= 0,
        'kids activities open detail browsing to visitors while keeping signup gated');
    check(tripDetailNow.indexOf('blankParticipant()') >= 0
        && tripDetailNow.indexOf('onAddParticipant()') >= 0
        && tripDetailNow.indexOf('onRemoveParticipant(event)') >= 0
        && tripDetailNow.indexOf('onParticipantInput(event)') >= 0,
        'kids signup supports adding/removing multiple child participants');
    check(tripDetailNow.indexOf('buildOrder(option, participant, contact') >= 0
        && (tripDetailNow.match(/api\.create\('trip_orders'/g) || []).length >= 2
        && tripDetailNow.indexOf('participant_name: participant.name') >= 0
        && tripDetailNow.indexOf('contact_name: contact.name') >= 0,
        'kids signup creates one order per child with guardian as contact');
    check(tripDetailViewNow.indexOf('wx:if="{{isKids}}"') >= 0
        && tripDetailViewNow.indexOf('onAddParticipant') >= 0
        && tripDetailViewNow.indexOf('onRemoveParticipant') >= 0
        && tripDetailViewNow.indexOf('为儿童报名并提交') >= 0,
        'kids signup form renders multiple child entries in detail page');
    const uiSource = fs.readFileSync(path.join(root, 'utils/ui.js'), 'utf8');
    check(uiSource.indexOf('ACTIVITY_CATEGORIES') >= 0 && uiSource.indexOf("value: 'club'") >= 0
        && uiSource.indexOf("value: 'outdoor'") >= 0 && uiSource.indexOf("value: 'kids'") >= 0
        && uiSource.indexOf("value: 'ticket', label: '雪票'") >= 0,
        'activity categories defined: club / outdoor / kids / ticket');
    const projectConfig = JSON.parse(fs.readFileSync(path.join(root, 'project.config.json'), 'utf8'));
    const ignoredFolders = ((projectConfig.packOptions && projectConfig.packOptions.ignore) || [])
        .filter(item => item && item.type === 'folder').map(item => item.value);
    check(['server', 'tools', 'deploy-cloud', 'node_modules', 'assets/cdn'].every(name => ignoredFolders.indexOf(name) >= 0),
        'packOptions ignores server/tools/deploy-cloud/node_modules/assets/cdn to keep main package small');
    const assetsDir = path.join(root, 'assets');
    let assetsBytes = 0;
    fs.readdirSync(assetsDir).forEach(name => {
        const assetPath = path.join(assetsDir, name);
        if (fs.statSync(assetPath).isFile()) assetsBytes += fs.statSync(assetPath).size;
    });
    check(assetsBytes < 200 * 1024, 'packed image assets total under 200KB');
    const uiSourceForCdn = fs.readFileSync(path.join(root, 'utils/ui.js'), 'utf8');
    ['act-club.jpg', 'act-outdoor.jpg', 'act-kids.jpg', 'act-ticket.jpg'].forEach(icon => {
        const ip = path.join(root, 'assets/cdn', icon);
        check(fs.existsSync(ip) && uiSourceForCdn.indexOf('https://www.xueliski.top/assets/' + icon) >= 0,
            icon + ' served from CDN with local backup');
    });
    const tripEditLogic = fs.readFileSync(path.join(root, 'pages/trip-edit/trip-edit.js'), 'utf8');
    const tripEditView = fs.readFileSync(path.join(root, 'pages/trip-edit/trip-edit.wxml'), 'utf8');
    check(tripEditLogic.indexOf('category: CATEGORY_VALUES[data.categoryIndex]') >= 0
        && tripEditView.indexOf('bindchange="onCategoryChange"') >= 0
        && tripEditView.indexOf('活动分类') >= 0,
        'trip editor allows choosing activity category');

    // 在线支付接线：能力就绪才启用，密钥不下发，前端 success 不作发货依据。
    const apiSrc = fs.readFileSync(path.join(root, 'utils/api.js'), 'utf8');
    check(apiSrc.indexOf('vpayReadiness') >= 0 && apiSrc.indexOf('vpayOrder') >= 0
        && apiSrc.indexOf('vpayQuery') >= 0, 'api exposes vpay readiness/order/query');
    check(paymentUtilNow.indexOf('requestVirtualPay') >= 0
        && paymentUtilNow.indexOf('checkPayEnvironment') >= 0
        && paymentUtilNow.indexOf('compareVersion') >= 0,
        'payment util centralizes virtual pay with version/iOS checks');
    check(typeof payment.requestVirtualPay === 'function'
        && typeof payment.checkPayEnvironment === 'function'
        && typeof payment.compareVersion === 'function',
        'payment exports virtual pay helpers');
    eq(payment.compareVersion('8.0.68', '8.0.67') > 0, true, 'version compare newer');
    eq(payment.compareVersion('2.19.1', '2.19.2') < 0, true, 'version compare older');
    eq(payment.compareVersion('8.0.68', '8.0.68'), 0, 'version compare equal');
    const detailLogicNow = fs.readFileSync(path.join(root, 'pages/trip-detail/trip-detail.js'), 'utf8');
    check(detailLogicNow.indexOf('api.vpayReadiness()') >= 0
        && detailLogicNow.indexOf('api.wxpayReadiness()') >= 0
        && detailLogicNow.indexOf('const payChannel = wxpayReady') >= 0
        && detailLogicNow.indexOf('const onlineEnabled = raw.payment_method === \'online\' && !!payChannel') >= 0,
        'trip detail gates online pay by either payment channel readiness');
    check(detailLogicNow.indexOf('api.wxpayOrder(payload)') >= 0
        && detailLogicNow.indexOf('payment.requestWxPay(payCredential)') >= 0
        && detailLogicNow.indexOf('api.wxpayQuery(orderId)') >= 0
        && detailLogicNow.indexOf('waitOrderPaid') >= 0,
        'trip detail places wxpay order, launches cashier and polls status');
    check(detailLogicNow.indexOf('api.vpayOrder(payload)') >= 0
        && detailLogicNow.indexOf('payment.requestVirtualPay(payCredential)') >= 0,
        'trip detail keeps virtual pay fallback');
    check(detailLogicNow.indexOf("result.data.payment_status === 'paid'") >= 0,
        'front-end confirms paid via backend order status, not pay success callback');

    // 活动人数限制：报名界面展示已报名人数、满员禁用报名、提交前拦截。
    const detailViewNow = fs.readFileSync(path.join(root, 'pages/trip-detail/trip-detail.wxml'), 'utf8');
    check(apiSrc.indexOf('function tripEnrollment') >= 0
        && apiSrc.indexOf('/api/trips/${tripId}/enrollment') >= 0,
        'api exposes public trip enrollment query');
    check(detailLogicNow.indexOf('api.tripEnrollment(id)') >= 0
        && detailLogicNow.indexOf('capacityFull: !!(enrollment && enrollment.full)') >= 0
        && detailLogicNow.indexOf('enrolledText') >= 0,
        'trip detail loads enrollment and derives full state');
    check(detailLogicNow.indexOf('enrollment.full || count > enrollment.remaining') >= 0
        && detailLogicNow.indexOf('本次报名 ${count} 人超出上限') >= 0,
        'trip detail blocks signup when capacity exceeded');
    check(detailViewNow.indexOf('{{enrolledText}}') >= 0
        && detailViewNow.indexOf('wx:elif="{{capacityFull}}"') >= 0
        && detailViewNow.indexOf('名额已满') >= 0,
        'trip detail shows enrolled count and disables signup when full');

    // 已报名人员头像墙：公开脱敏、头像缩小自动换行 + 人数、查看更多展开名单。
    check(apiSrc.indexOf('function tripRoster') >= 0
        && apiSrc.indexOf('/api/trips/${tripId}/roster') >= 0,
        'api exposes public trip roster wall');
    check(detailLogicNow.indexOf('api.tripRoster(id)') >= 0
        && detailLogicNow.indexOf('buildRosterAvatars') >= 0
        && detailLogicNow.indexOf('rosterAvatars,') >= 0,
        'trip detail loads and resolves roster avatars');
    check(detailLogicNow.indexOf('onToggleRoster()') < 0
        && detailLogicNow.indexOf('onToggleWall()') < 0
        && detailLogicNow.indexOf('rosterExpanded') < 0
        && detailLogicNow.indexOf('wallCollapsed') < 0,
        'trip detail has no roster expand/collapse toggle');
    check(detailViewNow.indexOf('已报名人员') >= 0
        && detailViewNow.indexOf('roster-wall') >= 0
        && detailViewNow.indexOf('{{item.peopleText}}') >= 0
        && detailViewNow.indexOf('bindtap="onToggleRoster"') < 0
        && detailViewNow.indexOf('bindtap="onToggleWall"') < 0,
        'trip detail shows full avatar wall without expand/collapse');
    check(detailViewNow.indexOf('class="roster-collapsed"') < 0
        && detailViewNow.indexOf('{{rosterTotalPeople}}') < 0
        && detailViewNow.indexOf('rosterExpanded && !wallCollapsed') < 0,
        'trip detail removes collapsed summary and expanded list block');
    check(detailViewNow.indexOf('导出本活动名单') >= 0
        && detailViewNow.indexOf('bindtap="onExportRoster"') >= 0
        && detailViewNow.indexOf('点击报名人或拼团人姓名可查看完整资料') < 0,
        'trip detail keeps admin export entry but removes roster description text');

    // 已报名人员头像墙：实时会员头像(无则默认首字) + 昵称 + 性别修饰圈(男深蓝/女粉红/未知中性)。
    check(detailLogicNow.indexOf("row.gender === 'male' ? 'roster-ring-male'") >= 0
        && detailLogicNow.indexOf("row.gender === 'female' ? 'roster-ring-female'") >= 0
        && detailLogicNow.indexOf("'roster-ring-default'") >= 0
        && detailLogicNow.indexOf('ringClass:') >= 0,
        'roster avatars map gender to decorative ring class (male/female/default)');
    check(detailLogicNow.indexOf('avatarUtil.resolve(row.avatar') >= 0
        && detailLogicNow.indexOf('photoUrl: info.photoUrl') >= 0
        && detailLogicNow.indexOf("glyph: info.glyph || '雪'") >= 0,
        'roster avatar links to live member avatar, falls back to nickname glyph');
    check(detailLogicNow.indexOf('genderText: profile.genderLabel(p.gender || row.genderText)') >= 0,
        'roster detail translates multi-signup gender to Chinese');
    check(detailViewNow.indexOf('{{item.ringClass}}') >= 0
        && detailViewNow.indexOf('class="roster-ring"') >= 0
        && detailViewNow.indexOf('class="roster-nickname"') >= 0,
        'trip detail renders gender ring, live avatar and nickname in wall');
    const detailWxssNow = fs.readFileSync(path.join(root, 'pages/trip-detail/trip-detail.wxss'), 'utf8');
    check(detailWxssNow.indexOf('.roster-ring-male') >= 0
        && detailWxssNow.indexOf('border-color: #2F6FB0') >= 0
        && detailWxssNow.indexOf('.roster-ring-female') >= 0
        && detailWxssNow.indexOf('border-color: #E8549A') >= 0
        && detailWxssNow.indexOf('.roster-ring-default') >= 0,
        'roster gender ring styles: male deep blue, female pink, neutral default');
    // 头像墙改为缩小 + 自动换行，一行放不下直接换行，不再横向拖动查看。
    const wallStyle = (detailWxssNow.match(/\.roster-wall\s*\{([^}]*)\}/) || [])[1] || '';
    check(wallStyle.indexOf('flex-wrap: wrap') >= 0
        && wallStyle.indexOf('overflow-x') < 0
        && wallStyle.indexOf('nowrap') < 0,
        'roster wall wraps to the next line instead of horizontal scrolling');
    check(/\.roster-avatar\s*\{[^}]*width:\s*76rpx/.test(detailWxssNow)
        && /\.roster-avatar-item\s*\{[^}]*width:\s*108rpx/.test(detailWxssNow),
        'roster avatars downsized so more fit on one line');
    check(detailLogicNow.indexOf('isPaid: row.isPaid !== false') >= 0
        && detailViewNow.indexOf('roster-frame-unpaid') >= 0
        && detailViewNow.indexOf('roster-unpaid') >= 0
        && detailViewNow.indexOf('待付款') >= 0
        && /\.roster-frame-unpaid[\s\S]*?grayscale\(100%\)/.test(detailWxssNow),
        'roster wall shows paid avatars in color and unpaid registrations in grayscale');
    check(detailLogicNow.indexOf('paidPeople: enrollment ? (Number(enrollment.paid) || 0) : 0') >= 0
        && detailLogicNow.indexOf('enrolledPeople: enrollment ? (Number(enrollment.enrolled) || 0) : 0') >= 0
        && detailViewNow.indexOf('已交费 {{paidPeople}} 人 / 已报名 {{enrolledPeople}} 人') >= 0,
        'roster section header shows paid/enrolled people ratio');

    // 多人报名（一条订单多人，整单一次付）：解析、名单按人展开、前端/后端接线。
    const multiRow = {
        id: 99, trip_id: 8, owner_id: 'u1', owner_name: '代报名',
        option_name: '标准档', quantity: 3, amount: 600,
        participant_name: '本人', participant_id_card: '11010519491231002X',
        participant_phone: '13800138000', participant_gender: 'male',
        participants_json: JSON.stringify([
            { name: '本人', idCardNo: '11010519491231002X', phone: '13800138000', gender: 'male' },
            { name: '李四', idCardNo: '11010519491231003X', phone: '13900139000', gender: 'female' },
            { name: '王五', idCardNo: '11010519491231004X', phone: '', gender: 'male' },
        ]),
        payment_status: 'paid', payment_method: 'online', out_trade_no: 'SKI99',
        status: 'pending', note: '', payment_note: '', created_at: '2026-12-16T06:00:00Z',
    };
    const parsed = roster.parseParticipants(multiRow);
    eq(parsed.length, 3, 'parseParticipants reads all three signers');
    eq(parsed[1].name, '李四', 'parseParticipants keeps second signer name');
    eq(parsed[2].idCardNo, '11010519491231004X', 'parseParticipants keeps id card');
    const parsedLegacy = roster.parseParticipants({ participant_name: '张三', participant_id_card: '11010519491231002X', contact_phone: '13800138000' });
    eq(parsedLegacy.length, 1, 'parseParticipants falls back to one row for old orders');
    eq(parsedLegacy[0].name, '张三', 'parseParticipants legacy row uses participant name');
    const multiDecorated = roster.decorateOrder(multiRow, tripFixture, memberFixture);
    const multiSheet = roster.buildOrderSheets({ rows: [multiDecorated] });
    const nameRows = multiSheet[0].rows.filter(r => r[0] !== '—');
    eq(nameRows.length, 3, 'order export expands one multi-person order into three rows');
    eq(nameRows[1][7], '李四', 'order export row uses each signer name');
    eq(nameRows[1][6], '', 'order export shows amount only on first signer row');
    eq(multiSheet[0].rows.every(r => r.length === 22), true, 'expanded export keeps 22 columns');
    check(detailLogicNow.indexOf('extraParticipants') >= 0
        && detailLogicNow.indexOf('onAddExtra') >= 0
        && detailLogicNow.indexOf('allSigners') >= 0
        && detailLogicNow.indexOf('participants_json') >= 0,
        'trip detail supports adding extra signers and persists participants_json');
    check(detailLogicNow.indexOf('participants: signers') >= 0 && detailLogicNow.indexOf('const quantity = signers.length') >= 0,
        'trip detail online pay sends participants and quantity derived from signer count');
    const tripWxmlNow = fs.readFileSync(path.join(root, 'pages/trip-detail/trip-detail.wxml'), 'utf8');
    check(tripWxmlNow.indexOf('onAddExtra') >= 0 && tripWxmlNow.indexOf('报名人员') >= 0,
        'trip detail WXML renders add-person control');
    const carpoolLogicNow = fs.readFileSync(path.join(root, 'pages/carpool-detail/carpool-detail.js'), 'utf8');
    const carpoolWxmlNow = fs.readFileSync(path.join(root, 'pages/carpool-detail/carpool-detail.wxml'), 'utf8');
    check(carpoolLogicNow.indexOf('people_input') < 0
        && carpoolLogicNow.indexOf('participants_json: JSON.stringify(participants)') < 0
        && carpoolLogicNow.indexOf('api.create(\'carpool_signups\'') < 0,
        'carpool sign-up action removed from detail page');
    check(carpoolWxmlNow.indexOf('onAddPerson') < 0 && carpoolWxmlNow.indexOf('出行人') < 0
        && carpoolWxmlNow.indexOf('roster-wall') >= 0
        && carpoolWxmlNow.indexOf('bindtap="onJoin"') >= 0,
        'carpool WXML drops add-person form, keeps gated roster wall and join button');
    check(carpoolLogicNow.indexOf("const person = require('../../utils/person')") >= 0
        && carpoolLogicNow.indexOf('fullProfile: row.fullProfile || null') >= 0
        && carpoolLogicNow.indexOf('if (this.data.isAdmin && item.fullProfile)') >= 0
        && carpoolLogicNow.indexOf('person.detailLines(fullPerson, true)') >= 0
        && carpoolLogicNow.indexOf('idCardText: profile.normalizeIdCard(fp.idCardNo') >= 0
        && carpoolLogicNow.indexOf('ownerGenderText: genderText(raw.ownerGender') >= 0
        && carpoolLogicNow.indexOf('ownerPhone: raw.ownerPhone') >= 0
        && carpoolLogicNow.indexOf("hint: '仅展示性别、昵称与手机号；点击头像可查看大图'") >= 0
        && carpoolLogicNow.indexOf("{ key: '性别', value: post.ownerGenderText") >= 0
        && carpoolLogicNow.indexOf("{ key: '性别', value: item.genderText") >= 0
        && carpoolLogicNow.indexOf("{ key: '昵称', value: item.fullNickname") >= 0
        && carpoolLogicNow.indexOf("{ key: '手机号', value: item.phone || item.contact") >= 0
        && carpoolWxmlNow.indexOf('class="roster-phone"') >= 0
        && carpoolWxmlNow.indexOf('wx:if="{{isAdmin}}">查看详情 ›') >= 0
        && carpoolWxmlNow.indexOf('查看资料 ›') >= 0
        && carpoolWxmlNow.split('catchtap="onPreviewAvatar"').length === 2,
        'carpool avatar popup: admin sees full profile, formal users see gender/nickname/phone only');

    // 违规举报与账户封禁（微信 UGC 第 2 点：及时处理违规内容/账户）。
    const apiNow = fs.readFileSync(path.join(root, 'utils/api.js'), 'utf8');
    const adminLogicReport = fs.readFileSync(path.join(root, 'pages/admin/admin.js'), 'utf8');
    const adminViewReport = fs.readFileSync(path.join(root, 'pages/admin/admin.wxml'), 'utf8');
    const reportCompJs = fs.readFileSync(path.join(root, 'components/report-dialog/report-dialog.js'), 'utf8');
    const reportCompView = fs.readFileSync(path.join(root, 'components/report-dialog/report-dialog.wxml'), 'utf8');
    check(apiNow.indexOf('submitReport') >= 0 && apiNow.indexOf('listReports') >= 0
        && apiNow.indexOf('handleReport') >= 0 && apiNow.indexOf('/api/reports') >= 0,
        'api 暴露举报提交/查询/处理方法');
    check(apiNow.indexOf('deactivateMember') >= 0 && apiNow.indexOf('reactivateMember') >= 0
        && apiNow.indexOf('/api/members/deactivate/') >= 0 && apiNow.indexOf('/api/members/reactivate/') >= 0,
        'api 暴露账户停用/解封方法');
    check(reportCompJs.indexOf('REASONS') >= 0 && reportCompJs.indexOf('api.submitReport') >= 0
        && reportCompView.indexOf('report-detail') >= 0 && reportCompView.indexOf('提交举报') >= 0,
        '举报弹窗组件含原因选择与说明输入并提交');
    ['carpool-detail', 'trip-detail', 'gear-detail', 'coach-detail'].forEach(page => {
        const view = fs.readFileSync(path.join(root, `pages/${page}/${page}.wxml`), 'utf8');
        const logic = fs.readFileSync(path.join(root, `pages/${page}/${page}.js`), 'utf8');
        const cfg = fs.readFileSync(path.join(root, `pages/${page}/${page}.json`), 'utf8');
        check(view.indexOf('onOpenReport') >= 0 && view.indexOf('report-dialog') >= 0
            && cfg.indexOf('report-dialog') >= 0 && logic.indexOf('onReportSubmitted') >= 0,
            `${page} 详情页含举报入口与弹窗接线`);
    });
    check(adminLogicReport.indexOf("tab === 'reports'") >= 0 && adminLogicReport.indexOf('api.listReports') >= 0
        && adminLogicReport.indexOf('REPORT_FILTERS') >= 0,
        '审核中心含举报页签与状态筛选');
    check(adminLogicReport.indexOf('onDeactivate') >= 0 && adminLogicReport.indexOf('onReactivate') >= 0
        && adminLogicReport.indexOf('api.deactivateMember') >= 0 && adminLogicReport.indexOf('api.reactivateMember') >= 0,
        '审核中心含账户停用/解封处理');
    check(adminLogicReport.indexOf('onHandleReport') >= 0 && adminLogicReport.indexOf("api.handleReport") >= 0,
        '审核中心含举报处理（忽略/成立/下架）');
    check(adminViewReport.indexOf('违规举报') >= 0 && adminViewReport.indexOf('bindtap="onTab"') >= 0
        && adminViewReport.indexOf('bindtap="onDeactivate"') >= 0
        && adminViewReport.indexOf('bindtap="onReactivate"') >= 0
        && adminViewReport.indexOf('bindtap="onHandleReport"') >= 0,
        '审核中心 WXML 渲染举报页签与处置按钮');

    // —— 退款：会员申请 → 管理员审核 → 通过后原路退回 ——
    const apiSrcRefund = fs.readFileSync(path.join(root, 'utils/api.js'), 'utf8');
    const paymentSrcRefund = fs.readFileSync(path.join(root, 'utils/payment.js'), 'utf8');
    const recordsViewRefund = fs.readFileSync(path.join(root, 'pages/my-records/my-records.wxml'), 'utf8');
    const recordsLogicRefund = fs.readFileSync(path.join(root, 'pages/my-records/my-records.js'), 'utf8');
    check(apiSrcRefund.indexOf('async function refundApply') >= 0
        && apiSrcRefund.indexOf('async function refundCancel') >= 0
        && apiSrcRefund.indexOf('async function refundMine') >= 0
        && apiSrcRefund.indexOf("'/api/refund/apply'") >= 0
        && apiSrcRefund.indexOf("'/api/refund/cancel'") >= 0,
        'api 暴露退款申请/撤销/查询接口');
    check(paymentSrcRefund.indexOf('REFUND_STATUS') >= 0
        && paymentSrcRefund.indexOf("requesting: { label: '退款审核中'") >= 0
        && paymentSrcRefund.indexOf("refunded: { label: '已退款'") >= 0
        && paymentSrcRefund.indexOf('function refundStatusLabel') >= 0,
        'payment 定义退款状态标签（审核中/已退款/驳回/失败）');
    check(recordsLogicRefund.indexOf('payment.refundStatusLabel') >= 0
        && recordsLogicRefund.indexOf('onOpenRefund') >= 0
        && recordsLogicRefund.indexOf('onSubmitRefund') >= 0
        && recordsLogicRefund.indexOf('api.refundApply') >= 0
        && recordsLogicRefund.indexOf('onCancelRefund') >= 0
        && recordsLogicRefund.indexOf("['none', 'rejected', 'failed'].indexOf(item.refundStatus) >= 0") >= 0,
        '我的记录：已支付订单可申请/撤销退款，审核中不重复申请');
    check(recordsViewRefund.indexOf('bindtap="onOpenRefund"') >= 0
        && recordsViewRefund.indexOf('bindtap="onCancelRefund"') >= 0
        && recordsViewRefund.indexOf('{{item.refundText}}') >= 0
        && recordsViewRefund.indexOf('{{refundOrder}}') >= 0
        && recordsViewRefund.indexOf('bindtap="onSubmitRefund"') >= 0,
        '我的记录 WXML：退款状态/申请撤销按钮/退款弹窗齐全');
    check(recordsLogicRefund.indexOf('item.showRefund = isOrderView && isManage && item.isPaid') >= 0
        && recordsLogicRefund.indexOf('item.showCancelRefund = isOrderView && isManage') >= 0,
        '退款入口只在订单管理 tab（isManage）显示');
    check(recordsLogicRefund.indexOf('item.showCancelAttend = isOrderView && this.data.tab === \'roster\'') >= 0
        && recordsLogicRefund.indexOf('onCancelAttend(event)') >= 0
        && recordsLogicRefund.indexOf('请先到「订单管理」申请退款') >= 0
        && recordsLogicRefund.indexOf("url: '/pages/my-records/my-records?tab=orders'") >= 0,
        '参与记录：取消参加按钮 + 已支付引导先退款');
    check(recordsViewRefund.indexOf('bindtap="onCancelAttend"') >= 0
        && recordsViewRefund.indexOf('>取消参加</button>') >= 0,
        '我的记录 WXML：取消参加按钮');

    // —— 小程序审核中心退款管理：管理员可在小程序通过退款 ——
    const adminLogicRefund = fs.readFileSync(path.join(root, 'pages/admin/admin.js'), 'utf8');
    const adminViewRefund = fs.readFileSync(path.join(root, 'pages/admin/admin.wxml'), 'utf8');
    check(apiSrcRefund.indexOf('async function refundApplications') >= 0
        && apiSrcRefund.indexOf('async function refundReview') >= 0
        && apiSrcRefund.indexOf('async function refundQuery') >= 0
        && apiSrcRefund.indexOf('async function refundReadiness') >= 0
        && apiSrcRefund.indexOf("'/api/refund/review'") >= 0,
        'api 暴露管理员退款列表/审核/查询/就绪接口');
    check(adminViewRefund.indexOf('data-value="refunds"') >= 0
        && adminViewRefund.indexOf('退款管理') >= 0
        && adminLogicRefund.indexOf('if (tab === \'refunds\') return this.loadRefunds(status)') >= 0
        && adminLogicRefund.indexOf('async loadRefunds(status)') >= 0,
        '审核中心：退款管理页签 + 退款申请列表');
    check(adminLogicRefund.indexOf('api.refundReview(order.id, \'approve\', amount') >= 0
        && adminLogicRefund.indexOf('api.refundReview(id, \'reject\'') >= 0
        && adminLogicRefund.indexOf('api.refundQuery(id)') >= 0
        && adminLogicRefund.indexOf('refundReady') >= 0,
        '审核中心：通过退款/驳回/查询 + 就绪校验');
    check(adminViewRefund.indexOf('bindtap="onOpenRefundReview"') >= 0
        && adminViewRefund.indexOf('bindtap="onRejectRefund"') >= 0
        && adminViewRefund.indexOf('bindtap="onQueryRefund"') >= 0
        && adminViewRefund.indexOf('bindtap="onApproveRefund"') >= 0
        && adminViewRefund.indexOf('{{refundOrder}}') >= 0,
        '审核中心 WXML：退款审核按钮 + 弹窗');
    const adminStyleRefund = fs.readFileSync(path.join(root, 'pages/admin/admin.wxss'), 'utf8');
    check(adminViewRefund.indexOf('class="filters filters-primary"') >= 0
        && adminStyleRefund.indexOf('.filters-primary .filter-on') >= 0
        && adminStyleRefund.indexOf('font-weight: 600') >= 0
        && adminStyleRefund.indexOf('box-shadow: 0 4rpx 12rpx rgba(61, 120, 168, 0.28)') >= 0,
        '审核中心主分类栏：独立样式与下方状态筛选拉开层级');
    check(adminStyleRefund.indexOf('flex-wrap: nowrap') >= 0
        && adminStyleRefund.indexOf('.filters-primary .filter-item:last-child') >= 0,
        '审核中心主分类栏：四个页签等分强制一行不换行');
    check(adminLogicRefund.indexOf('raw.out_refund_no_0 || raw.out_refund_no') >= 0
        && adminLogicRefund.indexOf('raw.refund_id_0 || raw.refund_id') >= 0
        && adminLogicRefund.indexOf('商户退款单号') >= 0,
        '退款状态弹窗：兼容 v2 的 _0 后缀单号字段');
    check(adminLogicRefund.indexOf('const WX_REFUND_STATUS_LABEL') >= 0
        && adminLogicRefund.indexOf("SUCCESS: '退款成功'") >= 0
        && adminLogicRefund.indexOf('WX_REFUND_STATUS_LABEL[d.status]') >= 0,
        '退款状态弹窗：微信原始状态码转中文显示');

    // 报名截止：精确到分钟；旧纯日期视为当天 23:59 截止；到达截止时间点即截止。
    check(typeof ui.isSignupClosed === 'function'
        && typeof ui.nowDateTime === 'function'
        && ui.isSignupClosed('') === false
        && ui.isSignupClosed(null) === false
        && ui.isSignupClosed('2000-01-01') === true
        && ui.isSignupClosed('2099-12-31 23:59') === false
        && ui.isSignupClosed('2099-12-31') === false
        && ui.isSignupClosed(ui.today()) === false
        && ui.isSignupClosed('2000-01-01 23:59') === true
        && ui.isSignupClosed('2099-12-31 00:00') === false,
        '报名截止判定：精确到分钟，旧纯日期按当天 23:59，到达时刻即截止');
    const tripEditViewSignup = fs.readFileSync(path.join(root, 'pages/trip-edit/trip-edit.wxml'), 'utf8');
    const activityListViewSignup = fs.readFileSync(path.join(root, 'pages/activity-list/activity-list.wxml'), 'utf8');
    const activityListLogicSignup = fs.readFileSync(path.join(root, 'pages/activity-list/activity-list.js'), 'utf8');
    const tripDetailViewSignup = fs.readFileSync(path.join(root, 'pages/trip-detail/trip-detail.wxml'), 'utf8');
    const tripDetailLogicSignup = fs.readFileSync(path.join(root, 'pages/trip-detail/trip-detail.js'), 'utf8');
    const appStyleSignup = fs.readFileSync(path.join(root, 'app.wxss'), 'utf8');
    const tripEditLogicDeadline = fs.readFileSync(path.join(root, 'pages/trip-edit/trip-edit.js'), 'utf8');
    check(tripEditViewSignup.indexOf('bindchange="onDeadlineDate"') >= 0
        && tripEditViewSignup.indexOf('bindchange="onDeadlineTime"') >= 0
        && tripEditViewSignup.indexOf('mode="time" value="{{deadlineTime}}"') >= 0
        && tripEditViewSignup.indexOf('报名截止') >= 0
        && tripEditLogicDeadline.indexOf("deadline: ui.joinDateTime(data.deadlineDate, data.deadlineTime)") >= 0,
        '编辑页：报名截止拆为日期+时间两个 picker，提交拼成 YYYY-MM-DD HH:mm');
    check(activityListLogicSignup.indexOf('const signupClosed = ui.isSignupClosed(row.deadline)') >= 0
        && activityListLogicSignup.indexOf("statusText: signupClosed ? '已截止'") >= 0
        && activityListViewSignup.indexOf('class="signup-closed-stamp"') >= 0
        && activityListViewSignup.indexOf('{{item.signupClosed}}') >= 0
        && activityListViewSignup.indexOf('<text>已截止</text><text>报名</text>') >= 0,
        '活动列表卡片：到期时右上角显示「已截止报名」水印');
    check(tripDetailLogicSignup.indexOf('const signupClosed = ui.isSignupClosed(raw.deadline)') >= 0
        && tripDetailLogicSignup.indexOf("statusText: signupClosed ? '已截止'") >= 0
        && tripDetailViewSignup.indexOf('class="signup-closed-stamp"') >= 0
        && tripDetailViewSignup.indexOf('{{trip.signupClosed}}') >= 0
        && tripDetailViewSignup.indexOf('<text>已截止</text><text>报名</text>') >= 0,
        '活动详情页：到期时右上角显示「已截止报名」水印');
    check(appStyleSignup.indexOf('.card-stampable { position: relative') >= 0
        && appStyleSignup.indexOf('.card-stampable .card-head { padding-right: 96rpx; }') >= 0
        && appStyleSignup.indexOf('.signup-closed-stamp') >= 0
        && appStyleSignup.indexOf('border-radius: 50%') >= 0
        && appStyleSignup.indexOf('background: rgba(108, 117, 125, 0.55)') >= 0
        && appStyleSignup.indexOf('pointer-events: none') >= 0
        && appStyleSignup.indexOf('transform: rotate(-12deg)') >= 0,
        '水印样式：灰色半透明圆形印章，状态标签左移让位不遮挡，不拦截点击');
    const closedGuardCount = tripDetailLogicSignup.split('if (this.data.trip && this.data.trip.signupClosed)').length - 1;
    check(tripDetailViewSignup.indexOf('wx:if="{{trip.signupClosed}}" disabled>报名已截止') >= 0
        && closedGuardCount >= 2,
        '报名截止门禁：过期活动底部按钮禁用，提交与风险确认双重拦截');
    // 同行招募截止：出发日期已过或拼满人数，列表/详情印章与状态标签同口径，加入按钮禁用。
    const carpoolClosedUtil = fs.readFileSync(path.join(root, 'utils/ui.js'), 'utf8');
    const homeJsCarpool = fs.readFileSync(path.join(root, 'pages/index/index.js'), 'utf8');
    const homeViewCarpool = fs.readFileSync(path.join(root, 'pages/index/index.wxml'), 'utf8');
    const carpoolCloseJs = fs.readFileSync(path.join(root, 'pages/carpool-detail/carpool-detail.js'), 'utf8');
    const carpoolCloseView = fs.readFileSync(path.join(root, 'pages/carpool-detail/carpool-detail.wxml'), 'utf8');
    check(carpoolClosedUtil.indexOf('function isCarpoolClosed(departTime, enrolled, seats)') >= 0
        && carpoolClosedUtil.indexOf('isCarpoolClosed,') >= 0
        && typeof ui.isCarpoolClosed === 'function'
        && ui.isCarpoolClosed('2020-01-01 08:00', 1, 2) === true
        && ui.isCarpoolClosed('2099-01-01 08:00', 2, 2) === true
        && ui.isCarpoolClosed('2099-01-01 08:00', 1, 2) === false,
        '同行招募截止判定：出发日期已过或拼满人数即截止，未截止仍可加入');
    check(homeJsCarpool.indexOf('const signupClosed = ui.isCarpoolClosed(row.depart_time, row.enrolled, row.seats)') >= 0
        && homeViewCarpool.indexOf('class="card card-stampable" wx:for="{{list}}"') >= 0
        && homeViewCarpool.indexOf('wx:if="{{item.signupClosed}}"') >= 0,
        '同行招募列表：截止时盖「已截止报名」印章，状态标签同步灰色已截止');
    check(carpoolCloseJs.indexOf('const signupClosed = ui.isCarpoolClosed(raw.depart_time, raw.enrolled, raw.seats)') >= 0
        && carpoolCloseJs.indexOf("this.data.post.signupClosed") >= 0
        && carpoolCloseView.indexOf('wx:if="{{post.signupClosed}}" disabled>报名已截止') >= 0
        && carpoolCloseView.indexOf('wx:if="{{post.signupClosed}}"') >= 0,
        '同行招募详情：截止时印章+状态统一，加入按钮禁用且 onJoin 二次拦截');

    // 二手装备详情发布者：头像+昵称实时关联会员档案，仅管理员可点击查看完整资料。
    const gearDetailJs = fs.readFileSync(path.join(root, 'pages/gear-detail/gear-detail.js'), 'utf8');
    const gearDetailView = fs.readFileSync(path.join(root, 'pages/gear-detail/gear-detail.wxml'), 'utf8');
    const gearOwnerStyle = fs.readFileSync(path.join(root, 'app.wxss'), 'utf8');
    check(gearDetailJs.indexOf("const avatarUtil = require('../../utils/avatar')") >= 0
        && gearDetailJs.indexOf('const ownerName = raw.ownerDisplayName || raw.owner_name') >= 0
        && gearDetailJs.indexOf('const ownerAvatar = await avatarUtil.resolve(raw.ownerAvatar, ownerName)') >= 0
        && gearDetailJs.indexOf('ownerFrameClass: avatarUtil.frameClass(raw.ownerFrame)') >= 0
        && gearDetailView.indexOf('avatar-frame owner-frame {{gear.ownerFrameClass}}') >= 0
        && gearDetailView.indexOf('{{gear.ownerPhotoUrl}}') >= 0
        && gearDetailView.indexOf('{{gear.ownerText}}') >= 0,
        '二手装备发布者：展示会员实时头像、头像框与昵称，不再只显示默认「雪友」');
    check(gearDetailJs.indexOf('async onOpenOwner()') >= 0
        && gearDetailJs.indexOf('if (!this.data.isAdmin || !this.data.gear) return;') >= 0
        && gearDetailJs.indexOf("api.list('members'") >= 0
        && gearDetailJs.indexOf('idCard: profile.normalizeIdCard(member.id_card_no)') >= 0
        && gearDetailView.indexOf('wx:if="{{isAdmin}}">查看详情 ›') >= 0
        && gearDetailView.indexOf('发布者信息') >= 0
        && gearOwnerStyle.indexOf('.owner-frame {') >= 0,
        '二手装备发布者详情：仅管理员可点击查看完整会员资料，普通会员无入口且接口兜底');
    check(gearDetailJs.indexOf('const signed = await api.signedUrlsWithThumb(paths)') >= 0
        && gearDetailJs.indexOf('const previewUrls = signed.map(s => s.hd || s.url).filter(Boolean)') >= 0
        && gearDetailJs.indexOf('onPreviewImage(event)') >= 0
        && gearDetailJs.indexOf('ui.previewImages(urls, index)') >= 0
        && gearDetailView.indexOf('data-index="{{index}}" bindtap="onPreviewImage"') >= 0
        && gearDetailView.indexOf('class="gear-image-hint"') >= 0
        && gearOwnerStyle.indexOf('.gear-image-hint {') >= 0,
        '二手装备图片：点击打开全屏大图预览，轮播用缩略图、点开用高清图');
    const uiSrc = fs.readFileSync(path.join(root, 'utils/ui.js'), 'utf8');
    const previewGearsJs = fs.readFileSync(path.join(root, 'pages/gears/gears.js'), 'utf8');
    const previewGearsView = fs.readFileSync(path.join(root, 'pages/gears/gears.wxml'), 'utf8');
    const previewMapsJs = fs.readFileSync(path.join(root, 'pages/ski-maps/ski-maps.js'), 'utf8');
    const previewMapsView = fs.readFileSync(path.join(root, 'pages/ski-maps/ski-maps.wxml'), 'utf8');
    const previewEditJs = fs.readFileSync(path.join(root, 'pages/gear-edit/gear-edit.js'), 'utf8');
    const previewEditView = fs.readFileSync(path.join(root, 'pages/gear-edit/gear-edit.wxml'), 'utf8');
    check(uiSrc.indexOf('function previewImages(urls, index)') >= 0
        && uiSrc.indexOf('wx.previewImage({ current: list[i], urls: list })') >= 0
        && previewGearsJs.indexOf('const signed = await api.signedUrlsWithThumb(paths)') >= 0
        && previewGearsJs.indexOf('ui.previewImages(this.data.all[i].previewUrls, 0)') >= 0
        && previewGearsView.indexOf('catchtap="onPreviewImage"') >= 0
        && previewMapsJs.indexOf('row.previewUrls = items.map(s => s.hd || s.url)') >= 0
        && previewMapsJs.indexOf('ui.previewImages(resorts[i].previewUrls, 0)') >= 0
        && previewMapsView.indexOf('catchtap="onPreviewImage"') >= 0
        && previewEditJs.indexOf('ui.previewImages(urls, Number(event.currentTarget.dataset.index) || 0)') >= 0
        && previewEditView.indexOf('catchtap="onPreviewImage"') >= 0
        && gearOwnerStyle.indexOf('.gear-cover-hint {') >= 0,
        '全站内容图片：装备列表、雪场列表与编辑页缩略图均可点击打开全屏大图，且不触发卡片跳转');

    // 全模块发布者头像 + 昵称：统一 avatarUtil.publisher，覆盖首页同行招募卡片、详情、活动列表、活动详情。
    const avatarMod = fs.readFileSync(path.join(root, 'utils/avatar.js'), 'utf8');
    const homeJsOwner = fs.readFileSync(path.join(root, 'pages/index/index.js'), 'utf8');
    const homeViewOwner = fs.readFileSync(path.join(root, 'pages/index/index.wxml'), 'utf8');
    const carpoolJsOwner = fs.readFileSync(path.join(root, 'pages/carpool-detail/carpool-detail.js'), 'utf8');
    const carpoolViewOwner = fs.readFileSync(path.join(root, 'pages/carpool-detail/carpool-detail.wxml'), 'utf8');
    const activityJsOwner = fs.readFileSync(path.join(root, 'pages/activity-list/activity-list.js'), 'utf8');
    const activityViewOwner = fs.readFileSync(path.join(root, 'pages/activity-list/activity-list.wxml'), 'utf8');
    check(typeof avatarUtil.publisher === 'function'
        && avatarMod.indexOf('async function publisher(row)') >= 0
        && avatarMod.indexOf('source.ownerDisplayName || source.owner_name') >= 0
        && avatarMod.indexOf('frameClass: frameClass(source.ownerFrame)') >= 0,
        '发布者解析工具：统一按会员实时字段产出头像、昵称与头像框');
    check(homeJsOwner.indexOf('const owner = await avatarUtil.publisher(row)') >= 0
        && homeJsOwner.indexOf('ownerPhotoUrl: owner.photoUrl') >= 0
        && homeViewOwner.indexOf('avatar-frame card-owner-frame {{item.ownerFrameClass}}') >= 0
        && homeViewOwner.indexOf('{{item.ownerGlyph}}') >= 0
        && homeViewOwner.indexOf('{{item.ownerText}}') >= 0,
        '同行招募列表卡片：发布者显示实时头像与昵称');
    check(carpoolJsOwner.indexOf('const owner = await avatarUtil.publisher(raw)') >= 0
        && carpoolJsOwner.indexOf('ownerFrameClass: owner.frameClass') >= 0
        && carpoolViewOwner.indexOf('avatar-frame card-owner-frame {{post.ownerFrameClass}}') >= 0
        && carpoolViewOwner.indexOf('{{post.ownerText}} 发起') >= 0,
        '同行招募详情：发起人显示实时头像与昵称');
    check(activityJsOwner.indexOf('const owner = await avatarUtil.publisher(row)') >= 0
        && activityJsOwner.indexOf('ownerPhotoUrl: owner.photoUrl') >= 0
        && activityViewOwner.indexOf('avatar-frame card-owner-frame {{item.ownerFrameClass}}') >= 0
        && activityViewOwner.indexOf('{{item.ownerText}}') >= 0
        && tripDetailLogicSignup.indexOf('const owner = await avatarUtil.publisher(raw)') >= 0
        && tripDetailViewSignup.indexOf('avatar-frame card-owner-frame {{trip.ownerFrameClass}}') >= 0
        && tripDetailViewSignup.indexOf('{{trip.ownerText}} 发布') >= 0,
        '活动列表卡片与活动详情：发布者均显示实时头像与昵称');
    check(gearOwnerStyle.indexOf('.owner-inline {') >= 0
        && gearOwnerStyle.indexOf('.card-owner-frame {') >= 0
        && gearOwnerStyle.indexOf('.card-owner-avatar {') >= 0,
        '发布者样式：卡片底部头像与昵称同行展示');

    // 全站转发：app.js 启动时劫持全局 Page，为所有页面注入默认分享回调；门禁逻辑完全不动。
    // 分享逻辑内联在 app.js，不依赖新增独立模块（规避开发者工具未索引新文件导致的 module is not defined）。
    const registeredPages = [];
    const savedPage = global.Page;
    const savedApp = global.App;
    global.Page = function (config) { registeredPages.push(config); };
    global.App = function () {};
    require('../app');
    const appManifest = JSON.parse(fs.readFileSync(path.join(root, 'app.json'), 'utf8'));
    for (let i = 0; i < appManifest.pages.length; i++) Page({});
    check(registeredPages.length === appManifest.pages.length
        && registeredPages.every(c => typeof c.onShareAppMessage === 'function')
        && registeredPages.every(c => typeof c.onShareTimeline === 'function'),
        '全站转发：app.json 全部 ' + appManifest.pages.length + ' 个页面均注入好友转发与朋友圈分享');
    const sampleShare = registeredPages[0].onShareAppMessage.call({
        route: 'pages/trip-detail/trip-detail',
        options: { id: 2001 },
        data: { trip: { title: '崇礼开板' } },
    });
    check(sampleShare.title.indexOf('崇礼开板') >= 0
        && sampleShare.path === '/pages/trip-detail/trip-detail?id=2001',
        '转发内容：详情页带标题与 id 直达路径');
    const resortShare = registeredPages[0].onShareAppMessage.call({
        route: 'pages/ski-map-detail/ski-map-detail',
        options: { id: 1 },
        data: { resort: { name: '将军山' } },
    });
    check(resortShare.title === '将军山 · 雪狸俱乐部'
        && resortShare.path === '/pages/ski-map-detail/ski-map-detail?id=1',
        '转发内容：雪场图详情取雪场名称作为标题');
    const listShare = registeredPages[0].onShareAppMessage.call({ route: 'pages/index/index', options: {}, data: {} });
    check(listShare.title === '雪狸俱乐部 · 同行招募、参团活动与二手雪具'
        && listShare.path === '/pages/index/index',
        '转发内容：无标题页面使用默认品牌标题与自身路径');
    const sampleTimeline = registeredPages[0].onShareTimeline.call({
        route: 'pages/trip-detail/trip-detail',
        options: { id: 2001 },
        data: { trip: { title: '崇礼开板' } },
    });
    check(sampleTimeline.title.indexOf('崇礼开板') >= 0 && sampleTimeline.query === 'id=2001',
        '朋友圈分享：标题与好友转发一致，query 只带路径参数');
    const listTimeline = registeredPages[0].onShareTimeline.call({ route: 'pages/index/index', options: {}, data: {} });
    check(listTimeline.title === '雪狸俱乐部 · 同行招募、参团活动与二手雪具' && listTimeline.query === '',
        '朋友圈分享：无参数页面使用默认品牌标题与空 query');
    Page({ onShareAppMessage: function () { return { title: '自定义' }; },
        onShareTimeline: function () { return { title: '自定义朋友圈' }; } });
    check(registeredPages[registeredPages.length - 1].onShareAppMessage().title === '自定义'
        && registeredPages[registeredPages.length - 1].onShareTimeline().title === '自定义朋友圈',
        '转发内容：页面自定义 onShareAppMessage / onShareTimeline 均不被覆盖');
    // 教练简介图片：编辑页选图压缩上传与删除预览，详情页展示并支持点开大图。
    const bioCoachEditJs = fs.readFileSync(path.join(root, 'pages/coach-edit/coach-edit.js'), 'utf8');
    const bioCoachEditView = fs.readFileSync(path.join(root, 'pages/coach-edit/coach-edit.wxml'), 'utf8');
    const bioCoachDetailJs = fs.readFileSync(path.join(root, 'pages/coach-detail/coach-detail.js'), 'utf8');
    const bioCoachDetailView = fs.readFileSync(path.join(root, 'pages/coach-detail/coach-detail.wxml'), 'utf8');
    const bioImageUtilSrc = fs.readFileSync(path.join(root, 'utils/image.js'), 'utf8');
    check(bioImageUtilSrc.indexOf('function chooseImages(count)') >= 0
        && bioCoachEditJs.indexOf('utils/image') >= 0
        && bioCoachEditJs.indexOf('async onChooseBioImage()') >= 0
        && bioCoachEditJs.indexOf('bio_images: ui.stringifyImages(bioPaths)') >= 0
        && bioCoachEditJs.indexOf('onRemoveBioImage(event)') >= 0
        && bioCoachEditView.indexOf('bindtap="onChooseBioImage"') >= 0
        && bioCoachEditView.indexOf('catchtap="onPreviewBioImage"') >= 0
        && bioCoachDetailJs.indexOf('const bioPaths = ui.parseImages(raw.bio_images)') >= 0
        && bioCoachDetailJs.indexOf('ui.previewImages(this.data.bioPreviewUrls') >= 0
        && bioCoachDetailView.indexOf('catchtap="onPreviewBioImage"') >= 0,
        '教练简介图片：编辑页支持选图压缩上传与删除预览，详情页展示并可点开大图');

    const tripDetailEditJs = fs.readFileSync(path.join(root, 'pages/trip-edit/trip-edit.js'), 'utf8');
    const tripDetailEditView = fs.readFileSync(path.join(root, 'pages/trip-edit/trip-edit.wxml'), 'utf8');
    const tripDetailPageJs = fs.readFileSync(path.join(root, 'pages/trip-detail/trip-detail.js'), 'utf8');
    const tripDetailPageView = fs.readFileSync(path.join(root, 'pages/trip-detail/trip-detail.wxml'), 'utf8');
    const activityListView = fs.readFileSync(path.join(root, 'pages/activity-list/activity-list.wxml'), 'utf8');
    const activityListJs = fs.readFileSync(path.join(root, 'pages/activity-list/activity-list.js'), 'utf8');
    check(tripDetailEditJs.indexOf('detail_images: ui.stringifyImages(detailPaths)') >= 0
        && tripDetailEditJs.indexOf('api.uploadImages(pendingImages.map(item => item.tempPath))') >= 0
        && tripDetailEditJs.indexOf('async onChooseDetailImage()') >= 0
        && tripDetailEditJs.indexOf('onRemoveDetailImage(event)') >= 0
        && tripDetailEditView.indexOf('bindinput="onDetailInput"') >= 0
        && tripDetailEditView.indexOf('bindtap="onChooseDetailImage"') >= 0
        && tripDetailEditView.indexOf('catchtap="onPreviewDetailImage"') >= 0
        && tripDetailPageJs.indexOf('ui.parseImages(raw.detail_images)') >= 0
        && tripDetailPageJs.indexOf('ui.previewImages(this.data.detailPreviewUrls') >= 0
        && tripDetailPageView.indexOf('catchtap="onPreviewDetailImage"') >= 0
        && activityListJs.indexOf('ui.parseImages(row.detail_images)[0]') >= 0
        && activityListJs.indexOf('coverUrl: cover ? (cover.thumb || cover.hd || cover.url)') >= 0
        && activityListView.indexOf('catchtap="onPreviewImage"') >= 0
        && gearOwnerStyle.indexOf('.activity-cover-wrap {') >= 0,
        '活动详情与图片：费用与行程下可填活动详情并上传图片，详情页展示预览，活动标签页显示第一张封面');

    const appSrcAvatar = fs.readFileSync(path.join(root, 'app.js'), 'utf8');
    const gearLogicAvatar = fs.readFileSync(path.join(root, 'pages/gear-detail/gear-detail.js'), 'utf8');
    const tripLogicAvatar = fs.readFileSync(path.join(root, 'pages/trip-detail/trip-detail.js'), 'utf8');
    const avatarViews = fs.readdirSync(path.join(root, 'pages')).reduce((acc, dir) => {
        const file = path.join(root, 'pages', dir, dir + '.wxml');
        if (fs.existsSync(file)) acc.push(fs.readFileSync(file, 'utf8'));
        return acc;
    }, []);
    const avatarLines = avatarViews.join('\n').split('\n').filter(line => line.indexOf('class="avatar-photo"') >= 0);
    const uncoveredAvatars = avatarLines.filter(line => line.indexOf('catchtap="onPreviewAvatar"') < 0
        && line.indexOf('catchtap="onOwnerAvatarTap"') < 0
        && line.indexOf('catchtap="onMineAvatarTap"') < 0);
    check(appSrcAvatar.indexOf('async function previewAvatar(url)') >= 0
        && appSrcAvatar.indexOf('config.onPreviewAvatar = function (event)') >= 0
        && appSrcAvatar.indexOf('api.signedUrlsWithThumb([name])') >= 0
        && appSrcAvatar.indexOf('wx.previewImage({ current: full, urls: [full] })') >= 0
        && gearLogicAvatar.indexOf('onOwnerAvatarTap(event)') >= 0
        && tripLogicAvatar.indexOf('this.onPreviewAvatar({ currentTarget: { dataset: { url: item.photoUrl } } })') >= 0
        && uncoveredAvatars.length === 4
        && uncoveredAvatars.every(line => line.indexOf('wx:elif="{{item.photoUrl}}"') >= 0
            || line.indexOf('wx:if="{{item.photoUrl}}" class="avatar-photo"') >= 0
            || line.indexOf('src="{{item.image}}"') >= 0
            || line.indexOf('src="{{post.ownerPhotoUrl}}"') >= 0),
        '全站头像点击大图：全局注入预览并优先高清档，管理员保留实名资料弹窗、资料页头像可放大');

    const carpoolPublisherLogic = fs.readFileSync(path.join(root, 'pages/carpool-detail/carpool-detail.js'), 'utf8');
    const carpoolPublisherView = fs.readFileSync(path.join(root, 'pages/carpool-detail/carpool-detail.wxml'), 'utf8');
    check(carpoolPublisherView.indexOf('class="owner-inline owner-inline-tappable" catchtap="onOwnerTap"') >= 0
        && carpoolPublisherView.indexOf('wx:if="{{isAdmin}}">查看详情 ›') >= 0
        && carpoolPublisherView.indexOf('wx:else>查看资料 ›') >= 0
        && carpoolPublisherView.indexOf('data-url="{{detailPerson.avatarPhotoUrl}}" catchtap="onPreviewAvatar"') >= 0
        && carpoolPublisherLogic.indexOf('onOwnerTap() {') >= 0
        && carpoolPublisherLogic.indexOf('async onOpenOwner()') >= 0
        && carpoolPublisherLogic.indexOf("filters: [{ column: 'owner_id', method: 'eq', value: post.owner_id }]") >= 0
        && carpoolPublisherLogic.indexOf('lines: person.detailLines(fullPerson, true)') >= 0
        && carpoolPublisherLogic.indexOf("{ key: '性别', value: post.ownerGenderText") >= 0
        && carpoolPublisherLogic.indexOf("{ key: '昵称', value: nickname") >= 0
        && carpoolPublisherLogic.indexOf("{ key: '手机号', value: post.ownerPhone") >= 0,
        '同行招募发布者点击：管理员查看全部会员资料，正式用户只看性别/昵称/手机号，资料弹窗内点头像放大');

    const avatarFrameStyle = fs.readFileSync(path.join(root, 'app.wxss'), 'utf8');
    const memberEditAvatarView = fs.readFileSync(path.join(root, 'pages/member-edit/member-edit.wxml'), 'utf8');
    check(avatarFrameStyle.indexOf('.avatar-frame::before {') >= 0
        && avatarFrameStyle.indexOf('.avatar-frame::after {') >= 0
        && (avatarFrameStyle.match(/\.avatar-frame::(?:before|after) \{[^}]*pointer-events: none;/g) || []).length === 2
        && memberEditAvatarView.indexOf('class="avatar-current" catchtap="onPreviewAvatar" data-url="{{avatarPhotoUrl}}"') >= 0,
        '我的头像：头像框伪元素不拦截点击，点击当前头像（含头像框）可查看自己上传的头像大图');

    const mineAvatarLogic = fs.readFileSync(path.join(root, 'pages/mine/mine.js'), 'utf8');
    const mineAvatarView = fs.readFileSync(path.join(root, 'pages/mine/mine.wxml'), 'utf8');
    check(mineAvatarView.indexOf('class="avatar-frame {{frameClass}}" catchtap="onMineAvatarTap"') >= 0
        && mineAvatarView.indexOf('class="avatar-photo" src="{{avatarPhotoUrl}}" catchtap="onMineAvatarTap"') >= 0
        && mineAvatarView.indexOf('<view class="profile-info">') >= 0
        && mineAvatarView.indexOf('class="profile-edit-btn" bindtap="onEditMember">个人资料</view>') >= 0
        && avatarFrameStyle.indexOf('.profile-edit-btn {') >= 0
        && mineAvatarLogic.indexOf('onMineAvatarTap() {') >= 0
        && mineAvatarLogic.indexOf('this.onPreviewAvatar({ currentTarget: { dataset: { url: this.data.avatarPhotoUrl } } })') >= 0
        && mineAvatarLogic.indexOf('this.onEditMember();') >= 0,
        '我的页点头像：已上传照片显示头像大图不再跳资料页，右上角「个人资料」按钮进入个人资料');

    // 返程时间不得早于出发时间：日期选择器限制、联动顺延/拒绝与提交校验。
    const tripEditTimeJs = fs.readFileSync(path.join(root, 'pages/trip-edit/trip-edit.js'), 'utf8');
    const tripEditTimeView = fs.readFileSync(path.join(root, 'pages/trip-edit/trip-edit.wxml'), 'utf8');
    const carpoolEditTimeJs = fs.readFileSync(path.join(root, 'pages/carpool-edit/carpool-edit.js'), 'utf8');
    const carpoolEditTimeView = fs.readFileSync(path.join(root, 'pages/carpool-edit/carpool-edit.wxml'), 'utf8');
    const baseTripTime = { departDate: '2026-12-26', departTime: '08:00', returnDate: '2026-12-27', returnTime: '18:00' };
    const sameDayTripTime = Object.assign({}, baseTripTime, { returnDate: '2026-12-26', returnTime: '09:00' });
    check(ui.isReturnBeforeDepart('2026-12-26', '18:00', '2026-12-26', '17:00')
        && !ui.isReturnBeforeDepart('2026-12-26', '08:00', '2026-12-26', '08:00')
        && ui.syncReturnPickers(baseTripTime, 'returnDate', '2026-12-25').patch === null
        && ui.syncReturnPickers(sameDayTripTime, 'returnTime', '07:00').patch === null
        && ui.syncReturnPickers(baseTripTime, 'departDate', '2026-12-28').patch.returnDate === '2026-12-28'
        && ui.syncReturnPickers(sameDayTripTime, 'departTime', '10:00').patch.returnTime === '10:00'
        && tripEditTimeView.indexOf('start="{{departDate}}"') >= 0
        && carpoolEditTimeView.indexOf('start="{{departDate}}"') >= 0
        && tripEditTimeJs.indexOf('ui.syncReturnPickers(this.data, field, value)') >= 0
        && carpoolEditTimeJs.indexOf('ui.syncReturnPickers(this.data, field, value)') >= 0
        && tripEditTimeJs.indexOf("this.setData({ error: '返程时间不能早于出发时间' })") >= 0
        && carpoolEditTimeJs.indexOf("this.setData({ error: '返程时间不能早于出发时间' })") >= 0,
        '活动/同行招募返程时间：日期选择器限制不早于出发，同日时间不可倒挂，改出发自动顺延且提交兜底');

    // 活动分模块置顶：入口页展示各分类置顶活动，分类列表置顶优先且管理员可一键设置/取消。
    const pinnedListJs = fs.readFileSync(path.join(root, 'pages/activity-list/activity-list.js'), 'utf8');
    const pinnedListView = fs.readFileSync(path.join(root, 'pages/activity-list/activity-list.wxml'), 'utf8');
    const pinnedListWxss = fs.readFileSync(path.join(root, 'pages/activity-list/activity-list.wxss'), 'utf8');
    const pinnedTripsJs = fs.readFileSync(path.join(root, 'pages/trips/trips.js'), 'utf8');
    const pinnedTripsView = fs.readFileSync(path.join(root, 'pages/trips/trips.wxml'), 'utf8');
    check(pinnedListJs.indexOf('isPinned: Number(row.pinned) === 1') >= 0
        && pinnedListJs.indexOf('list.sort((a, b) =>') >= 0
        && pinnedListJs.indexOf('async onTogglePin(event)') >= 0
        && pinnedListJs.indexOf("api.update('trip_activities', id, { pinned: next })") >= 0
        && pinnedListView.indexOf('class="pin-tag"') >= 0
        && pinnedListView.indexOf('catchtap="onTogglePin"') >= 0
        && pinnedListWxss.indexOf('.pin-action') >= 0,
        '活动分类列表：置顶排最前并显示置顶角标，管理员可设置/取消置顶');
    check(pinnedTripsJs.indexOf('async loadPinned()') >= 0
        && pinnedTripsJs.indexOf('Number(row.pinned) === 1') >= 0
        && pinnedTripsJs.indexOf('pinnedRows: groups') >= 0
        && pinnedTripsJs.indexOf('api.signedUrlsWithThumb(coverPaths)') >= 0
        && pinnedTripsJs.indexOf('ui.mapSignedUrls(coverPaths, coverSigned)') >= 0
        && pinnedTripsJs.indexOf('ui.isSignupClosed(row.deadline)') >= 0
        && pinnedTripsJs.indexOf('onPinnedGo(event)') >= 0
        && pinnedTripsView.indexOf('class="pinned-section"') >= 0
        && pinnedTripsView.indexOf('wx:for="{{pinnedRows}}"') >= 0
        && pinnedTripsView.indexOf('wx:for="{{group.activities}}"') >= 0
        && pinnedTripsView.indexOf('class="pinned-cover"') >= 0
        && pinnedTripsView.indexOf('bindtap="onPinnedGo"') >= 0,
        '活动入口页：分模块展示全部活动（含已结束）、置顶优先、显示封面图并可直达详情');

    // 教练价格单位统一为「小时」：列表、详情、编辑表单与校验提示口径一致。
    const coachListPriceTpl = fs.readFileSync(path.join(root, 'pages/coaches/coaches.wxml'), 'utf8');
    const coachDetailPriceTpl = fs.readFileSync(path.join(root, 'pages/coach-detail/coach-detail.wxml'), 'utf8');
    const coachEditPriceTpl = fs.readFileSync(path.join(root, 'pages/coach-edit/coach-edit.wxml'), 'utf8');
    const coachEditPriceJs = fs.readFileSync(path.join(root, 'pages/coach-edit/coach-edit.js'), 'utf8');
    check(coachListPriceTpl.indexOf('/ 小时') >= 0
        && coachDetailPriceTpl.indexOf('小时价格') >= 0
        && coachDetailPriceTpl.indexOf('/ 小时') >= 0
        && coachEditPriceTpl.indexOf('小时价（元）') >= 0
        && coachEditPriceJs.indexOf('请填写正确的小时价') >= 0,
        '教练价格单位统一为「小时」：列表、详情、编辑表单与校验提示一致');

    // 会员管理搜索：分类筛选与关键词叠加，支持昵称/姓名/手机号/编号/多关键词准确定位。
    const memberSearchJs = fs.readFileSync(path.join(root, 'pages/members/members.js'), 'utf8');
    const memberSearchView = fs.readFileSync(path.join(root, 'pages/members/members.wxml'), 'utf8');
    const memberSearchWxss = fs.readFileSync(path.join(root, 'app.wxss'), 'utf8');
    const sampleMembers = [
        {
            id: 12, name: 'BBBYZ🐯', phone: '13780762999', roleText: '正式会员',
            roleNameText: '正式会员 · 边钰昭', statusText: '正式会员',
            level: '初级 · 初上雪道', timeText: '2026-12-27 21:18',
            detail: { uid: 'oABC1234567890', wxName: 'BBBYZ🐯', realName: '边钰昭', idCard: '110101********1234' },
        },
        {
            id: 13, name: '雪友', phone: '未填写', roleText: '注册会员',
            roleNameText: '注册会员', statusText: '资料待完善',
            level: '初级 · 初上雪道', timeText: '2026-12-27 21:10',
            detail: { uid: 'oDEF9876543210', wxName: '雪友', realName: '未填写', idCard: '未填写' },
        },
    ];
    eq(ui.memberSearchTokens('  13780762999  ').length, 1, 'member search trims keyword');
    eq(ui.matchMemberKeyword(sampleMembers[0], ''), true, 'empty keyword matches all members');
    eq(ui.matchMemberKeyword(sampleMembers[0], '13780762999'), true, 'member search matches phone');
    eq(ui.matchMemberKeyword(sampleMembers[0], '边钰昭'), true, 'member search matches real name');
    eq(ui.matchMemberKeyword(sampleMembers[0], '#12'), true, 'member search matches member id');
    eq(ui.matchMemberKeyword(sampleMembers[0], 'oABC1234'), true, 'member search matches account uid');
    eq(ui.matchMemberKeyword(sampleMembers[0], 'bbbyz 13780762999'), true, 'member search AND-combines keywords case-insensitively');
    eq(ui.matchMemberKeyword(sampleMembers[1], '13780762999'), false, 'member search excludes non-matching members');
    check(memberSearchJs.indexOf("keyword: ''") >= 0
        && memberSearchJs.indexOf('hasKeyword: false') >= 0
        && memberSearchJs.indexOf('ui.memberSearchTokens(this.data.keyword)') >= 0
        && memberSearchJs.indexOf('ui.matchMemberKeyword(row, tokens)') >= 0
        && memberSearchJs.indexOf('onSearchInput(event)') >= 0
        && memberSearchJs.indexOf('onClearSearch()') >= 0
        && memberSearchView.indexOf('class="member-search"') >= 0
        && memberSearchView.indexOf('bindinput="onSearchInput"') >= 0
        && memberSearchView.indexOf('catchtap="onClearSearch"') >= 0
        && memberSearchView.indexOf('找到 {{list.length}} 位匹配用户') >= 0
        && memberSearchWxss.indexOf('.member-search-input') >= 0,
        '会员管理搜索框：按昵称/姓名/手机号/编号实时定位，支持清空与匹配计数');

    // 管理员免审直发：编辑页按服务端返回的 review_status 决定「已直接展示」或「提交审核」提示。
    const adminDirectCarpool = fs.readFileSync(path.join(root, 'pages/carpool-edit/carpool-edit.js'), 'utf8');
    const adminDirectGear = fs.readFileSync(path.join(root, 'pages/gear-edit/gear-edit.js'), 'utf8');
    const adminDirectCoach = fs.readFileSync(path.join(root, 'pages/coach-edit/coach-edit.js'), 'utf8');
    const adminDirectMine = fs.readFileSync(path.join(root, 'pages/mine/mine.js'), 'utf8');
    check(adminDirectCarpool.indexOf("result.data && result.data.review_status === 'approved'") >= 0
        && adminDirectCarpool.indexOf('发布成功，已直接展示') >= 0
        && adminDirectGear.indexOf("saved.data && saved.data.review_status === 'approved'") >= 0
        && adminDirectGear.indexOf('发布成功，已直接展示') >= 0
        && adminDirectCoach.indexOf("result.data && result.data.review_status === 'approved'") >= 0
        && adminDirectCoach.indexOf('发布成功，已直接展示') >= 0
        && adminDirectMine.indexOf('发布的内容无需审核直接展示') >= 0,
        '管理员免审直发：同行招募/装备/教练编辑页按审核状态提示直显，身份说明同步');

    // 活动封面错位修复：签名 URL 按路径查表，避免异步并发回调里自增游标导致图片串位。
    const activityListLogicCover = fs.readFileSync(path.join(root, 'pages/activity-list/activity-list.js'), 'utf8');
    const coverPaths = ['a.jpg', 'b.jpg', 'c.jpg'];
    const coverSigned = [
        { url: '/a', thumb: '/ta', hd: '/ha' },
        { url: '/b', thumb: '/tb', hd: '/hb' },
        { url: '/c', thumb: '/tc', hd: '/hc' },
    ];
    const coverMap = ui.mapSignedUrls(coverPaths, coverSigned);
    check(coverMap['a.jpg'].thumb === '/ta'
        && coverMap['b.jpg'].hd === '/hb'
        && coverMap['c.jpg'].url === '/c'
        && activityListLogicCover.indexOf('ui.mapSignedUrls(firstCoverPaths, coverSigned)') >= 0
        && activityListLogicCover.indexOf('coverMap[firstCover]') >= 0
        && activityListLogicCover.indexOf('coverCursor') < 0,
        '活动封面按路径映射签名 URL：消除异步并发完成顺序不定导致的图片串位');

    // 雪票分类：新建/编辑隐藏出发返程时间、出发/集合地点与出行方式，仅保留名额与报名截止。
    const ticketEditJs = fs.readFileSync(path.join(root, 'pages/trip-edit/trip-edit.js'), 'utf8');
    const ticketEditView = fs.readFileSync(path.join(root, 'pages/trip-edit/trip-edit.wxml'), 'utf8');
    const ticketDetailView = fs.readFileSync(path.join(root, 'pages/trip-detail/trip-detail.wxml'), 'utf8');
    const ticketListView = fs.readFileSync(path.join(root, 'pages/activity-list/activity-list.wxml'), 'utf8');
    check(ticketEditView.indexOf("{{category === 'ticket' ? '雪票信息' : '活动信息'}}") >= 0
        && ticketEditView.indexOf("{{category === 'ticket' ? '名称' : '活动标题'}}") >= 0
        && ticketEditView.indexOf("{{category === 'ticket' ? '雪场' : '目的雪场'}}") >= 0
        && ticketEditView.indexOf("{{category === 'ticket' ? '名额与截止' : '时间 · 地点 · 出行'}}") >= 0
        && ticketEditView.indexOf("<block wx:if=\"{{category !== 'ticket'}}\">") >= 0
        && ticketEditJs.indexOf("const isTicket = CATEGORY_VALUES[data.categoryIndex] === 'ticket';") >= 0
        && ticketEditJs.indexOf('if (!isTicket) {') >= 0
        && ticketEditJs.indexOf("depart_time: isTicket ? '' :") >= 0
        && ticketEditJs.indexOf("return_time: isTicket ? '' :") >= 0
        && ticketEditJs.indexOf("depart_place: isTicket ? '' :") >= 0
        && ticketEditJs.indexOf("gather_place: isTicket ? '' :") >= 0
        && ticketEditJs.indexOf("transport: isTicket ? '' :") >= 0
        && ticketEditView.indexOf("{{category === 'ticket' ? '费用说明' : '费用与行程'}}") >= 0
        && (ticketEditView.match(/<block wx:if=\"\{\{category !== 'ticket'\}\}\">/g) || []).length === 2
        && ticketEditJs.indexOf("itinerary: isTicket ? '' :") >= 0
        && ticketEditJs.indexOf("detail: isTicket ? '' :") >= 0
        && ticketDetailView.indexOf("<block wx:if=\"{{trip.category !== 'ticket'}}\">") >= 0
        && ticketDetailView.indexOf('<view class="info-row" wx:if="{{trip.category !== \'ticket\'}}">') >= 0
        && ticketDetailView.indexOf('wx:if="{{trip.category !== \'ticket\' && trip.detailText}}"') >= 0
        && ticketListView.indexOf("<block wx:if=\"{{item.category !== 'ticket'}}\">") >= 0
        && fs.readFileSync(path.join(root, 'pages/activity-list/activity-list.js'), 'utf8')
            .indexOf("guard.requireAdminPublish('/pages/trip-edit/trip-edit' + (category ? `?category=${category}` : ''))") >= 0
        && ticketEditJs.indexOf('} else if (options.category) {') >= 0,
        '雪票新建精简表单：雪票信息/名称/雪场，分类预选，隐藏时间地点出行与行程安排/活动详情，提交留空且详情/列表同步不显示');

    // 雪票报名信息配置：档案已有自动调用，缺失需手填补足，快照进订单并可在名单导出。
    const ticketConfig = [
        { key: 'real_name', label: '姓名' }, { key: 'id_card_no', label: '身份证号' },
        { key: 'phone', label: '手机号' }, { key: 'gender', label: '性别' },
        { key: 'custom_size', label: '雪鞋尺码' },
    ];
    const fullMember = { real_name: '张三', id_card_no: '11010519491231002X', phone: '13800138000', gender: 'male' };
    const autoFields = profile.buildSignupFields(ticketConfig, fullMember, {});
    check(autoFields.filter(field => field.fromProfile).length === 4
        && autoFields[3].display === '男'
        && autoFields[4].fromProfile === false
        && profile.validateSignupFields(autoFields) === '请补全：雪鞋尺码',
        '雪票报名：会员档案四要素自动调用，自定义项仍需手动补足');
    const manualFields = profile.buildSignupFields(ticketConfig, {}, {
        real_name: '李四', id_card_no: '11010519491231002X', phone: '13800138000', gender: 'female', custom_size: '42',
    });
    check(manualFields.every(field => !field.fromProfile)
        && profile.validateSignupFields(manualFields) === ''
        && profile.formatSignupFields(JSON.stringify(profile.signupFieldSnapshot(manualFields))) === '雪鞋尺码：42',
        '雪票报名：档案缺失时手动输入全部补足后可提交，快照导出可读');
    check(profile.validateSignupFields(profile.buildSignupFields([{ key: 'phone', label: '手机号' }], {}, { phone: '123' })).indexOf('手机号：') >= 0
        && profile.validateSignupFields(profile.buildSignupFields([{ key: 'id_card_no', label: '身份证号' }], {}, { id_card_no: '110' })).indexOf('身份证号：') >= 0,
        '雪票报名：手填手机号与身份证号格式校验');
    {
        // 回归：提交时不能丢失「已从会员资料带入」的档案值，否则会误报请补全姓名/身份证号/手机号/性别。
        const configWithPlate = ticketConfig.slice(0, 4).concat([{ key: 'car_plate', label: '车牌号' }]);
        const autoMap = profile.signupFieldAutoMap(configWithPlate, fullMember);
        const ticketValues = { car_plate: '渝AA11887' };
        const shown = profile.buildSignupFieldsFromAuto(configWithPlate, autoMap, ticketValues);
        const submitted = profile.buildSignupFieldsFromAuto(shown, autoMap, ticketValues);
        const snapshot = JSON.parse(JSON.stringify(profile.signupFieldSnapshot(submitted)));
        check(profile.validateSignupFields(shown) === ''
            && profile.validateSignupFields(submitted) === ''
            && submitted.filter(field => field.fromProfile).length === 4
            && snapshot.find(field => field.key === 'real_name').value === '张三'
            && snapshot.find(field => field.key === 'car_plate').value === '渝AA11887',
            '雪票报名提交：档案带入值不丢失，补齐自定义项后可正常提交并留档');
        // 雪票增加报名人员：每人一份快照，名单与导出可读并逐人对应。
        const extraFields = profile.buildSignupFieldsFromAuto(configWithPlate, {}, {
            real_name: '王五', id_card_no: '11010519491231002X', phone: '13900139000', gender: 'female', car_plate: '京A00001',
        });
        const multiSnapshot = JSON.stringify([snapshot, profile.signupFieldSnapshot(extraFields)]);
        const groups = profile.parseSignupFieldGroups(multiSnapshot);
        check(groups.length === 2
            && profile.validateSignupFields(groups[0]) === ''
            && profile.validateSignupFields(groups[1]) === ''
            && profile.formatSignupFields(multiSnapshot).indexOf('报名人1：') >= 0
            && profile.formatSignupFields(multiSnapshot).indexOf('报名人2：车牌号：京A00001') >= 0
            && profile.formatSignupFieldPerson(multiSnapshot, 1).indexOf('车牌号：京A00001') >= 0
            && profile.formatSignupFieldPerson(multiSnapshot, 0).indexOf('车牌号：渝AA11887') >= 0,
            '雪票多人报名：每人独立快照、逐人校验，名单与导出按报名人对应展示');
    }
    const ticketEditLogicNow = fs.readFileSync(path.join(root, 'pages/trip-edit/trip-edit.js'), 'utf8');
    const ticketEditViewNow = fs.readFileSync(path.join(root, 'pages/trip-edit/trip-edit.wxml'), 'utf8');
    const ticketDetailLogicNow = fs.readFileSync(path.join(root, 'pages/trip-detail/trip-detail.js'), 'utf8');
    const ticketDetailViewNow = fs.readFileSync(path.join(root, 'pages/trip-detail/trip-detail.wxml'), 'utf8');
    const rosterNow = fs.readFileSync(path.join(root, 'utils/roster.js'), 'utf8');
    check(ticketEditViewNow.indexOf('报名人需填写信息') >= 0
        && ticketEditViewNow.indexOf('bindtap="onAddPresetField"') >= 0
        && ticketEditViewNow.indexOf('bindtap="onRemoveSignupField"') >= 0
        && ticketEditViewNow.indexOf('bindtap="onAddCustomField"') >= 0
        && ticketEditLogicNow.indexOf('signup_fields: isTicket ? JSON.stringify(data.signupFields.map') >= 0
        && ticketDetailViewNow.indexOf('wx:for="{{ticketFields}}"') >= 0
        && ticketDetailViewNow.indexOf('bindinput="onTicketFieldInput"') >= 0
        && ticketDetailViewNow.indexOf('bindchange="onTicketFieldPick"') >= 0
        && ticketDetailLogicNow.indexOf('profile.validateSignupFields(this.data.ticketFields || [])') >= 0
        && ticketDetailLogicNow.indexOf('signup_fields_json: ticketSnapshot') >= 0
        && ticketDetailLogicNow.indexOf('if (ticketSnapshot) order.signup_fields_json = ticketSnapshot;') >= 0
        && rosterNow.indexOf('signupFieldsText: profile.formatSignupFields(source.signup_fields_json)') >= 0
        && rosterNow.indexOf("{ title: '报名补充信息', width: 28 }") >= 0
        && ticketDetailLogicNow.indexOf("person.line('报名补充信息', order.signupFieldsText)") >= 0
        && ticketDetailLogicNow.indexOf('profile.buildSignupFieldsFromAuto(this.data.ticketFields, this.data.ticketAutoMap || {}, this.data.ticketValues)') >= 0
        && ticketDetailLogicNow.indexOf('patch.ticketAutoMap = autoMap') >= 0
        && ticketDetailLogicNow.indexOf('this.setData({ ticketAutoMap: autoMap, ticketFields: fields })') >= 0,
        '雪票报名信息：管理员可增删配置、报名按档案自动调用/手填补足、订单与名单导出留档');

    // 运行时验证入口页分模块活动总览：含已结束活动、置顶优先、封面按路径签名、待审核不泄露。
    {
        const tripsApi = require('../utils/api');
        const savedList = tripsApi.list;
        const savedSigned = tripsApi.signedUrlsWithThumb;
        const appPage = global.Page;
        const tripsConfigs = [];
        global.Page = cfg => tripsConfigs.push(cfg);
        require('../pages/trips/trips');
        global.Page = appPage;
        tripsApi.list = async () => ({ data: [
            { id: 1, title: '活动A-已结束', category: 'club', status: 'open', deadline: '2020-01-01', resort: '南山', detail_images: JSON.stringify(['img/a.jpg']), review_status: 'approved', created_at: '2020-01-01 10:00' },
            { id: 2, title: '活动B-置顶', category: 'club', status: 'open', deadline: '2099-01-01', pinned: 1, resort: '太舞', detail_images: JSON.stringify(['img/b.jpg']), review_status: 'approved', created_at: '2021-01-01 10:00' },
            { id: 3, title: '雪票C', category: 'ticket', status: 'open', deadline: '2099-01-01', resort: '烟台南山', detail_images: JSON.stringify(['img/c.jpg']), review_status: 'approved' },
            { id: 4, title: '待审核', category: 'club', status: 'open', review_status: 'pending' },
        ] });
        tripsApi.signedUrlsWithThumb = async paths => paths.map(path => ({
            url: `https://cdn/${path}`, thumb: `https://cdn/thumb/${path}`, hd: `https://cdn/hd/${path}`,
        }));
        const tripsPage = { data: {}, setData(patch) { Object.assign(this.data, patch); } };
        try {
            await tripsConfigs[0].loadPinned.call(tripsPage);
            const groups = tripsPage.data.pinnedRows;
            const club = groups.find(group => group.value === 'club').activities;
            const ticket = groups.find(group => group.value === 'ticket').activities;
            check(groups.length === 4
                && club.length === 2 && club[0].id === 2 && club[0].isPinned
                && club[1].id === 1 && club[1].ended && club[1].statusText === '已结束'
                && club[0].coverUrl === 'https://cdn/thumb/img/b.jpg'
                && ticket.length === 1 && ticket[0].title === '雪票C'
                && groups.find(group => group.value === 'outdoor').activities.length === 0,
                '入口页分模块总览：含已结束活动、置顶优先、封面按路径签名、待审核不泄露');
        } finally {
            tripsApi.list = savedList;
            tripsApi.signedUrlsWithThumb = savedSigned;
        }
    }

    // 雪票报名页：支持增加报名人员，按配置逐人补齐，人数与金额随人数增长。
    {
        const detailJs = fs.readFileSync(path.join(root, 'pages/trip-detail/trip-detail.js'), 'utf8');
        const detailView = fs.readFileSync(path.join(root, 'pages/trip-detail/trip-detail.wxml'), 'utf8');
        check(detailJs.indexOf('onAddTicketParticipant()') >= 0
            && detailJs.indexOf('onRemoveTicketParticipant(event)') >= 0
            && detailJs.indexOf('onTicketParticipantInput(event)') >= 0
            && detailJs.indexOf('onTicketParticipantPick(event)') >= 0
            && detailJs.indexOf("if (this.data.isTicket) return 1 + (this.data.ticketExtraParticipants || []).length;") >= 0
            && detailJs.indexOf('ticketSnapshot = JSON.stringify(snapshots);') >= 0
            && detailView.indexOf('bindtap="onAddTicketParticipant"') >= 0
            && detailView.indexOf('wx:for="{{item.fields}}"') >= 0
            && detailView.indexOf('bindinput="onTicketParticipantInput"') >= 0
            && detailView.indexOf('人员 1<text class="person-self-tag">本人</text>') >= 0
            && detailView.indexOf('人员 {{idx + 2}}') >= 0
            && detailView.indexOf('报名人员（共 {{quantity}} 人）') >= 0,
            '雪票报名页：增加报名人员入口、按人员 1/2/3 分组编号、逐人字段渲染与每人快照落库');
        // 各活动模块统一「人员 1、2、3」分组编号：雪票 / 俱乐部参团与户外 / 青少年儿童，本人排在最前。
        check(detailView.indexOf('人员 {{idx + 1}}') >= 0
            && detailView.indexOf('报名人员（共 {{participants.length}} 人）') >= 0
            && detailView.indexOf('bindtap="onAddExtra"') >= 0
            && detailView.indexOf('bindtap="onAddParticipant"') >= 0
            && detailView.indexOf('儿童 {{idx + 1}}') < 0
            && detailView.indexOf('报名人员 {{idx + 2}}') < 0
            && detailView.indexOf('人员 1<text class="person-self-tag">本人</text>') < detailView.indexOf('wx:for="{{extraParticipants}}"')
            && detailView.indexOf('人员 1<text class="person-self-tag">本人</text>') < detailView.indexOf('wx:for="{{ticketExtraParticipants}}"'),
            '全部活动模块：报名信息统一按人员 1/2/3 分组编号，随增加人数递增且本人排在首位');
        const detailConfigs = [];
        const appPageForDetail = global.Page;
        global.Page = cfg => detailConfigs.push(cfg);
        require('../pages/trip-detail/trip-detail');
        global.Page = appPageForDetail;
        const detailConfig = detailConfigs[0];
        const cfgWithPlate = ticketConfig.slice(0, 4).concat([{ key: 'car_plate', label: '车牌号' }]);
        const autoMap = profile.signupFieldAutoMap(cfgWithPlate, fullMember);
        const pageObj = {
            data: {
                isTicket: true,
                ticketFields: profile.buildSignupFieldsFromAuto(cfgWithPlate, autoMap, { car_plate: '渝AA11887' }),
                ticketAutoMap: autoMap,
                ticketValues: { car_plate: '渝AA11887' },
                ticketExtraParticipants: [],
                options: [{ id: 1, price: 100 }],
                selectedId: 1,
            },
            setData(patch) { Object.assign(this.data, patch); },
            updateTotal() { this.setData({ totalText: '100.00', quantity: this.signupCount() }); },
        };
        ['signupCount', 'onAddTicketParticipant', 'onRemoveTicketParticipant', 'onTicketParticipantInput', 'onTicketParticipantPick', 'validateForm'].forEach(name => {
            pageObj[name] = function () { return detailConfig[name].apply(pageObj, arguments); };
        });
        check(pageObj.signupCount() === 1 && pageObj.validateForm() === '',
            '雪票默认 1 人且本人档案带入+车牌号补齐后可直接报名');
        pageObj.onAddTicketParticipant();
        check(pageObj.signupCount() === 2
            && pageObj.validateForm().indexOf('报名人员 2：请补全：姓名、身份证号、手机号、性别、车牌号') >= 0,
            '雪票增加报名人员：人数变 2，第二人须按配置逐项补齐');
        const extraValues = {
            real_name: '王五', id_card_no: '11010519491231002X', phone: '13900139000', gender: 'female', car_plate: '京A00001',
        };
        Object.keys(extraValues).forEach(key => {
            pageObj.onTicketParticipantInput({
                currentTarget: { dataset: { index: 0, key } },
                detail: { value: extraValues[key] },
            });
        });
        check(pageObj.validateForm() === '',
            '雪票增加报名人员：第二人补齐全部配置字段后可正常报名');
        pageObj.onRemoveTicketParticipant({ currentTarget: { dataset: { index: 0 } } });
        check(pageObj.signupCount() === 1 && pageObj.validateForm() === '',
            '雪票删除额外报名人员：人数恢复 1 且不影响本人已带入资料');
    }

    global.Page = savedPage;
    global.App = savedApp;
    check(fs.readFileSync(path.join(root, 'utils/guard.js'), 'utf8').indexOf('onShare') < 0
        && fs.readFileSync(path.join(root, 'app.js'), 'utf8').indexOf('config.onShareAppMessage = function ()') >= 0
        && fs.readFileSync(path.join(root, 'app.js'), 'utf8').indexOf('config.onShareTimeline = function ()') >= 0
        && !fs.existsSync(path.join(root, 'utils/share.js')),
        '访客门禁不变：guard.js 未改动，好友转发与朋友圈回调内联在 app.js 不依赖新增模块');

    console.log(`PASS ${passed} 项工具函数、四级权限、提交审核门禁、角色配色、仅卡通头像、教练头像同步会员资料、我的页无自定义头像入口、四大模块照片背景、实名资料、Excel 导出、报名人员名单、管理员报名、快捷入口、单一微信授权登录、旧收款配置已清理、用户删除与重新注册、角色后实名姓名、雪狸品牌 LOGO 展示、护眼淡蓝主题、底部按钮式导航、报名人员点击详情与三要素权限、全站导出下线、我的页头像唯一入口、支付状态机、全模块访客概览与详情门禁、高级管理员层级、报名风险告知、用户服务协议、在线支付接线、退款审核闭环、合规断言`);
})().catch(error => {
    console.error('FAIL', error.message);
    process.exit(1);
});
