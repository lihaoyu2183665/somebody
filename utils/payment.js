// 参团收款状态与支付接入清单（纯业务层，不含任何支付 SDK 调用）。
//
// 平台预检结论（2026-11-08）：当前应用为试用小程序（trial），尚未绑定已注册小程序，
// 支付参数未配置，虚拟支付能力处于 blocked_by_binding 状态。按平台规范，此状态下
// 不生成可执行的微信支付调用代码；因此报名收款先走「线下登记 + 管理员确认」闭环，
// 订单已预留合规的业务单号、支付渠道与支付状态字段，绑定完成后即可接入在线支付。

const GATEWAY = {
    id: 'wechat_virtual_payment',
    name: '微信小程序虚拟支付',
    status: 'pending_binding',
    statusText: '待接入',
    appType: 'trial',
    bindingStatus: 'authorized',
    paymentConfigured: false,
    capabilityStatus: 'binding_not_ready',
    summary: '当前为试用小程序，尚未绑定已注册小程序，也未配置支付参数，在线支付暂不可发起。',
    nextAction: 'bind_existing_miniprogram',
};

// state 语义：
//   blocking 平台侧未完成 / unknown 需到微信 MP 后台确认 / todo 接入后操作
//   done 已由本地真实配置确认完成 / registered 俱乐部已登记、待平台侧生效
// 说明：绑定状态、权限集 157、微信认证、ICP 备案属于平台侧数据，本地服务器无法探测，
// 这类项只能保持 unknown，由创建人到平台核实；此清单仅保留给支付状态机兼容，不再在页面展示。
const CHECKLIST = [
    {
        key: 'binding',
        label: '绑定已注册小程序',
        state: 'blocking',
        detail: '当前应用类型为试用（trial），需改为绑定 existing 小程序并完成授权。',
        action: '在 WorkBuddy 中通过既有的小程序重新绑定流程完成绑定。',
    },
    {
        key: 'scope',
        label: '补齐虚拟支付管理权限（权限集 157）',
        state: 'blocking',
        detail: '重新绑定 / 重新授权时需勾选权限集 157，否则支付能力不可用。',
        action: '通过既有的小程序重新绑定 / 重新授权流程补齐权限。',
    },
    {
        key: 'credential',
        label: '配置支付参数',
        state: 'blocking',
        detail: '支付凭据尚未配置，平台无法代签支付请求。',
        action: '在 WorkBuddy 完成支付凭据配置并确认校验通过。',
    },
    {
        key: 'category',
        label: '确认主体类型与服务类目',
        state: 'unknown',
        detail: '个人主体需包含「工具」服务类目；主体类型当前无法从试用绑定读取。',
        action: '由创建人前往微信 MP 后台「支付与交易 → 虚拟支付」核实。',
    },
    {
        key: 'verification',
        label: '完成微信认证',
        state: 'unknown',
        detail: '真实支付生效前需完成小程序微信认证。',
        action: '在微信 MP 后台完成认证后重新检查接入状态。',
    },
    {
        key: 'filing',
        label: '完成 ICP 备案',
        state: 'unknown',
        detail: '真实支付生效前需完成小程序 ICP 备案。',
        action: '在微信 MP 后台完成备案后重新检查接入状态。',
    },
    {
        key: 'goods',
        label: '发布支付道具并接入下单',
        state: 'todo',
        detail: '道具发布后约 10 分钟生效，之后才能用平台 SDK 发起支付。',
        action: '以上条件全部满足后，再在活动报名流程中启用在线支付。',
    },
];

const METHODS = [
    { value: 'offline', label: '线下收款' },
    { value: 'online', label: '在线支付' },
];

const PAYMENT_STATUS = {
    unpaid: { label: '待支付', tone: 'chip-warn', hint: '请联系俱乐部管理员完成付款确认，确认后报名生效。' },
    paid: { label: '已支付', tone: 'chip-ok', hint: '管理员已确认收款，报名生效。' },
    refunded: { label: '已退款', tone: 'chip-muted', hint: '款项已退回，请联系管理员。' },
};

const CHANNEL = {
    offline: '线下收款',
    online: '在线支付',
};

// 退款申请状态：会员申请 → 管理员审核 → 通过后原路退回。
// none/requesting/refunded/rejected/failed 与后端 trip_orders.refund_status 对齐。
const REFUND_STATUS = {
    none: { label: '', tone: '' },
    requesting: { label: '退款审核中', tone: 'chip-warn' },
    refunded: { label: '已退款', tone: 'chip-muted' },
    rejected: { label: '退款已驳回', tone: 'chip-warn' },
    failed: { label: '退款失败', tone: 'chip-warn' },
};

function refundStatusLabel(value) {
    return (REFUND_STATUS[value] || REFUND_STATUS.none).label;
}

function refundTone(value) {
    return (REFUND_STATUS[value] || REFUND_STATUS.none).tone;
}

// 根据俱乐部本地真实配置生成接入状态展示。
// input（可选）：{ payeeReady, onlineRegistered, checkedAt }
//   payeeReady      收款人 / 收款账号是否已填完整（本地数据库可确认）
//   onlineRegistered 管理员是否已登记「在线支付条件」（本地数据库可确认）
//   checkedAt       收款配置最近保存时间
// 注意：平台侧绑定 / 权限集 157 / 认证 / 备案本地无法探测，绝不因本地登记而误报「已接入」。
function readiness(input) {
    const local = input || {};
    const payeeReady = !!local.payeeReady;
    const onlineRegistered = !!(local.onlineRegistered || local.onlineEnabled);
    const checkedAt = local.checkedAt || '';

    const localStatusText = payeeReady ? '收款信息已完善' : '收款信息待完善';
    const localStatusTone = payeeReady ? 'chip-ok' : 'chip-warn';

    let summary = GATEWAY.summary;
    if (payeeReady && onlineRegistered) {
        summary = '俱乐部收款信息已完善，且已登记在线支付条件；小程序绑定、权限集 157 与认证备案等平台侧条件需到微信公众平台核实。接入完成前订单仍按线下收款登记。';
    } else if (payeeReady) {
        summary = '俱乐部收款信息已完善，尚未登记在线支付条件；小程序绑定与支付参数等平台侧条件仍需完成，接入前订单按线下收款登记。';
    }

    return {
        ready: false,
        id: GATEWAY.id,
        name: GATEWAY.name,
        status: GATEWAY.status,
        statusText: GATEWAY.statusText,
        appType: GATEWAY.appType,
        bindingStatus: GATEWAY.bindingStatus,
        paymentConfigured: GATEWAY.paymentConfigured,
        capabilityStatus: GATEWAY.capabilityStatus,
        summary,
        payeeReady,
        onlineRegistered,
        checkedAt,
        localStatusText,
        localStatusTone,
        checklist: CHECKLIST,
        canStartOnlinePayment: false,
    };
}

// 管理员可为活动设定目标收款方式；平台未就绪时实际执行方式降级为线下收款。
function effectiveMethod(activityMethod) {
    if (activityMethod === 'online' && !readiness().ready) return 'offline';
    return activityMethod === 'online' ? 'online' : 'offline';
}

function methodLabel(value, isDegraded) {
    if (value === 'online') return isDegraded ? '在线支付（待接入，暂按线下收款）' : '在线支付';
    return '线下收款';
}

function channelLabel(value) {
    return CHANNEL[value] || CHANNEL.offline;
}

function paymentStatusLabel(value) {
    return (PAYMENT_STATUS[value] || PAYMENT_STATUS.unpaid).label;
}

function paymentTone(value) {
    return (PAYMENT_STATUS[value] || PAYMENT_STATUS.unpaid).tone;
}

function paymentHint(value) {
    return (PAYMENT_STATUS[value] || PAYMENT_STATUS.unpaid).hint;
}

// 业务单号：8~32 位，仅字母数字与 _ - | * @，且不以 _ 开头；符合日后支付接入的幂等要求。
function buildOutTradeNo(seed) {
    const stamp = Date.now().toString(36).toUpperCase();
    const salt = Math.floor(Math.random() * 46656).toString(36).toUpperCase().padStart(3, '0');
    const extra = String(seed || '').replace(/[^A-Za-z0-9]/g, '').slice(0, 6).toUpperCase();
    return `SKI${stamp}${salt}${extra}`.slice(0, 32);
}

// —— 在线支付拉起（微信小程序虚拟支付，仅能力就绪时由报名页调用）——
// payData 由服务端下单接口签名生成，前端不接触任何商户凭据与会话密钥。
function compareVersion(v1, v2) {
    const a = String(v1 || '').split('.').map(Number);
    const b = String(v2 || '').split('.').map(Number);
    const len = Math.max(a.length, b.length);
    for (let i = 0; i < len; i += 1) {
        if ((a[i] || 0) > (b[i] || 0)) return 1;
        if ((a[i] || 0) < (b[i] || 0)) return -1;
    }
    return 0;
}

// iOS 需微信客户端 ≥ 8.0.68；非 iOS 直接放行。返回 true 表示可支付。
function checkPayEnvironment() {
    let sys;
    try { sys = wx.getSystemInfoSync(); } catch (e) { return true; }
    if (sys.platform !== 'ios') return true;
    if (compareVersion(sys.version, '8.0.68') >= 0) return true;
    wx.showModal({ title: '提示', content: '请将微信更新至最新版后再进行支付', showCancel: false });
    return false;
}

// 拉起微信收银台。返回 Promise：resolve({ok:true}) / resolve({ok:false,reason})。
// 注意：success 仅代表前端支付动作完成，发货以服务端推送为准，调用方支付后需刷新订单状态。
function requestVirtualPay(payData) {
    return new Promise(resolve => {
        if (!payData) return resolve({ ok: false, reason: '缺少支付参数' });
        if (!checkPayEnvironment()) return resolve({ ok: false, reason: 'ios_version_low' });
        const sdk = wx.getSystemInfoSync().SDKVersion || '';
        let supported = false;
        try { supported = compareVersion(sdk, '2.19.2') >= 0 || wx.canIUse('requestVirtualPayment'); } catch (e) { supported = false; }
        if (!supported) return resolve({ ok: false, reason: '基础库版本过低，不支持在线支付' });
        wx.requestVirtualPayment(Object.assign({}, payData, {
            success() { resolve({ ok: true }); },
            fail(err) {
                const code = err && err.errCode;
                const map = {
                    [-2]: '已取消支付', [-1]: '支付失败', [-4]: '支付被风控拦截',
                    [-15007]: '登录已过期，请重新登录后再支付',
                    [-15010]: '支付道具未发布，请联系俱乐部',
                    [-15013]: '道具价格不一致，请联系俱乐部',
                    [-15014]: '道具刚发布未生效，请稍后再试',
                };
                resolve({ ok: false, reason: map[code] || ((err && err.errMsg) || '支付未完成') });
            },
        }));
    });
}

// 订单卡片展示用的装饰字段，避免 WXML 里调用函数。
function decorateOrder(row) {
    const payment = PAYMENT_STATUS[row.payment_status] || PAYMENT_STATUS.unpaid;
    return Object.assign({}, row, {
        paymentStatusText: payment.label,
        paymentTone: payment.tone,
        paymentHint: payment.hint,
        paymentChannelText: channelLabel(row.payment_method),
        isPaid: row.payment_status === 'paid',
        outTradeNoText: row.out_trade_no || '未生成',
    });
}

// 拉起普通微信支付收银台（JSAPI）——线下实体服务收款，iOS 也走普通支付，不受苹果 IAP 限制。
// payParams 由服务端 JSAPI 下单返回；返回 Promise：resolve({ok:true}) / resolve({ok:false,reason})。
function requestWxPay(payParams) {
    return new Promise(resolve => {
        if (!payParams || !payParams.paySign) return resolve({ ok: false, reason: '缺少支付参数' });
        wx.requestPayment(Object.assign({}, payParams, {
            success() { resolve({ ok: true }); },
            fail(err) {
                const code = err && err.errCode;
                const map = {
                    [-2]: '已取消支付', [-1]: '支付失败',
                };
                resolve({ ok: false, reason: map[code] || ((err && err.errMsg) || '支付未完成') });
            },
        }));
    });
}

module.exports = {
    GATEWAY,
    CHECKLIST,
    METHODS,
    PAYMENT_STATUS,
    readiness,
    effectiveMethod,
    methodLabel,
    channelLabel,
    paymentStatusLabel,
    paymentTone,
    paymentHint,
    REFUND_STATUS, refundStatusLabel, refundTone,
    buildOutTradeNo,
    compareVersion, checkPayEnvironment, requestVirtualPay, requestWxPay,
    decorateOrder,
};
