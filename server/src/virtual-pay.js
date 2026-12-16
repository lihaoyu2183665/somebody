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
function isConfigured() {
    const vp = config.virtualPay || {};
    return !!(vp.offerId && vp.appKey && vp.productId && Number(vp.goodsPrice) > 0);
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

module.exports = {
    MODE_GOODS, ENV_ONLINE, CURRENCY_CNY, URI_CLIENT,
    hmacSha256Hex, buildSignData, calcPaySig, calcSignature,
    calcBPaySig, buildPayData, isConfigured,
    GOODS_CATALOG_PATH, loadGoodsCatalog, findGoodsByPriceFen,
};
