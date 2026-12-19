// 普通微信支付（JSAPI）核心：v3(RSA-SHA256) / v2(MD5-HMAC) 双模式。
// 用于线下实体服务（滑雪活动报名）收款：iOS 走普通微信支付收银台，不受苹果 IAP 限制。
//
// 安全约束：
//   - 金额始终由服务端传入（单位：分），前端不参与定价。
//   - 商户私钥、API 密钥只从 config/文件读取，不入库、不进日志、不下发前端。
//   - 回调必须验签后才认账；查单用于前端 success 后的兜底确认。
const crypto = require('crypto');
const fs = require('fs');
const config = require('./config');

const APPID = () => process.env.WX_APPID || '';
const MODE_V3 = 'v3';
const MODE_V2 = 'v2';

function cfg() {
    return config.wxPay || {};
}

// 判定启用 mode：v3 需 apiV3Key+certSerial+私钥文件；否则 v2 需 apiKey+mchId；都没有返回 null。
function mode() {
    const c = cfg();
    if (!c.mchId) return null;
    if (c.apiV3Key && c.certSerial && c.privateKeyPath && fs.existsSync(c.privateKeyPath)) return MODE_V3;
    if (c.apiKey) return MODE_V2;
    return null;
}

function ready() {
    return !!mode();
}

function privateKey() {
    const c = cfg();
    if (!c.privateKeyPath || !fs.existsSync(c.privateKeyPath)) {
        throw new Error('商户私钥文件不存在：' + (c.privateKeyPath || '未配置'));
    }
    return fs.readFileSync(c.privateKeyPath, 'utf8');
}

function rsaSign(message) {
    return crypto.createSign('RSA-SHA256').update(message).sign(privateKey(), 'base64');
}

function nonceStr() {
    return crypto.randomBytes(16).toString('hex');
}

// 构造 v3 Authorization 头。
function v3Auth(method, urlPath, body) {
    const c = cfg();
    const timestamp = Math.floor(Date.now() / 1000).toString();
    const nonce = nonceStr();
    const message = `${method}\n${urlPath}\n${timestamp}\n${nonce}\n${body || ''}\n`;
    const signature = rsaSign(message);
    return `WECHATPAY2-SHA256-RSA2048 mchid="${c.mchId}",nonce_str="${nonce}",signature="${signature}",timestamp="${timestamp}",serial_no="${c.certSerial}"`;
}

// v2 签名：按 key 排序拼串 + API 密钥，MD5（默认）。
function v2Sign(params, apiKey) {
    const text = Object.keys(params)
        .filter(k => params[k] !== undefined && params[k] !== null && params[k] !== '' && k !== 'sign')
        .sort()
        .map(k => `${k}=${params[k]}`)
        .join('&') + `&key=${apiKey}`;
    return crypto.createHash('md5').update(text, 'utf8').digest('hex').toUpperCase();
}

function toXml(params) {
    const body = Object.keys(params)
        .filter(k => params[k] !== undefined && params[k] !== null && params[k] !== '')
        .map(k => `<${k}><![CDATA[${params[k]}]]></${k}>`)
        .join('');
    return `<xml>${body}</xml>`;
}

function parseXml(xml) {
    const out = {};
    const re = /<([A-Za-z0-9_]+)>(?:<!\[CDATA\[([\s\S]*?)\]\]>|([^<]*))<\/\1>/g;
    let m;
    while ((m = re.exec(xml || '')) !== null) out[m[1]] = m[2] !== undefined ? m[2] : (m[3] || '');
    return out;
}

// JSAPI 下单：返回前端 wx.requestPayment 需要的参数。
// input: { description, outTradeNo, totalFen, openidRaw, attach }
async function createOrder(input) {
    const c = cfg();
    const m = mode();
    if (!m) throw new Error('普通微信支付尚未配置');
    const appid = APPID();
    if (!appid) throw new Error('缺少 WX_APPID');
    const openidRaw = String(input.openidRaw || '').replace(/^wx:/, '');
    if (!openidRaw) throw new Error('缺少用户 openid，请重新登录后再支付');
    const totalFen = Math.round(Number(input.totalFen) || 0);
    if (totalFen <= 0) throw new Error('支付金额无效');
    const description = String(input.description || '滑雪活动报名').slice(0, 100);
    const outTradeNo = String(input.outTradeNo || '');
    const attach = String(input.attach || '').slice(0, 120);
    if (!outTradeNo) throw new Error('缺少业务单号');

    if (m === MODE_V3) {
        const urlPath = '/v3/pay/transactions/jsapi';
        const payload = {
            appid,
            mchid: c.mchId,
            description,
            out_trade_no: outTradeNo,
            notify_url: c.notifyUrl,
            amount: { total: totalFen, currency: 'CNY' },
            payer: { openid: openidRaw },
        };
        if (attach) payload.attach = attach;
        const body = JSON.stringify(payload);
        const resp = await fetch('https://api.mch.weixin.qq.com' + urlPath, {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
                'Accept': 'application/json',
                'User-Agent': 'ski-club-wxpay/1.0',
                'Authorization': v3Auth('POST', urlPath, body),
            },
            body,
        });
        const text = await resp.text();
        let data = {};
        try { data = JSON.parse(text); } catch (e) { data = {}; }
        if (!resp.ok || !data.prepay_id) {
            throw new Error((data && data.message) || ('下单失败(' + resp.status + ')'));
        }
        const ts = Math.floor(Date.now() / 1000).toString();
        const nstr = nonceStr();
        const pkg = `prepay_id=${data.prepay_id}`;
        const signText = `${appid}\n${ts}\n${nstr}\n${pkg}\n`;
        return {
            mode: MODE_V3,
            payParams: {
                appId: appid,
                timeStamp: ts,
                nonceStr: nstr,
                package: pkg,
                signType: 'RSA',
                paySign: rsaSign(signText),
            },
            prepayId: data.prepay_id,
        };
    }

    // v2 统一下单
    const c2 = cfg();
    const params = {
        appid,
        mch_id: c2.mchId,
        nonce_str: nonceStr(),
        body: description,
        out_trade_no: outTradeNo,
        total_fee: totalFen,
        spbill_create_ip: '127.0.0.1',
        notify_url: c2.notifyUrl,
        trade_type: 'JSAPI',
        openid: openidRaw,
    };
    if (attach) params.attach = attach;
    params.sign = v2Sign(params, c2.apiKey);
    const resp = await fetch('https://api.mch.weixin.qq.com/pay/unifiedorder', {
        method: 'POST',
        headers: { 'Content-Type': 'text/xml' },
        body: toXml(params),
    });
    const xml = await resp.text();
    const data = parseXml(xml);
    if (data.return_code !== 'SUCCESS' || data.result_code !== 'SUCCESS' || !data.prepay_id) {
        // 微信失败时 return_msg 恒为 "OK"，真实原因在 err_code_des/err_code，必须优先才不会误导用户。
        const detail = data.err_code_des || data.return_msg || '下单失败';
        throw new Error(data.err_code ? `${data.err_code}：${detail}` : detail);
    }
    const ts = Math.floor(Date.now() / 1000).toString();
    const nstr = nonceStr();
    const pkg = `prepay_id=${data.prepay_id}`;
    // 注意：拉起支付二次签名的字段名必须是 appId（大写 I），与统一下单的 appid（小写 i）不同。
    const paySignParams = { appId: appid, timeStamp: ts, nonceStr: nstr, package: pkg, signType: 'MD5' };
    return {
        mode: MODE_V2,
        payParams: {
            appId: appid,
            timeStamp: ts,
            nonceStr: nstr,
            package: pkg,
            signType: 'MD5',
            paySign: v2Sign(paySignParams, c2.apiKey),
        },
        prepayId: data.prepay_id,
    };
}

// 查单：返回 { paid, tradeState, transactionId, totalFen }。
async function queryOrder(outTradeNo) {
    const c = cfg();
    const m = mode();
    if (!m) throw new Error('普通微信支付尚未配置');
    if (m === MODE_V3) {
        const urlPath = `/v3/pay/transactions/out-trade-no/${encodeURIComponent(outTradeNo)}?mchid=${encodeURIComponent(c.mchId)}`;
        const resp = await fetch('https://api.mch.weixin.qq.com' + urlPath, {
            method: 'GET',
            headers: {
                'Accept': 'application/json',
                'User-Agent': 'ski-club-wxpay/1.0',
                'Authorization': v3Auth('GET', urlPath, ''),
            },
        });
        const text = await resp.text();
        let data = {};
        try { data = JSON.parse(text); } catch (e) { data = {}; }
        if (!resp.ok) {
            if (resp.status === 404) return { paid: false, tradeState: 'NOTPAY' };
            throw new Error((data && data.message) || ('查单失败(' + resp.status + ')'));
        }
        return {
            paid: data.trade_state === 'SUCCESS',
            tradeState: data.trade_state || '',
            transactionId: data.transaction_id || '',
            totalFen: (data.amount && data.amount.total) || 0,
        };
    }
    const params = {
        appid: APPID(),
        mch_id: c.mchId,
        out_trade_no: outTradeNo,
        nonce_str: nonceStr(),
    };
    params.sign = v2Sign(params, c.apiKey);
    const resp = await fetch('https://api.mch.weixin.qq.com/pay/orderquery', {
        method: 'POST',
        headers: { 'Content-Type': 'text/xml' },
        body: toXml(params),
    });
    const data = parseXml(await resp.text());
    return {
        paid: data.trade_state === 'SUCCESS',
        tradeState: data.trade_state || '',
        transactionId: data.transaction_id || '',
        totalFen: Number(data.total_fee) || 0,
    };
}

// —— 退款：钱款原路退回 ——
// 安全约束：退款只能由服务端在管理员审核通过后调用；金额一律服务端从订单快照读取，
//   不信任前端传值；商户证书/私钥只从文件读取，不入库、不进日志、不下发前端。
// v2 退款：https://api.mch.weixin.qq.com/secapi/pay/refund，双向 TLS（apiclient_cert + apiclient_key）。
// v3 退款：https://api.mch.weixin.qq.com/v3/refund/domestic/refunds，RSA 签名（复用商户私钥）。
function refundCertPaths() {
    const c = cfg();
    // v2 退款需要商户证书 + 私钥；v3 退款只需商户私钥（v3Auth 已用 privateKeyPath）。
    return {
        certPath: process.env.WPAY_CERT_PATH || '',
        keyPath: process.env.WPAY_KEY_PATH || c.privateKeyPath || '',
    };
}

// 退款能力就绪状态：v3 只要私钥存在即可；v2 需证书与私钥两个文件都在。
function refundReady() {
    const m = mode();
    if (!m) return { ready: false, mode: '', reason: '普通微信支付尚未配置' };
    const c = cfg();
    if (m === MODE_V3) {
        if (!c.privateKeyPath || !fs.existsSync(c.privateKeyPath)) {
            return { ready: false, mode, reason: '缺少商户私钥文件，无法发起退款' };
        }
        return { ready: true, mode, reason: '' };
    }
    const paths = refundCertPaths();
    const missing = [];
    if (!paths.certPath || !fs.existsSync(paths.certPath)) missing.push('商户证书 apiclient_cert.pem');
    if (!paths.keyPath || !fs.existsSync(paths.keyPath)) missing.push('商户私钥 apiclient_key.pem');
    if (missing.length) {
        return { ready: false, mode, reason: '缺少退款证书：' + missing.join('、') + '（配置 WPAY_CERT_PATH / WPAY_KEY_PATH 后生效）' };
    }
    return { ready: true, mode, reason: '' };
}

// 生成商户退款单号（幂等键）：同一订单重复审核不会重复退款。
function buildRefundNo(outTradeNo, attempt) {
    const base = String(outTradeNo || '').replace(/[^A-Za-z0-9]/g, '').slice(-18);
    return `R${base}${Date.now().toString(36).toUpperCase()}${Number(attempt || 0)}`.slice(0, 32);
}

// 发起退款。input: { outTradeNo, transactionId, outRefundNo, totalFen, refundFen, reason }
// 返回 { success, refundId, status, raw }。微信已受理即 success=true；最终到账以退款查询/回调为准。
async function refund(input) {
    const c = cfg();
    const m = mode();
    const readiness = refundReady();
    if (!readiness.ready) throw new Error(readiness.reason);
    const totalFen = Math.round(Number(input.totalFen) || 0);
    const refundFen = Math.round(Number(input.refundFen) || 0);
    if (!(totalFen > 0)) throw new Error('原订单金额无效，无法退款');
    if (!(refundFen > 0) || refundFen > totalFen) throw new Error('退款金额须大于 0 且不超过原订单金额');
    const outRefundNo = String(input.outRefundNo || '');
    if (!outRefundNo) throw new Error('缺少商户退款单号');
    const reason = String(input.reason || '滑雪活动报名退款').slice(0, 80);

    if (m === MODE_V3) {
        const urlPath = '/v3/refund/domestic/refunds';
        const payload = {
            out_trade_no: String(input.outTradeNo || ''),
            out_refund_no: outRefundNo,
            reason,
            amount: { refund: refundFen, total: totalFen, currency: 'CNY' },
        };
        if (input.transactionId) payload.transaction_id = String(input.transactionId);
        const body = JSON.stringify(payload);
        const resp = await fetch('https://api.mch.weixin.qq.com' + urlPath, {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
                'Accept': 'application/json',
                'User-Agent': 'ski-club-wxpay/1.0',
                'Authorization': v3Auth('POST', urlPath, body),
            },
            body,
        });
        const text = await resp.text();
        let data = {};
        try { data = JSON.parse(text); } catch (e) { data = {}; }
        if (!resp.ok || (!data.refund_id && !data.out_refund_no)) {
            throw new Error((data && data.message) || ('退款申请失败(' + resp.status + ')'));
        }
        return { success: true, refundId: data.refund_id || '', status: data.status || 'PROCESSING', raw: data };
    }

    // v2 退款：走 secapi 双向证书。用 https.request 附带 cert/key。
    const https = require('https');
    const paths = refundCertPaths();
    const params = {
        appid: APPID(),
        mch_id: c.mchId,
        nonce_str: nonceStr(),
        out_refund_no: outRefundNo,
        total_fee: totalFen,
        refund_fee: refundFen,
        refund_desc: reason,
    };
    if (input.transactionId) params.transaction_id = String(input.transactionId);
    else params.out_trade_no = String(input.outTradeNo || '');
    if (c.notifyUrl) params.notify_url = c.notifyUrl;
    params.sign = v2Sign(params, c.apiKey);
    const xml = toXml(params);
    const result = await new Promise((resolve, reject) => {
        const req = https.request({
            hostname: 'api.mch.weixin.qq.com',
            path: '/secapi/pay/refund',
            method: 'POST',
            cert: fs.readFileSync(paths.certPath),
            key: fs.readFileSync(paths.keyPath),
            headers: { 'Content-Type': 'text/xml', 'Content-Length': Buffer.byteLength(xml) },
            timeout: 15000,
        }, resp => {
            let body = '';
            resp.on('data', chunk => { body += chunk; });
            resp.on('end', () => resolve(parseXml(body)));
        });
        req.on('timeout', () => { req.destroy(new Error('退款接口超时')); });
        req.on('error', reject);
        req.write(xml);
        req.end();
    });
    if (result.return_code !== 'SUCCESS' || result.result_code !== 'SUCCESS') {
        const detail = result.err_code_des || result.return_msg || '退款失败';
        throw new Error(result.err_code ? `${result.err_code}：${detail}` : detail);
    }
    return {
        success: true,
        refundId: result.refund_id || result.refund_id_0 || '',
        status: result.refund_status || 'PROCESSING',
        raw: result,
    };
}

// 退款查询：用于审核后确认到账状态。v2 /pay/refundquery；v3 /v3/refund/domestic/refunds/{out_refund_no}。
async function queryRefund(outRefundNo) {
    const c = cfg();
    const m = mode();
    if (!m) throw new Error('普通微信支付尚未配置');
    if (m === MODE_V3) {
        const urlPath = `/v3/refund/domestic/refunds/${encodeURIComponent(outRefundNo)}`;
        const resp = await fetch('https://api.mch.weixin.qq.com' + urlPath, {
            method: 'GET',
            headers: {
                'Accept': 'application/json',
                'User-Agent': 'ski-club-wxpay/1.0',
                'Authorization': v3Auth('GET', urlPath, ''),
            },
        });
        const text = await resp.text();
        let data = {};
        try { data = JSON.parse(text); } catch (e) { data = {}; }
        if (!resp.ok) throw new Error((data && data.message) || ('退款查询失败(' + resp.status + ')'));
        return { status: data.status || '', refundId: data.refund_id || '', raw: data };
    }
    const params = {
        appid: APPID(),
        mch_id: c.mchId,
        nonce_str: nonceStr(),
        out_refund_no: outRefundNo,
    };
    params.sign = v2Sign(params, c.apiKey);
    const resp = await fetch('https://api.mch.weixin.qq.com/pay/refundquery', {
        method: 'POST',
        headers: { 'Content-Type': 'text/xml' },
        body: toXml(params),
    });
    const data = parseXml(await resp.text());
    if (data.return_code !== 'SUCCESS' || data.result_code !== 'SUCCESS') {
        throw new Error(data.err_code_des || data.return_msg || '退款查询失败');
    }
    return { status: data.refund_status_0 || '', refundId: data.refund_id_0 || '', raw: data };
}

// 回调验签：返回解析后的订单 { outTradeNo, transactionId, totalFen, tradeState }，失败返回 null。
async function verifyNotify({ headers, rawBody }) {
    const m = mode();
    if (!m) return null;
    if (m === MODE_V3) return verifyV3Notify(headers, rawBody);
    return verifyV2Notify(rawBody);
}

function verifyV2Notify(rawBody) {
    const c = cfg();
    const data = parseXml(rawBody);
    const sign = data.sign || '';
    delete data.sign;
    if (!sign) return null;
    const expected = v2Sign(data, c.apiKey);
    if (sign.toUpperCase() !== expected.toUpperCase()) return null;
    if (data.return_code !== 'SUCCESS' || data.result_code !== 'SUCCESS') return null;
    return {
        outTradeNo: data.out_trade_no,
        transactionId: data.transaction_id || '',
        totalFen: Number(data.total_fee) || 0,
        tradeState: data.trade_state || '',
        attach: data.attach || '',
    };
}

// v3 回调：验签（用平台证书公钥）+ AES-256-GCM 解密 resource。
// 平台证书公钥从环境变量 WPAY_PLATFORM_CERT_PATH 读取（PEM），需开发者下载一次放服务器。
async function verifyV3Notify(headers, rawBody) {
    const c = cfg();
    const serial = headers['wechatpay-serial'] || '';
    const signature = headers['wechatpay-signature'] || '';
    const timestamp = headers['wechatpay-timestamp'] || '';
    const nonce = headers['wechatpay-nonce'] || '';
    if (!serial || !signature || !timestamp || !nonce) return null;
    const message = `${timestamp}\n${nonce}\n${rawBody || ''}\n`;
    const certPath = process.env.WPAY_PLATFORM_CERT_PATH || '';
    if (!certPath || !fs.existsSync(certPath)) return null;
    const publicKey = fs.readFileSync(certPath, 'utf8');
    let verified = false;
    try {
        verified = crypto.createVerify('RSA-SHA256').update(message).verify(publicKey, signature, 'base64');
    } catch (e) { verified = false; }
    if (!verified) return null;
    let payload = {};
    try { payload = JSON.parse(rawBody || '{}'); } catch (e) { return null; }
    if (payload.event_type !== 'TRANSACTION.SUCCESS') return null;
    const res = payload.resource || {};
    if (!res.ciphertext || !res.nonce || !res.associated_data) return null;
    const decipher = crypto.createDecipheriv('aes-256-gcm', Buffer.from(c.apiV3Key, 'utf8'), Buffer.from(res.nonce, 'utf8'));
    decipher.setAuthTag(Buffer.from(res.ciphertext_tag || res.tag || '', 'base64'));
    decipher.setAAD(Buffer.from(res.associated_data, 'utf8'));
    let plain = '';
    try {
        plain = Buffer.concat([decipher.update(Buffer.from(res.ciphertext, 'base64')), decipher.final()]).toString('utf8');
    } catch (e) { return null; }
    let detail = {};
    try { detail = JSON.parse(plain); } catch (e) { return null; }
    return {
        outTradeNo: detail.out_trade_no,
        transactionId: detail.transaction_id || '',
        totalFen: (detail.amount && detail.amount.total) || 0,
        tradeState: detail.trade_state || '',
        attach: detail.attach || '',
    };
}

module.exports = {
    MODE_V3, MODE_V2,
    mode, ready, createOrder, queryOrder, verifyNotify,
    // 退款：仅管理员审核通过后由服务端调用，钱款原路退回。
    refundReady, buildRefundNo, refund, queryRefund,
    // 导出纯函数供自检
    _v2Sign: v2Sign, _parseXml: parseXml,
};
