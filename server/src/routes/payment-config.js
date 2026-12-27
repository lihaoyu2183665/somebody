/* 网页后台「支付配置」接口——仅超级可用，且修改需再次验证后台登录密码。
   能力：查看当前商户号/回调地址/密钥配置状态；修改商户号或 APIv2 密钥并重启服务使其生效。
   安全约束：
   - 双重校验：isSuperAdmin + 后台密码（与 change-password 同级）。
   - 密钥不明文下发/不进日志；GET 只返回是否已配置。
   - 参数强校验：商户号 10 位数字；API 密钥 32 位数字字母。
   - 重启延迟到响应发出之后，避免中断当前请求。 */

const express = require('express');
const { spawn } = require('child_process');
const { requireAdmin, loadAccess, openidFromRequest } = require('../auth');
const envConfig = require('../env-config');
const apiKeyGen = require('../api-key');
const config = require('../config');
const adminPassword = require('../admin-password');

const router = express.Router();
const ok = data => ({ data, error: null });
const fail = message => ({ data: null, error: { message } });

const MCH_RE = /^\d{10}$/;
const APIKEY_RE = /^[A-Za-z0-9]{32}$/;

function requireSuper(req, res, next) {
    if (!req.access.isSuperAdmin) return res.json(fail('仅超级管理员可管理支付配置'));
    next();
}

// GET 当前配置状态（密钥脱敏）。
router.get('/', requireAdmin, requireSuper, (req, res) => {
    try {
        const file = envConfig.envPath();
        const mchId = envConfig.readKey(file, 'WPAY_MCH_ID');
        const apiKey = envConfig.readKey(file, 'WPAY_API_KEY');
        const notifyUrl = envConfig.readKey(file, 'WPAY_NOTIFY_URL') || (config.wxPay && config.wxPay.notifyUrl) || '';
        return res.json(ok({
            mchId,
            notifyUrl,
            apiKeyConfigured: !!apiKey,
            apiKeyMasked: apiKey ? (apiKey.slice(0, 4) + '****' + apiKey.slice(-4)) : '',
            mode: (require('../wxpay').mode()) || '',
        }));
    } catch (e) {
        return res.json(fail(e.message || '读取配置失败'));
    }
});

// POST 生成一个新的 APIv2 密钥（无副作用：只返回随机串，不读取/不改动现有配置）。
// 仅超级管理员可用；生成结果需用户复制到商户平台设置，并填入下方表单保存才会生效。
router.post('/generate-key', requireAdmin, requireSuper, (req, res) => {
    return res.json(ok({ apiKey: apiKeyGen.generateApiKey() }));
});

// POST 修改配置。password 为后台登录密码（二次确认）。
router.post('/', requireAdmin, requireSuper, async (req, res) => {
    try {
        const { mchId, apiKey, password } = req.body || {};
        const adminUser = process.env.ADMIN_USER || 'admin';
        const adminPass = process.env.ADMIN_PASSWORD || 'skiclub2026';
        const openid = openidFromRequest(req);
        const access = await loadAccess(openid);
        if (!access.isSuperAdmin) return res.json(fail('仅超级管理员可修改支付配置'));
        if (!adminPassword.verify(adminUser, password, adminUser, adminPass)) {
            return res.json(fail('后台密码不正确，未作任何更改'));
        }
        const hasMch = mchId !== undefined && mchId !== null && String(mchId).trim() !== '';
        const hasKey = apiKey !== undefined && apiKey !== null && String(apiKey).trim() !== '';
        if (!hasMch && !hasKey) return res.json(fail('请填写商户号或 API 密钥'));
        if (hasMch && !MCH_RE.test(String(mchId).trim())) {
            return res.json(fail('商户号须为 10 位数字'));
        }
        if (hasKey && !APIKEY_RE.test(String(apiKey).trim())) {
            return res.json(fail('API 密钥须为 32 位数字或字母'));
        }
        const entries = {};
        if (hasMch) entries.WPAY_MCH_ID = String(mchId).trim();
        if (hasKey) entries.WPAY_API_KEY = String(apiKey).trim();
        envConfig.writeKeys(envConfig.envPath(), entries);

        // 响应发出后再重启：让本次请求先成功返回，前端能展示「已保存，正在重启」。
        const restart = () => {
            try {
                // 用 cmd /c 执行整条命令串；用 ping 代替 timeout（后台无控制台时 timeout 会立即失败），
                // 停稳后启动并在未起来时再补启动一次，避免服务停在 STOPPED 导致后台接口 502。
                const cmd = 'net stop ski-api /y & ping -n 4 127.0.0.1 >nul & (sc query ski-api | findstr /I "RUNNING" || net start ski-api) & ping -n 3 127.0.0.1 >nul & (sc query ski-api | findstr /I "RUNNING" || net start ski-api)';
                const child = spawn('cmd.exe', ['/c', cmd], {
                    detached: true, stdio: 'ignore', windowsHide: true,
                });
                child.unref();
            } catch (e) { /* 重启失败只记录，配置已落盘，可手动重启 */ console.error('[paycfg restart] ' + e.message); }
        };
        setTimeout(restart, 800);

        return res.json(ok({
            saved: Object.keys(entries),
            restarting: true,
            message: '配置已保存，服务正在重启，请稍候约 5 秒后重新进入本页验证。',
        }));
    } catch (e) {
        return res.json(fail(e.message || '保存失败'));
    }
});

module.exports = router;
