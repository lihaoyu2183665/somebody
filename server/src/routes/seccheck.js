// 内容安全自检接口：供微信审核举证——调用真实的内容安全 API 并返回可供录屏的结果。
// 不返回 access_token / AppSecret 等敏感信息。
const express = require('express');
const seccheck = require('../seccheck');
const { requireLogin } = require('../auth');

const router = express.Router();
const ok = data => ({ data, error: null });
const fail = message => ({ data: null, error: { message } });

// GET /api/seccheck/self-test —— 真实调用 token + msgSecCheck + imgSecCheck + mediaCheckAsync，
// 一屏返回每个接口的 errcode / suggest / checked，审核时录屏此接口的成功返回即可举证。
router.get('/self-test', requireLogin, async (req, res) => {
    try {
        const result = await seccheck.selfTest(req.openid || '');
        return res.json(ok(result));
    } catch (e) {
        return res.json(fail(e.message));
    }
});

// POST /api/seccheck/text —— 被动文本检测（管理员/前端可选调用），返回 suggest。
router.post('/text', requireLogin, async (req, res) => {
    const body = req.body || {};
    if (typeof body.content !== 'string' || !body.content.trim()) return res.json(fail('缺少检测内容'));
    try {
        const result = await seccheck.checkText(body.content, req.openid || '', body.scene || 2);
        return res.json(ok(result));
    } catch (e) {
        return res.json(fail(e.message));
    }
});

module.exports = router;
