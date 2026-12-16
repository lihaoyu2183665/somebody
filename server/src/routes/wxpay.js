// 普通微信支付（JSAPI）· 服务端接口——线下实体服务收款，iOS 无需苹果 IAP。
//   GET  /readiness  前端查询普通支付能力是否就绪
//   POST /order      报名下单：服务端定价建单 + JSAPI 下单，返回 payParams 供 wx.requestPayment
//   POST /notify     支付回调：验签 → 幂等 → 标记订单已支付（v3 JSON / v2 XML）
//   POST /query      兜底查单：前端 success 后确认到账（管理员）
//
// 安全约束：与 virtualpay 一致——服务端定价、名额校验、回调验签、幂等发货、敏感值不入库。
const express = require('express');
const config = require('../config');
const { pool, normalizeRow } = require('../db');
const { requireActive, requireAdmin } = require('../auth');
const wxpay = require('../wxpay');
const capacity = require('../capacity');

const router = express.Router();
const ok = data => ({ data, error: null });
const fail = message => ({ data: null, error: { message } });

function yuanToFen(yuan) {
    const n = Number(yuan);
    return Number.isFinite(n) ? Math.round(n * 100) : 0;
}

function normalizeParticipants(list) {
    if (!Array.isArray(list)) return [];
    return list.slice(0, 50).map(row => ({
        name: String((row && row.name) || '').slice(0, 64),
        idCardNo: row && row.idCardNo ? String(row.idCardNo).slice(0, 32) : '',
        phone: row && row.phone ? String(row.phone).slice(0, 20) : '',
        gender: row && row.gender ? String(row.gender).slice(0, 8) : '',
    })).filter(row => !!row.name);
}

// 幂等发货：同一订单重复通知只落一次。
async function deliver(outTradeNo, transactionId, paidAt) {
    const [rows] = await pool.execute('SELECT id, payment_status FROM trip_orders WHERE out_trade_no = ? LIMIT 1', [outTradeNo]);
    if (!rows.length) return false;
    if (rows[0].payment_status === 'paid') return false;
    await pool.execute(
        `UPDATE trip_orders SET payment_status='paid', paid_at=?, paid_by='wxpay', wx_order_id=?, payment_method='online'
         WHERE id=? AND payment_status<>'paid'`,
        [paidAt, transactionId || null, rows[0].id]
    );
    return true;
}

// GET /api/wxpay/readiness
router.get('/readiness', (req, res) => {
    const mode = wxpay.mode();
    const c = config.wxPay || {};
    const reasons = [];
    if (!c.mchId) reasons.push('缺少商户号');
    if (!mode) reasons.push('未配置支付密钥（v3 或 v2）');
    if (!c.notifyUrl) reasons.push('缺少回调地址');
    if (!process.env.WX_APPID) reasons.push('缺少小程序 AppID');
    return res.json(ok({ ready: !!mode && reasons.length === 0, mode: mode || '', reason: reasons.join('；') }));
});

// POST /api/wxpay/order
router.post('/order', requireActive, async (req, res) => {
    try {
        if (!wxpay.ready()) return res.json(fail('在线支付尚未开放，当前按线下收款登记'));
        const body = req.body || {};
        const tripId = Number(body.trip_id);
        const optionId = Number(body.option_id);
        const participants = normalizeParticipants(body.participants);
        const quantity = participants.length ? participants.length : Math.max(1, Math.floor(Number(body.quantity) || 1));
        if (!tripId || !optionId) return res.json(fail('缺少活动或价格档位'));

        const cap = await capacity.checkCapacity(tripId, quantity);
        if (!cap.ok) return res.json(fail(cap.reason));

        const [options] = await pool.execute(
            'SELECT id, trip_id, name, price FROM trip_price_options WHERE id = ? LIMIT 1', [optionId]
        );
        if (!options.length || Number(options[0].trip_id) !== tripId) return res.json(fail('价格档位不存在或不属于该活动'));
        const option = options[0];
        const unitFen = yuanToFen(option.price);
        if (unitFen <= 0) return res.json(fail('该档位未设置有效价格，无法在线支付'));
        const totalFen = unitFen * quantity;

        const outTradeNo = buildOutTradeNo(`W${tripId}`);
        const amount = totalFen / 100;
        const first = participants[0] || {
            name: String(body.participant_name || ''), idCardNo: String(body.participant_id_card || ''),
            phone: String(body.participant_phone || body.contact_phone || ''), gender: String(body.participant_gender || ''),
        };

        // 先建单落库（待支付），再向微信下单；微信下单失败时删除该单，避免脏数据占名额。
        await pool.execute(
            `INSERT INTO trip_orders
             (owner_id, owner_name, trip_id, option_id, option_name, unit_price, quantity, amount,
              contact_name, contact_phone, participant_name, participant_id_card, participant_phone,
              participant_gender, participants_json, status, payment_method, payment_status, note, out_trade_no, created_at)
             VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,NOW(6))`,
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
                'pending', 'online', 'unpaid',
                String(body.note || '').slice(0, 2000),
                outTradeNo,
            ]
        );
        try {
            const result = await wxpay.createOrder({
                description: `滑雪活动报名-${String(option.name || tripId).slice(0, 40)}`,
                outTradeNo,
                totalFen,
                openidRaw: req.openid,
                attach: String(body.attach_seed || '').slice(0, 24),
            });
            const [rows] = await pool.execute('SELECT * FROM trip_orders WHERE out_trade_no = ? LIMIT 1', [outTradeNo]);
            return res.json(ok({
                order: normalizeRow(rows[0]),
                payParams: result.payParams,
                mode: result.mode,
                payableAmount: amount,
            }));
        } catch (payErr) {
            await pool.execute('DELETE FROM trip_orders WHERE out_trade_no = ? AND payment_status = "unpaid"', [outTradeNo]);
            throw payErr;
        }
    } catch (e) {
        console.error('[wxpay order] ' + e.message);
        return res.json(fail(e.message || '下单失败，请稍后再试'));
    }
});

function buildOutTradeNo(prefix) {
    const d = new Date();
    const p = n => String(n).padStart(2, '0');
    const stamp = `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`;
    const rand = Math.floor(Math.random() * 100000).toString().padStart(5, '0');
    return `SK${prefix}${stamp}${rand}`;
}

// POST /api/wxpay/notify —— v3 为 JSON、v2 为 XML，统一验签后幂等发货。
router.post('/notify', async (req, res) => {
    try {
        const rawBody = req.rawBody || (typeof req.body === 'string' ? req.body : JSON.stringify(req.body || {}));
        const headers = {};
        Object.keys(req.headers).forEach(k => { headers[k.toLowerCase()] = req.headers[k]; });
        const payload = await wxpay.verifyNotify({ headers, rawBody });
        if (!payload || !payload.outTradeNo) {
            // v3 要求失败返回 401；v2 返回 FAIL。统一用 200 + fail 避免微信无限重试过多。
            if (wxpay.mode() === wxpay.MODE_V3) return res.status(401).json({ code: 'SIGN_ERROR', message: '验签失败' });
            return res.status(200).type('text/xml').send('<xml><return_code><![CDATA[FAIL]]></return_code><return_msg><![CDATA[验签失败]]></return_msg></xml>');
        }
        if (payload.tradeState && payload.tradeState !== 'SUCCESS') return notifyAck(res, true);
        const paidAt = new Date().toISOString().slice(0, 23).replace('T', ' ');
        const delivered = await deliver(payload.outTradeNo, payload.transactionId, paidAt);
        console.log(`[wxpay notify] ${delivered ? 'delivered' : 'duplicate/ignored'} outTradeNo=${payload.outTradeNo} tx=${payload.transactionId} fen=${payload.totalFen}`);
        return notifyAck(res, true);
    } catch (e) {
        console.error('[wxpay notify] ' + e.message);
        return notifyAck(res, false);
    }
});

function notifyAck(res, success) {
    if (wxpay.mode() === wxpay.MODE_V3) {
        return res.status(200).json({ code: success ? 'SUCCESS' : 'FAIL', message: success ? '成功' : '失败' });
    }
    return res.status(200).type('text/xml').send(
        `<xml><return_code><![CDATA[${success ? 'SUCCESS' : 'FAIL'}]]></return_code><return_msg><![CDATA[${success ? 'OK' : 'FAIL'}]]></return_msg></xml>`
    );
}

// POST /api/wxpay/query —— 兜底查单（管理员或本人），查到已支付则补发货。
router.post('/query', requireActive, async (req, res) => {
    try {
        const orderId = Number((req.body || {}).order_id);
        if (!orderId) return res.json(fail('缺少订单 id'));
        const [rows] = await pool.execute('SELECT * FROM trip_orders WHERE id = ? LIMIT 1', [orderId]);
        if (!rows.length) return res.json(fail('订单不存在'));
        const order = rows[0];
        if (!order.out_trade_no) return res.json(fail('订单没有业务单号'));
        const isAdmin = !!(req.access && req.access.role === 'super_admin');
        if (!isAdmin && order.owner_id !== req.openid) return res.json(fail('无权查询该订单'));
        const result = await wxpay.queryOrder(order.out_trade_no);
        if (result.paid) {
            const paidAt = new Date().toISOString().slice(0, 23).replace('T', ' ');
            await deliver(order.out_trade_no, result.transactionId, paidAt);
        }
        return res.json(ok(result));
    } catch (e) {
        console.error('[wxpay query] ' + e.message);
        return res.json(fail(e.message || '查单失败'));
    }
});

module.exports = router;
