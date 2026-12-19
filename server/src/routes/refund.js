// 活动报名退款：会员申请 → 管理员审核 → 通过后服务端调用微信退款接口，钱款原路退回。
//   GET  /readiness        管理员查询退款能力（证书/私钥是否配置）
//   POST /apply            会员对自己已支付订单申请退款
//   POST /cancel           会员撤销自己的退款申请（审核前）
//   GET  /mine             会员查看自己订单的退款状态
//   GET  /applications     管理员列出全部退款申请
//   POST /review           管理员审核：通过（执行退款）/驳回；通过时可调整实际退款金额
//   POST /query            管理员查询某笔退款在微信侧的状态
//
// 安全约束：
//   - 只有订单归属人能申请/撤销；只有管理员能审核与调用退款接口。
//   - 退款金额一律服务端从订单快照校验，申请金额不得超订单金额，审核可调但仍不超订单金额。
//   - 仅 payment_status='paid' 的订单可申请；退款成功后订单改为 refunded，自动退出头像墙与统计。
//   - 商户证书/私钥只在 wxpay 层读取，不入库、不进日志、不下发前端。
const express = require('express');
const { pool, normalizeRow } = require('../db');
const { requireActive, requireAdmin } = require('../auth');
const wxpay = require('../wxpay');

const router = express.Router();
const ok = data => ({ data, error: null });
const fail = message => ({ data: null, error: { message } });

function yuan(value) {
    const n = Number(value);
    return Number.isFinite(n) ? n : 0;
}

// GET /api/refund/readiness —— 管理员查询退款能力（不暴露密钥/证书路径）。
router.get('/readiness', requireAdmin, (req, res) => {
    const state = wxpay.refundReady();
    return res.json(ok(state));
});

// POST /api/refund/apply —— 会员申请退款。
router.post('/apply', requireActive, async (req, res) => {
    try {
        const orderId = Number((req.body || {}).order_id);
        if (!orderId) return res.json(fail('缺少订单 id'));
        const amount = yuan((req.body || {}).amount);
        const reason = String((req.body || {}).reason || '').slice(0, 500);
        if (!(amount > 0)) return res.json(fail('请填写有效的退款金额'));
        if (!reason) return res.json(fail('请填写退款原因'));

        const [rows] = await pool.execute('SELECT * FROM trip_orders WHERE id = ? LIMIT 1', [orderId]);
        if (!rows.length) return res.json(fail('订单不存在'));
        const order = rows[0];
        if (order.owner_id !== req.openid) return res.json(fail('只能对自己的订单申请退款'));
        if (order.payment_status !== 'paid') return res.json(fail('该订单未支付或已退款，无法申请'));
        if (order.refund_status === 'requesting') return res.json(fail('该订单已有退款申请，请等待管理员审核'));
        if (order.refund_status === 'refunded') return res.json(fail('该订单已退款，无需重复申请'));
        if (amount > yuan(order.amount)) return res.json(fail('退款金额不能超过订单金额 ¥' + yuan(order.amount)));

        await pool.execute(
            `UPDATE trip_orders SET refund_status='requesting', refund_requested_amount=?, refund_reason=?,
             refund_requested_at=NOW(6), refund_requested_by=?, refund_reviewed_at=NULL, refund_reviewed_by=NULL,
             refund_review_note=NULL, refund_failed_reason=NULL WHERE id=? AND payment_status='paid'`,
            [amount, reason, req.openid, orderId]
        );
        return res.json(ok({ orderId, refundStatus: 'requesting' }));
    } catch (e) {
        console.error('[refund apply] ' + e.message);
        return res.json(fail(e.message || '申请退款失败，请稍后再试'));
    }
});

// POST /api/refund/cancel —— 会员撤销退款申请（审核前）。
router.post('/cancel', requireActive, async (req, res) => {
    try {
        const orderId = Number((req.body || {}).order_id);
        if (!orderId) return res.json(fail('缺少订单 id'));
        const [rows] = await pool.execute('SELECT owner_id, refund_status FROM trip_orders WHERE id = ? LIMIT 1', [orderId]);
        if (!rows.length) return res.json(fail('订单不存在'));
        if (rows[0].owner_id !== req.openid) return res.json(fail('只能撤销自己的退款申请'));
        if (rows[0].refund_status !== 'requesting') return res.json(fail('当前状态无法撤销申请'));
        await pool.execute(
            `UPDATE trip_orders SET refund_status='none', refund_requested_amount=NULL, refund_reason=NULL,
             refund_requested_at=NULL, refund_requested_by=NULL WHERE id=? AND refund_status='requesting'`,
            [orderId]
        );
        return res.json(ok({ orderId, refundStatus: 'none' }));
    } catch (e) {
        console.error('[refund cancel] ' + e.message);
        return res.json(fail(e.message || '撤销失败，请稍后再试'));
    }
});

// GET /api/refund/mine —— 会员查看自己订单的退款状态（按订单 id）。
router.get('/mine', requireActive, async (req, res) => {
    try {
        const orderId = Number(req.query.order_id);
        if (!orderId) return res.json(fail('缺少订单 id'));
        const [rows] = await pool.execute(
            'SELECT id, payment_status, refund_status, refund_requested_amount, refund_amount, refund_reason, refund_review_note, refund_failed_reason FROM trip_orders WHERE id=? AND owner_id=? LIMIT 1',
            [orderId, req.openid]
        );
        if (!rows.length) return res.json(fail('订单不存在'));
        return res.json(ok(normalizeRow(rows[0])));
    } catch (e) {
        console.error('[refund mine] ' + e.message);
        return res.json(fail(e.message || '查询失败'));
    }
});

// GET /api/refund/applications —— 管理员列出退款申请（全部状态，待审核优先）。
router.get('/applications', requireAdmin, async (req, res) => {
    try {
        const status = String(req.query.status || '');
        let sql = `SELECT t.*, m.display_name AS member_display_name
                   FROM trip_orders t LEFT JOIN members m ON m.owner_id = t.owner_id
                   WHERE t.refund_status <> 'none'`;
        const args = [];
        if (status) { sql += ' AND t.refund_status = ?'; args.push(status); }
        sql += ` ORDER BY FIELD(t.refund_status, 'requesting', 'failed', 'refunded', 'rejected'), t.refund_requested_at DESC LIMIT 200`;
        const [rows] = await pool.execute(sql, args);
        return res.json(ok((rows || []).map(normalizeRow)));
    } catch (e) {
        console.error('[refund applications] ' + e.message);
        return res.json(fail(e.message || '查询失败'));
    }
});

// POST /api/refund/review —— 管理员审核。
// action: 'approve' 通过（执行退款，可调 refund_amount）；'reject' 驳回。
router.post('/review', requireAdmin, async (req, res) => {
    try {
        const body = req.body || {};
        const orderId = Number(body.order_id);
        const action = String(body.action || '');
        if (!orderId) return res.json(fail('缺少订单 id'));
        if (['approve', 'reject'].indexOf(action) < 0) return res.json(fail('审核动作无效'));
        const note = String(body.note || '').slice(0, 500);

        const [rows] = await pool.execute('SELECT * FROM trip_orders WHERE id = ? LIMIT 1', [orderId]);
        if (!rows.length) return res.json(fail('订单不存在'));
        const order = rows[0];
        if (order.refund_status !== 'requesting' && order.refund_status !== 'failed') {
            return res.json(fail('该订单当前没有待审核的退款申请'));
        }
        if (order.payment_status !== 'paid') return res.json(fail('订单未处于已支付状态，无法退款'));
        if (!order.out_trade_no) return res.json(fail('订单缺少微信支付单号，无法原路退款'));

        const reviewer = (req.access && req.access.member && req.access.member.display_name) || req.openid;

        if (action === 'reject') {
            await pool.execute(
                `UPDATE trip_orders SET refund_status='rejected', refund_reviewed_at=NOW(6), refund_reviewed_by=?,
                 refund_review_note=? WHERE id=? AND refund_status IN ('requesting','failed')`,
                [reviewer, note, orderId]
            );
            return res.json(ok({ orderId, refundStatus: 'rejected' }));
        }

        // approve：实际退款金额管理员可调，但不得超过订单金额。
        const refundAmount = yuan(body.refund_amount !== undefined ? body.refund_amount : order.refund_requested_amount);
        const orderAmount = yuan(order.amount);
        if (!(refundAmount > 0)) return res.json(fail('请填写有效的实际退款金额'));
        if (refundAmount > orderAmount) return res.json(fail('实际退款金额不能超过订单金额 ¥' + orderAmount));

        const readiness = wxpay.refundReady();
        if (!readiness.ready) return res.json(fail('退款接口未就绪：' + readiness.reason + '。审核未通过，未发生扣款。'));

        const outRefundNo = wxpay.buildRefundNo(order.out_trade_no, orderId);
        const result = await wxpay.refund({
            outTradeNo: order.out_trade_no,
            transactionId: order.wx_order_id || '',
            outRefundNo,
            totalFen: Math.round(orderAmount * 100),
            refundFen: Math.round(refundAmount * 100),
            reason: String(note || order.refund_reason || '滑雪活动报名退款').slice(0, 80),
        });

        if (!result.success) {
            await pool.execute(
                `UPDATE trip_orders SET refund_status='failed', refund_failed_reason=?, refund_reviewed_at=NOW(6), refund_reviewed_by=? WHERE id=?`,
                ['退款接口受理失败', reviewer, orderId]
            );
            return res.json(fail('退款接口受理失败，请稍后重试'));
        }

        // 退款已受理：订单改为 refunded，退出头像墙与统计；保留原支付事实到 wx_order_id/refund_transaction_id。
        await pool.execute(
            `UPDATE trip_orders SET payment_status='refunded', refund_status='refunded', refund_amount=?,
             refund_out_no=?, refund_transaction_id=?, refund_reviewed_at=NOW(6), refund_reviewed_by=?,
             refund_review_note=?, refund_failed_reason=NULL WHERE id=? AND refund_status IN ('requesting','failed')`,
            [refundAmount, outRefundNo, result.refundId || '', reviewer, note, orderId]
        );
        return res.json(ok({
            orderId, refundStatus: 'refunded', refundId: result.refundId,
            wechatStatus: result.status, refundAmount,
        }));
    } catch (e) {
        console.error('[refund review] ' + e.message);
        // 微信接口抛错：标记失败并留下原因，不改动 payment_status（钱未退成功）。
        const orderId = Number((req.body || {}).order_id);
        if (orderId) {
            try {
                await pool.execute(
                    `UPDATE trip_orders SET refund_status='failed', refund_failed_reason=?, refund_reviewed_at=NOW(6) WHERE id=? AND refund_status IN ('requesting','failed')`,
                    [String(e.message || '退款失败').slice(0, 500), orderId]
                );
            } catch (ignore) { /* 状态回写失败不影响错误返回 */ }
        }
        return res.json(fail(e.message || '退款审核失败，请稍后再试'));
    }
});

// POST /api/refund/query —— 管理员查询某笔退款在微信侧的状态。
router.post('/query', requireAdmin, async (req, res) => {
    try {
        const orderId = Number((req.body || {}).order_id);
        if (!orderId) return res.json(fail('缺少订单 id'));
        const [rows] = await pool.execute('SELECT refund_out_no, refund_status FROM trip_orders WHERE id = ? LIMIT 1', [orderId]);
        if (!rows.length) return res.json(fail('订单不存在'));
        if (!rows[0].refund_out_no) return res.json(fail('该订单尚无退款单号'));
        const result = await wxpay.queryRefund(rows[0].refund_out_no);
        return res.json(ok(result));
    } catch (e) {
        console.error('[refund query] ' + e.message);
        return res.json(fail(e.message || '退款查询失败'));
    }
});

module.exports = router;
