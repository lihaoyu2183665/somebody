const express = require('express');
const { pool } = require('../db');
const { requireActive } = require('../auth');
const achievements = require('../achievements');

const router = express.Router();

function ok(data) { return { data, error: null }; }
function fail(message) { return { data: null, error: { message } }; }

// GET /api/achievements/me —— 四款成就状态 + 当前头像框。
// 进入资料页时调用，顺带补算历史数据，保证老会员也能拿到应得的成就。
router.get('/me', requireActive, async (req, res) => {
    try {
        await achievements.sync(req.openid);
        const [list, storedFrame] = await Promise.all([
            achievements.listFor(req.openid),
            achievements.activeFrame(req.openid),
        ]);
        // 卸任管理员的 active_frame 可能残留，按当前解锁状态裁剪后再下发。
        const activeFrame = list.some(item => item.key === storedFrame && item.unlocked) ? storedFrame : '';
        return res.json(ok({ list, activeFrame }));
    } catch (e) {
        return res.json(fail(e.message));
    }
});

// POST /api/achievements/frame —— 选择头像框；key 传空字符串表示不使用头像框。
// 服务端重新校验解锁状态，防止前端绕过展示限制。
router.post('/frame', requireActive, async (req, res) => {
    try {
        const key = String((req.body && req.body.key) || '');
        if (key !== '' && achievements.KEYS.indexOf(key) < 0) return res.json(fail('未知的头像框'));
        if (key !== '') {
            await achievements.sync(req.openid);
            const list = await achievements.listFor(req.openid);
            const chosen = list.find(item => item.key === key);
            // 管理员框按当前角色实时判定，卸任后不允许再选，给出明确提示。
            if (key === achievements.ADMIN_KEY && !chosen.unlocked) {
                return res.json(fail('仅在职管理员可使用该头像框'));
            }
            if (!chosen || !chosen.unlocked) {
                return res.json(fail('尚未解锁该成就，无法使用对应头像框'));
            }
        }
        await pool.execute('UPDATE members SET active_frame = ? WHERE owner_id = ?', [key || null, req.openid]);
        return res.json(ok({ activeFrame: key }));
    } catch (e) {
        return res.json(fail(e.message));
    }
});

module.exports = router;
