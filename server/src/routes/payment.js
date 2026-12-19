const express = require('express');
const { pool, normalizeRow, normalizeRows } = require('../db');
const { requireAdmin } = require('../auth');

const router = express.Router();
const ok = data => ({ data, error: null });
const fail = message => ({ data: null, error: { message } });

// 管理员确认 / 撤销收款（线上支付回调失败时的兜底操作）。
router.post('/order/:id/paid', requireAdmin, async (req, res) => {
    try {
        const paid = !!(req.body || {}).paid;
        const [current] = await pool.execute('SELECT payment_status, refund_status FROM trip_orders WHERE id = ? LIMIT 1', [req.params.id]);
        if (!current.length) return res.json(fail('订单不存在'));
        // 已退款的订单不能被「确认收款」重新置为已支付，避免钱退回后报名又生效。
        if (current[0].payment_status === 'refunded') return res.json(fail('该订单已退款，不能重新确认收款'));
        const paidAt = paid ? new Date().toISOString().slice(0, 23).replace('T', ' ') : null;
        await pool.execute(
            'UPDATE trip_orders SET payment_status = ?, paid_at = ?, paid_by = ? WHERE id = ?',
            [paid ? 'paid' : 'unpaid', paidAt, paid ? req.openid : null, req.params.id]
        );
        const [rows] = await pool.execute('SELECT * FROM trip_orders WHERE id = ?', [req.params.id]);
        return res.json(ok(normalizeRow(rows[0])));
    } catch (e) {
        return res.json(fail(e.message));
    }
});

module.exports = router;
