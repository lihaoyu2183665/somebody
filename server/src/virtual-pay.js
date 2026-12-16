// 微信小程序虚拟支付 · 服务端签名核心（纯函数，不发起网络请求、不读写数据库）。
//
// 签名规则严格对齐微信官方文档「5.5 签名算法」与 payData 字段约定：
//   - 道具直购 mode 固定 short_series_goods
//   - paySig    = HMAC-SHA256(appKey, "requestVirtualPayment&" + signData)
//   - signature = HMAC-SHA256(sessionKey, signData)（用户态签名，sessionKey 来自 code2Session）
//   - B 端接口（如 /xpay/query_order）：pay_sig = HMAC-SHA256(appKey, uri + "&" + 原始 body 字符串)
//
// 设计约束：
//   1. 不写死任何 OfferID / AppKey / 道具 / 金额，只从 config.virtualPay 或入参读取；
//   2. signData 的字段顺序固定，顺序与签名串强相关，调整会导致微信侧验签失败；
//   3. 本模块只负责算签名，下单/发货/查单的业务编排在后续接入时另建路由，不在此处。

const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const config = require('./config');

const MODE_GOODS = 'short_series_goods';
const ENV_ONLINE = 0;          // 环境标识：0 = 现网
const CURRENCY_CNY = 'CNY';    // 币种固定 CNY
const URI_CLIENT = 'requestVirtualPayment';

function hmacSha256Hex(key, msg) {
    return crypto.createHmac('sha256', String(key == null ? '' : key))
        .update(String(msg == null ? '' : msg), 'utf8')
        .digest('hex');
}

// 组装 signData：字段顺序固定，返回 JSON 字符串。
// attach 必填；传对象会 JSON.stringify，传字符串则原样使用（需与发货解析约定一致）。
function buildSignData(input) {
    const p = input || {};
    const vp = config.virtualPay || {};
    return JSON.stringify({
        offerId: String(p.offerId != null ? p.offerId : (vp.offerId || '')),
        buyQuantity: Number(p.buyQuantity) || 1,
        env: p.env != null ? Number(p.env) : ENV_ONLINE,
        currencyType: p.currencyType || CURRENCY_CNY,
        productId: String(p.productId || vp.productId || ''),
        goodsPrice: Number(p.goodsPrice) || 0,   // 单位：分，不做元/分换算
        outTradeNo: String(p.outTradeNo || ''),
        attach: typeof p.attach === 'string' ? p.attach : JSON.stringify(p.attach || {}),
    });
}

// 商户签名 paySig（客户端下单，uri 固定 requestVirtualPayment）。
function calcPaySig(signData, appKey) {
    const key = appKey || (config.virtualPay && config.virtualPay.appKey) || '';
    return hmacSha256Hex(key, `${URI_CLIENT}&${signData}`);
}

// 用户态签名 signature（sessionKey 来自 code2Session，需由登录链路提供）。
function calcSignature(signData, sessionKey) {
    return hmacSha256Hex(sessionKey, signData);
}

// B 端接口签名（query_order / refund_order 等），body 必须是实际发出的原始字符串。
function calcBPaySig(uri, rawBody, appKey) {
    const key = appKey || (config.virtualPay && config.virtualPay.appKey) || '';
    return hmacSha256Hex(key, `${uri}&${rawBody}`);
}

// 生成前端 wx.requestVirtualPayment 的完整入参。
// sessionKey 由调用方（登录态）传入；appKey 可显式覆盖（便于测试/多商户），缺省读 config。
// 缺失 sessionKey 时 signature 无法生成，视为不可用。
function buildPayData(input, sessionKey, appKey) {
    const p = input || {};
    const signData = buildSignData(p);
    const key = appKey || p.appKey || (config.virtualPay && config.virtualPay.appKey) || '';
    return {
        mode: MODE_GOODS,
        signData,
        paySig: calcPaySig(signData, key),
        signature: calcSignature(signData, sessionKey),
    };
}

// 服务端配置是否齐备（仅参数层面；sessionKey 与发货回调另算）。
// 一档一道具模式下，道具从 vpay-goods.json 按单价查，不再依赖单值 productId/goodsPrice；
// 只要求 OfferID + AppKey + 至少有一个已配 productId 的道具。
function isConfigured() {
    const vp = config.virtualPay || {};
    if (!vp.offerId || !vp.appKey) return false;
    return loadGoodsCatalog().some(g => Number(g.priceFen) > 0 && !!g.productId);
}

const GOODS_CATALOG_PATH = path.join(__dirname, '..', 'data', 'vpay-goods.json');

// 读取道具清单（一档一道具，按金额分映射 productId）。文件缺失/损坏时返回空清单，不抛错。
function loadGoodsCatalog() {
    try {
        const json = JSON.parse(fs.readFileSync(GOODS_CATALOG_PATH, 'utf8'));
        return Array.isArray(json.goods) ? json.goods : [];
    } catch (e) {
        return [];
    }
}

// 按金额（分）找已配置 productId 的道具；未配置 productId 或金额无匹配则返回 null。
// 报名下单时：金额(元)×100 → 分，据此查道具。没有道具就说明该档位暂不支持在线支付。
function findGoodsByPriceFen(priceFen) {
    const yuan = Number(priceFen);
    if (!Number.isFinite(yuan)) return null;
    const goods = loadGoodsCatalog().find(g => Number(g.priceFen) === yuan && !!g.productId);
    return goods || null;
}

const URI_QUERY_ORDER = '/xpay/query_order';

// 生成业务单号 outTradeNo：8~32 位，仅字母数字与 _ - | * @，不能以下划线开头，全局唯一。
// 下单在服务端生成，绝不信任前端传来的单号。
function buildOutTradeNo(seed) {
    const stamp = Date.now().toString(36).toUpperCase();
    const rand = crypto.randomBytes(4).toString('hex').toUpperCase();
    const extra = String(seed || '').replace(/[^A-Za-z0-9]/g, '').slice(0, 6).toUpperCase();
    return `SKI${stamp}${rand}${extra}`.slice(0, 32);
}

// 微信消息推送验签：将 token、timestamp、nonce 字典序排序后拼接，做 SHA1。
// 官方测试向量：token=AAAAA,timestamp=1714036504,nonce=1514711492 → f464b24fc39322e44b38aa78f5edd27bd1441696
function calcPushSignature(token, timestamp, nonce) {
    const arr = [String(token == null ? '' : token), String(timestamp == null ? '' : timestamp), String(nonce == null ? '' : nonce)];
    arr.sort();
    return crypto.createHash('sha1').update(arr.join(''), 'utf8').digest('hex');
}

// 解析微信推送体：优先 JSON；XML 用零依赖正则解析（字段是扁平/简单嵌套，标签名唯一）。
// 返回普通对象；无法解析返回 null。
function parsePushBody(raw) {
    if (raw == null) return null;
    if (typeof raw === 'object') return raw;
    const text = String(raw).trim();
    if (!text) return null;
    if (text[0] === '{') {
        try { return JSON.parse(text); } catch (e) { return null; }
    }
    if (text[0] === '<') {
        const out = {};
        // 逐字段精确匹配叶子节点：值不允许再含 '<'，避免外层容器（如 <xml>）吞并内层。
        const re = /<([A-Za-z_][\w.]*)>(?:<!\[CDATA\[([^<]*?)\]\]>|([^<]*))<\/\1>/g;
        let m;
        while ((m = re.exec(text)) !== null) {
            if (m[1] === 'xml') continue;
            out[m[1]] = m[2] != null ? m[2] : (m[3] || '');
        }
        return Object.keys(out).length ? out : null;
    }
    return null;
}

// 构造 query_order 的 B 端请求体（原始字符串，签名必须用它，不能重新格式化）。
function buildQueryBody(openid, orderId, env) {
    return JSON.stringify({
        openid: String(openid || ''),
        env: env != null ? Number(env) : ENV_ONLINE,
        order_id: String(orderId || ''),
    });
}

module.exports = {
    MODE_GOODS, ENV_ONLINE, CURRENCY_CNY, URI_CLIENT, URI_QUERY_ORDER,
    hmacSha256Hex, buildSignData, calcPaySig, calcSignature,
    calcBPaySig, buildPayData, isConfigured,
    GOODS_CATALOG_PATH, loadGoodsCatalog, findGoodsByPriceFen,
    buildOutTradeNo, calcPushSignature, parsePushBody, buildQueryBody,
};
