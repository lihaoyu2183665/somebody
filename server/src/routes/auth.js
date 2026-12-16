const express = require('express');
const { signToken, codeToOpenid, codeToSession, openidFromRequest, loadAccess } = require('../auth');
const adminPassword = require('../admin-password');
const { pool } = require('../db');

const router = express.Router();
const ok = data => ({ data, error: null });
const fail = message => ({ data: null, error: { message } });

// 微信登录：小程序 wx.login 拿 code → 后端换 openid → 签发 JWT。
router.post('/wechat-login', async (req, res) => {
    const body = req.body || {};
    console.log('[wechat-login] request appid=' + (body.appid || '(none)') + ' codeLen=' + String(body.code || '').length);
    const configuredAppid = process.env.WX_APPID || '';
    if (body.appid && configuredAppid && body.appid !== configuredAppid) {
        const message = '小程序AppID与后台配置不一致：客户端=' + body.appid + '，后台=' + configuredAppid + '，请用正确AppID重新预览';
        console.log('[wechat-login] rejected: ' + message);
        return res.json(fail(message));
    }
    try {
        const { openid, sessionKey } = await codeToSession(body.code);
        console.log('[wechat-login] openid=' + openid);
        // 保存 session_key 供虚拟支付用户态签名使用；失败不影响登录主流程。
        if (sessionKey) {
            try {
                await pool.execute(
                    `INSERT INTO wx_sessions (owner_id, session_key, updated_at) VALUES (?, ?, NOW(6))
                     ON DUPLICATE KEY UPDATE session_key = VALUES(session_key), updated_at = NOW(6)`,
                    [openid, sessionKey]
                );
            } catch (e) {
                console.log('[wechat-login] session_key 保存失败（不影响登录）: ' + e.message);
            }
        }
        const token = signToken(openid);
        return res.json(ok({ token, user: { id: openid, name: '' } }));
    } catch (e) {
        console.log('[wechat-login] failed: ' + (e.message || '微信登录失败'));
        return res.json(fail(e.message || '微信登录失败'));
    }
});

// 网页管理后台登录：账号密码（超级管理员 / 管理员）。
router.post('/admin-login', async (req, res) => {
    const { username, password } = req.body || {};
    const adminUser = process.env.ADMIN_USER || 'admin';
    const adminPass = process.env.ADMIN_PASSWORD || 'skiclub2026';
    if (!adminPassword.verify(username, password, adminUser, adminPass)) {
        return res.json(fail('账号或密码错误'));
    }
    // 网页管理员绑定高级管理员身份，拥有最高权限。
    const { pool } = require('../db');
    const [rows] = await pool.execute("SELECT owner_id FROM members WHERE role = 'super_admin' LIMIT 1");
    const openid = rows.length ? rows[0].owner_id : 'wx:admin';
    return res.json(ok({ token: signToken(openid), user: { id: openid, name: '俱乐部管理员' } }));
});

// 网页后台密码状态：仅超级管理员可读（不含明文/哈希）。
router.get('/admin/password-status', async (req, res) => {
    try {
        const openid = openidFromRequest(req);
        const access = await loadAccess(openid);
        if (!access.isSuperAdmin) return res.json(fail('仅超级管理员可查看'));
        return res.json(ok(adminPassword.status()));
    } catch (e) {
        return res.json(fail(e.message || '查询失败'));
    }
});

// 修改后台登录密码：仅超级管理员，需校验原密码，写入加盐哈希文件。
router.post('/admin/change-password', async (req, res) => {
    try {
        const openid = openidFromRequest(req);
        const access = await loadAccess(openid);
        if (!access.isAdmin) return res.json(fail('仅管理员可用'));
        if (!access.isSuperAdmin) return res.json(fail('仅超级管理员可修改登录密码'));
        const adminUser = process.env.ADMIN_USER || 'admin';
        const adminPass = process.env.ADMIN_PASSWORD || 'skiclub2026';
        const { oldPassword, newPassword } = req.body || {};
        if (!adminPassword.verify(adminUser, oldPassword, adminUser, adminPass)) {
            return res.json(fail('原密码不正确'));
        }
        const result = adminPassword.update(adminUser, newPassword);
        return res.json(ok({ changed: true, updated_at: result.updated_at }));
    } catch (e) {
        return res.json(fail(e.message || '修改失败'));
    }
});

// getSession：从 token 还原会话 + 会员档案，形状对齐云端 getSession()。
router.get('/session', async (req, res) => {
    const openid = openidFromRequest(req);
    if (!openid) return res.json(ok(null));
    const access = await loadAccess(openid);
    return res.json(ok({ token: req.headers.authorization.replace(/^Bearer\s+/i, ''), user: { id: openid, name: access.member ? access.member.display_name : '' }, member: access.member }));
});

router.post('/logout', (req, res) => res.json(ok(true)));

module.exports = router;
