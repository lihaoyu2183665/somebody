// 活动公开信息：报名人数统计（不泄露报名人隐私，无需登录）。
const express = require('express');
const capacity = require('../capacity');

const router = express.Router();
const ok = data => ({ data, error: null });
const fail = message => ({ data: null, error: { message } });

// GET /api/trips/:id/enrollment —— 报名界面展示「已报名 X / 限 Y 人」。
router.get('/:id/enrollment', async (req, res) => {
    try {
        const tripId = Number(req.params.id);
        if (!tripId) return res.json(fail('活动不存在'));
        const state = await capacity.enrollment(tripId);
        if (!state) return res.json(fail('活动不存在'));
        return res.json(ok(state));
    } catch (e) {
        return res.json(fail(e.message));
    }
});

module.exports = router;
