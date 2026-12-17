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
