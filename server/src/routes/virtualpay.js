// 微信小程序虚拟支付 · 服务端接口。
//   POST /order   报名下单：服务端定价、建单、签名，返回 payData 供前端 wx.requestVirtualPayment
//   GET  /notify  消息推送 URL 校验（微信配置回调地址时的一次性 GET）
//   POST /notify  发货推送：验签 → 幂等 → 标记订单已支付，返回 XML
//   POST /query   兜底查单：转发 /xpay/query_order（管理员触发），查到已支付则补发货
//
// 安全约束：
//   - 金额始终以服务端 trip_price_options 为准，绝不信任前端传来的价格/goodsPrice。
//   - 道具按「单价（分）」从 vpay-goods.json 查 productId，份数走 buyQuantity。
//   - session_key 只从 wx_sessions 按登录 openid 取，不下发、不进日志。
//   - 发货以 wx_order_id 幂等；验签失败一律拒绝，不写库。
const express = require('express');
const config = require('../config');
const { pool, normalizeRow } = require('../db');
const { requireActive, requireAdmin } = require('../auth');
const vp = require('../virtual-pay');
const capacity = require('../capacity');
const dataRoutes = require('./data');

const router = express.Router();
const ok = data => ({ data, error: null });
const fail = message => ({ data: null, error: { message } });

// 把内部 openid（wx:xxx）转成微信原始 openid（查单/推送比对用）。
function rawOpenid(openid) {
    return String(openid || '').replace(/^wx:/, '');
}

function yuanToFen(yuan) {
    const n = Number(yuan);
    return Number.isFinite(n) ? Math.round(n * 100) : 0;
}

// 规范化前端传来的报名人明细：只保留四个实名字段，最多 50 人，防止超大 JSON。
// 返回 [{name, idCardNo, phone, gender}, ...]；空数组表示未提供（兼容旧版单人下单）。
function normalizeParticipants(list) {
    if (!Array.isArray(list)) return [];
    return list.slice(0, 50).map(row => ({
        name: String((row && row.name) || '').slice(0, 64),
        idCardNo: row && row.idCardNo ? String(row.idCardNo).slice(0, 32) : '',
        phone: row && row.phone ? String(row.phone).slice(0, 20) : '',
        gender: row && row.gender ? String(row.gender).slice(0, 8) : '',
    })).filter(row => !!row.name);
}

// 从 wx_sessions 取 session_key；缺失时下单不可用（用户态签名无法生成）。
async function loadSessionKey(openid) {
    const [rows] = await pool.execute('SELECT session_key FROM wx_sessions WHERE owner_id = ? LIMIT 1', [openid]);
    return rows.length ? rows[0].session_key : '';
}

// 幂等发货：同一 wx_order_id 重复推送只落一次。返回是否新发货。
async function deliver(orderId, wxOrderId, paidAt) {
    const [rows] = await pool.execute('SELECT id, owner_id, payment_status FROM trip_orders WHERE id = ? LIMIT 1', [orderId]);
    if (!rows.length) return false;
    if (rows[0].payment_status === 'paid') return false;
    // 已退款订单不再被延迟到达的支付推送重新认账。
    if (rows[0].payment_status === 'refunded') return false;
    await pool.execute(
        `UPDATE trip_orders SET payment_status = 'paid', paid_at = ?, paid_by = 'wxpay', wx_order_id = ?, payment_method = 'online'
         WHERE id = ? AND payment_status <> 'paid' AND payment_status <> 'refunded'`,
        [paidAt, wxOrderId || null, orderId]
    );
    if (rows[0].owner_id) {
        try { await require('../achievements').sync(rows[0].owner_id); } catch (e) { /* 成就失败不影响发货 */ }
    }
    return true;
}

// GET /api/virtualpay/readiness —— 前端查询在线支付能力是否就绪。
// 只有 OfferID+AppKey+道具+发货回调 Token 全部配置，且环境为现网(env=0)时才 ready=true，
// 让前端据此决定走在线支付还是维持线下报名，避免配置未完成时误拉起支付。
router.get('/readiness', (req, res) => {
    const vpCfg = config.virtualPay || {};
    const goods = vp.loadGoodsCatalog().filter(g => Number(g.priceFen) > 0 && !!g.productId);
    const reasons = [];
    if (!vpCfg.offerId) reasons.push('缺少 OfferID');
    if (!vpCfg.appKey) reasons.push('缺少 AppKey');
    if (goods.length === 0) reasons.push('未配置支付道具');
    if (!vpCfg.pushToken) reasons.push('未配置发货回调验签 Token');
    if (vpCfg.env !== 0) reasons.push('当前为沙箱环境');
    const ready = reasons.length === 0;
    return res.json(ok({
        ready,
        reason: reasons.join('；'),
        env: vpCfg.env,
        productCount: goods.length,
        payableAmounts: goods.map(g => Number(g.priceFen)),
    }));
});

// POST /api/virtualpay/order —— 报名下拉起在线支付
router.post('/order', requireActive, async (req, res) => {
    try {
        const vpCfg = config.virtualPay || {};
        if (!vpCfg.offerId || !vpCfg.appKey || vpCfg.env !== 0) {
            return res.json(fail('在线支付尚未开放，当前按线下收款登记'));
        }
        const body = req.body || {};
        const tripId = Number(body.trip_id);
        const optionId = Number(body.option_id);
        const participants = normalizeParticipants(body.participants);
        // 人数以服务端解析出的报名人明细为准，不信任前端单独传的 quantity（防篡改少付）。
        const quantity = participants.length ? participants.length : Math.max(1, Math.floor(Number(body.quantity) || 1));
        if (!tripId || !optionId) return res.json(fail('缺少活动或价格档位'));

        // 报名截止：过期活动不建单、不拉起支付（防绕过前端直接调下单接口）。
        const signupOpen = await capacity.checkSignupOpen(tripId);
        if (!signupOpen.ok) return res.json(fail(signupOpen.reason));
        // 名额校验：建单即占位，超出总名额直接拒绝，不建单也不拉起支付（防超卖）。
        const cap = await capacity.checkCapacity(tripId, quantity);
        if (!cap.ok) return res.json(fail(cap.reason));
        // 活动配置的报名信息必须全部补齐（含会员档案缺失需手填的项）。
        const signupError = await dataRoutes.validateOrderSignupFields(tripId, body);
        if (signupError) return res.json(fail(signupError));

        // 服务端读档位真实单价，杜绝前端篡改金额。
        const [options] = await pool.execute(
            'SELECT id, trip_id, name, price FROM trip_price_options WHERE id = ? LIMIT 1',
            [optionId]
        );
        if (!options.length || Number(options[0].trip_id) !== tripId) return res.json(fail('价格档位不存在或不属于该活动'));
        const option = options[0];
        const unitFen = yuanToFen(option.price);
        if (unitFen <= 0) return res.json(fail('该档位未设置有效价格，无法在线支付'));

        // 按单价查道具；没建对应价格的道具就明确告知，不误判可用。
        const goods = vp.findGoodsByPriceFen(unitFen);
        if (!goods) return res.json(fail(`单价 ¥${option.price} 尚未配置支付道具，请联系俱乐部`));

        // 登录态取 session_key。
        const sessionKey = await loadSessionKey(req.openid);
        if (!sessionKey) return res.json(fail('登录态已过期，请退出后重新登录再支付'));

        const outTradeNo = vp.buildOutTradeNo(`T${tripId}`);
        const attach = JSON.stringify({ orderSeed: String(body.attach_seed || '').slice(0, 24) });
        const payInput = {
            offerId: config.virtualPay.offerId,
            productId: goods.productId,
            goodsPrice: unitFen,          // 单价（分），与后台道具价格一致
            buyQuantity: quantity,        // 份数
            env: config.virtualPay.env,
            outTradeNo,
            attach,
        };
        const payData = vp.buildPayData(payInput, sessionKey);

        // 建单落库：状态待支付，线上渠道。
        // 第一人写回 participant_* 兼容字段（名单/详情旧逻辑可读），全量明细写 participants_json。
        const amount = (unitFen * quantity) / 100;
        const first = participants[0] || {
            name: String(body.participant_name || ''), idCardNo: String(body.participant_id_card || ''),
            phone: String(body.participant_phone || body.contact_phone || ''), gender: String(body.participant_gender || ''),
        };
        await pool.execute(
            `INSERT INTO trip_orders
             (owner_id, owner_name, trip_id, option_id, option_name, unit_price, quantity, amount,
              contact_name, contact_phone, participant_name, participant_id_card, participant_phone,
              participant_gender, participants_json, signup_fields_json, status, payment_method, payment_status, note, out_trade_no, created_at)
             VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,NOW(6))`,
            [
                req.openid, (req.access.member && req.access.member.display_name) || '',
                tripId, optionId, option.name || '', Number(option.price), quantity, amount,
                String(body.contact_name || '').slice(0, 128),
                String(body.contact_phone || '').slice(0, 64),
                first.name.slice(0, 128) || null,
                first.idCardNo ? first.idCardNo.slice(0, 64) : null,
                (first.phone || String(body.contact_phone || '')).slice(0, 64),
                first.gender ? first.gender.slice(0, 16) : null,
                participants.length ? JSON.stringify(participants) : null,
                String(body.signup_fields_json || '').slice(0, 8000) || null,
                'pending', 'online', 'unpaid',
                String(body.note || '').slice(0, 2000),
                outTradeNo,
            ]
        );
        const [rows] = await pool.execute('SELECT * FROM trip_orders WHERE out_trade_no = ? LIMIT 1', [outTradeNo]);
        return res.json(ok({
            order: normalizeRow(rows[0]),
            payData,
            payableAmount: amount,
            productName: goods.name,
        }));
    } catch (e) {
        console.error('[vpay order] ' + e.message);
        return res.json(fail(e.message || '下单失败'));
    }
});

// GET /api/virtualpay/notify —— 微信配置消息推送时的 URL 校验。
router.get('/notify', (req, res) => {
    const { signature, timestamp, nonce, echostr } = req.query;
    const expected = vp.calcPushSignature(config.virtualPay.pushToken, timestamp, nonce);
    if (!signature || expected !== signature) return res.status(403).send('invalid signature');
    return res.type('text/plain').send(String(echostr || ''));
});

// POST /api/virtualpay/notify —— 发货推送（验签 + 幂等 + 回 XML）。
router.post('/notify', async (req, res) => {
    try {
        const { signature, timestamp, nonce } = req.query;
        const expected = vp.calcPushSignature(config.virtualPay.pushToken, timestamp, nonce);
        if (!signature || expected !== signature) return res.status(403).send('invalid signature');

        const payload = vp.parsePushBody(req.body);
        if (!payload) return sendDeliverResult(res, false, 'empty body');
        const event = payload.Event || payload.event;
        if (event !== 'xpay_goods_deliver_notify') return sendDeliverResult(res, true, 'ignored event');

        const outTradeNo = String(payload.OutTradeNo || payload.out_trade_no || '');
        const payInfo = payload.WeChatPayInfo || payload.wechat_pay_info || {};
        const wxOrderId = String(payInfo.MchOrderNo || payload.MchOrderNo || '');
        const openidRaw = String(payload.OpenId || payload.openid || '');
        const goods = payload.GoodsInfo || payload.goods_info || {};
        const productId = String(goods.ProductId || goods.product_id || '');
        const quantity = Number(goods.Quantity || goods.quantity || 1);

        if (!outTradeNo || !productId || !openidRaw) return sendDeliverResult(res, false, 'missing fields');

        // 定位订单：优先业务单号；校验 openid 与道具，防止张冠李戴。
        const [rows] = await pool.execute('SELECT * FROM trip_orders WHERE out_trade_no = ? LIMIT 1', [outTradeNo]);
        if (!rows.length) return sendDeliverResult(res, false, 'order not found');
        const order = rows[0];
        if (rawOpenid(order.owner_id) !== openidRaw) return sendDeliverResult(res, false, 'openid mismatch');

        const [optRows] = await pool.execute('SELECT price FROM trip_price_options WHERE id = ? LIMIT 1', [order.option_id]);
        const unitFen = optRows.length ? yuanToFen(optRows[0].price) : 0;
        const catalog = vp.loadGoodsCatalog().find(g => g.productId === productId && Number(g.priceFen) === unitFen);
        if (!catalog) return sendDeliverResult(res, false, 'product mismatch');

        const paidAt = new Date().toISOString().slice(0, 23).replace('T', ' ');
        await deliver(order.id, wxOrderId, paidAt);   // 幂等：已支付则直接返回成功
        console.log(`[vpay notify] delivered order=${order.id} outTradeNo=${outTradeNo} wxOrderId=${wxOrderId} qty=${quantity}`);
        return sendDeliverResult(res, true, 'ok');
    } catch (e) {
        console.error('[vpay notify] ' + e.message);
        return sendDeliverResult(res, false, 'server error');
    }
});

function sendDeliverResult(res, success, message) {
    // 微信要求 HTTP 200 + XML；ErrCode=0 表示成功，非 0 会触发重试（最多 15 次）。
    const code = success ? 0 : 1;
    res.status(200).type('application/xml').send(
        `<xml><ErrCode>${code}</ErrCode><ErrMsg><![CDATA[${message}]]></ErrMsg></xml>`
    );
}

// POST /api/virtualpay/query —— 兜底查单（管理员），查到已支付则补发货。
router.post('/query', requireAdmin, async (req, res) => {
    try {
        const orderId = Number((req.body || {}).order_id);
        if (!orderId) return res.json(fail('缺少订单 id'));
        const [rows] = await pool.execute('SELECT * FROM trip_orders WHERE id = ? LIMIT 1', [orderId]);
        if (!rows.length) return res.json(fail('订单不存在'));
        const order = rows[0];
        if (!order.out_trade_no) return res.json(fail('订单没有业务单号'));

        const raw = rawOpenid(order.owner_id);
        const sessionKey = await loadSessionKey(order.owner_id);
        if (!sessionKey) return res.json(fail('该用户 session_key 已失效，无法查单，请其重新登录后由推送自动发货'));

        const bodyText = vp.buildQueryBody(raw, order.out_trade_no, config.virtualPay.env);
        const paySig = vp.calcBPaySig(vp.URI_QUERY_ORDER, bodyText);
        const signature = vp.calcSignature(bodyText, sessionKey);
        const tokenUrl = `https://api.weixin.qq.com/cgi-bin/token?grant_type=client_credential&appid=${encodeURIComponent(process.env.WX_APPID || '')}&secret=${encodeURIComponent(process.env.WX_SECRET || '')}`;
        const tokenResp = await fetch(tokenUrl);
        const tokenData = await tokenResp.json();
        if (!tokenData.access_token) return res.json(fail('获取 access_token 失败：' + (tokenData.errmsg || '未知错误')));

        const queryUrl = `https://api.weixin.qq.com${vp.URI_QUERY_ORDER}?access_token=${encodeURIComponent(tokenData.access_token)}&pay_sig=${encodeURIComponent(paySig)}&signature=${encodeURIComponent(signature)}`;
        const queryResp = await fetch(queryUrl, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: bodyText,
        });
        const result = await queryResp.json();
        return res.json(ok(result));
    } catch (e) {
        console.error('[vpay query] ' + e.message);
        return res.json(fail(e.message || '查单失败'));
    }
});

module.exports = router;
