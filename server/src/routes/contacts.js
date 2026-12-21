// 联系我们：公开展示俱乐部联系人，无需登录。
// 只按配置的会员 owner_id 读取展示型字段（昵称、头像、头像框），
// 绝不返回实名 / 证件 / 手机等敏感信息。头像和框实时跟随会员档案变动。
const express = require('express');
const { pool, normalizeRow } = require('../db');

const router = express.Router();
const ok = data => ({ data, error: null });
const fail = message => ({ data, error: { message } });

// 联系人白名单：owner_id 决定展示谁，name/wechat 为对外展示文案。
// 头像、昵称、头像框一律从 members 表实时读取，前端不写死。
const CONTACTS = [
    { ownerId: 'wx:oNAD7xaT0Q2t9FH8Tryk09z6l4ZA', name: '贫困的男大学生', wechat: '1020372' },
    { ownerId: 'wx:oNAD7xdLifXuW5nXuuYAXoiHiRtg', name: '觉主', wechat: 'oldgyx' },
];

router.get('/', async (req, res) => {
    try {
        const ownerIds = CONTACTS.map(item => item.ownerId);
        const placeholders = ownerIds.map(() => '?').join(',');
        const [rows] = await pool.execute(
            `SELECT owner_id, display_name, avatar, active_frame FROM members WHERE owner_id IN (${placeholders})`,
            ownerIds,
        );
        const byOwner = {};
        (rows || []).forEach(raw => {
            const row = normalizeRow(raw);
            byOwner[row.owner_id] = row;
        });
        // 只投影展示字段，杜绝实名信息下发。
        const list = CONTACTS.map(item => {
            const member = byOwner[item.ownerId] || {};
            return {
                name: item.name,
                wechat: item.wechat,
                avatar: member.avatar || '',
                displayName: member.display_name || item.name,
                activeFrame: member.active_frame || '',
            };
        });
        return res.json(ok(list));
    } catch (e) {
        return res.json(fail(e.message));
    }
});

module.exports = router;
module.exports.CONTACTS = CONTACTS;
