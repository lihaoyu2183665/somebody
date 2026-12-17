// 违规举报：会员提交举报，管理员在审核中心处理。
// 举报文字走内容安全检测；提交需登录，读取/处理仅管理员。
const express = require('express');
const { pool, normalizeRows, normalizeRow, toDbDatetime, DATETIME_COLUMNS } = require('../db');
const { requireActive, requireAdmin } = require('../auth');
const seccheck = require('../seccheck');

const router = express.Router();
const ok = data => ({ data, error: null });
const fail = message => ({ data: null, error: { message } });

// 允许被举报的目标：用户发布的展示型内容与会员档案。
const REPORT_TARGETS = new Set([
    'carpool_posts', 'trip_activities', 'gear_items', 'coaches', 'members',
]);
const REASONS = new Set([
    'spam', 'fraud', 'porn', 'abuse', 'fake', 'infringe', 'other',
]);

// POST /api/reports —— 提交举报（需正式会员登录态）。
router.post('/', requireActive, async (req, res) => {
    try {
        const body = req.body || {};
        const targetTable = String(body.target_table || '');
        const targetId = Number(body.target_id);
        const reason = String(body.reason || '');
        const detail = typeof body.detail === 'string' ? body.detail.trim() : '';
        if (!REPORT_TARGETS.has(targetTable)) return res.json(fail('举报对象类型不支持'));
        if (!Number.isFinite(targetId) || targetId <= 0) return res.json(fail('举报对象无效'));
        if (!REASONS.has(reason)) return res.json(fail('请选择举报原因'));

        // 目标必须真实存在（且不暴露被举报人隐私）。
        // 各目标表列名不一（coaches 用 name，members 用 display_name，其余用 title），
        // 只取共有列 id/owner_id，标题单独按表安全读取，缺失列不影响举报主流程。
        let title = '';
        try {
            const titleCol = targetTable === 'coaches' ? 'name'
                : (targetTable === 'members' ? 'display_name' : 'title');
            const [tRows] = await pool.execute(`SELECT \`${titleCol}\` AS t FROM \`${targetTable}\` WHERE id = ? LIMIT 1`, [targetId]);
            title = tRows.length ? String(tRows[0].t || '') : '';
        } catch (e) { title = ''; }
        const [targets] = await pool.execute(`SELECT id, owner_id FROM \`${targetTable}\` WHERE id = ? LIMIT 1`, [targetId]);
        if (!targets.length) return res.json(fail('举报对象不存在或已被删除'));
        const target = targets[0];

        // 不能举报自己。
        if (target.owner_id === req.openid) return res.json(fail('不能举报自己发布的内容'));

        // 同一人对同一目标的待处理举报只允许一条，避免刷屏。
        const [dups] = await pool.execute(
            "SELECT id FROM content_reports WHERE reporter_id = ? AND target_table = ? AND target_id = ? AND status = 'pending' LIMIT 1",
            [req.openid, targetTable, targetId]
        );
        if (dups.length) return res.json(fail('你已举报过该内容，管理员正在处理'));

        // 举报说明属于用户生成文本，做内容安全检测（异常 fail-open 不阻断举报）。
        if (detail) {
            const scan = await seccheck.checkText(detail, req.openid, 2);
            if (scan.checked && !scan.pass) return res.json(fail('举报说明包含不符合规范的内容'));
        }

        const [result] = await pool.execute(
            `INSERT INTO content_reports
             (reporter_id, target_table, target_id, target_owner, target_title, reason, detail, status, created_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, 'pending', NOW(6))`,
            [req.openid, targetTable, targetId, target.owner_id || null,
             title.slice(0, 255) || null,
             reason, detail || null]
        );
        const [rows] = await pool.execute('SELECT * FROM content_reports WHERE id = ?', [result.insertId]);
        return res.json(ok(normalizeRow(rows[0])));
    } catch (e) {
        return res.json(fail(e.message));
    }
});

// GET /api/reports —— 管理员查询举报列表。
router.get('/', requireAdmin, async (req, res) => {
    try {
        const status = String(req.query.status || 'pending');
        const allowed = ['pending', 'resolved', 'dismissed', 'all'];
        const where = allowed.includes(status) ? status : 'pending';
        const params = [];
        let sql = 'SELECT * FROM content_reports';
        if (where !== 'all') { sql += ' WHERE status = ?'; params.push(where); }
        sql += ' ORDER BY created_at DESC LIMIT 500';
        const [rows] = await pool.execute(sql, params);
        // 举报人 openid 脱敏，仅管理员可见但也不必完整下发。
        const shaped = normalizeRows(rows).map(row => Object.assign({}, row, {
            reporter_id: row.reporter_id ? String(row.reporter_id).slice(0, 16) + '…' : '',
        }));
        return res.json(ok(shaped));
    } catch (e) {
        return res.json(fail(e.message));
    }
});

// POST /api/reports/:id/handle —— 管理员处理举报（成立 / 忽略）。
// body: { decision: 'resolved'|'dismissed', note, takedown: boolean }
// resolved 且 takeAction=true 时，将目标内容 review_status 置为 rejected 下架。
router.post('/:id/handle', requireAdmin, async (req, res) => {
    try {
        const body = req.body || {};
        const decision = String(body.decision || '');
        if (!['resolved', 'dismissed'].includes(decision)) return res.json(fail('非法处理结果'));
        const note = typeof body.note === 'string' ? body.note.trim().slice(0, 500) : '';
        const [rows] = await pool.execute('SELECT * FROM content_reports WHERE id = ? LIMIT 1', [req.params.id]);
        if (!rows.length) return res.json(fail('举报记录不存在'));
        const report = rows[0];
        if (report.status !== 'pending') return res.json(fail('该举报已处理'));

        let takedownDone = false;
        if (decision === 'resolved' && body.takeAction === true
            && report.target_table !== 'members'
            && ['carpool_posts', 'trip_activities', 'gear_items', 'coaches'].includes(report.target_table)) {
            // 违规成立：下架目标内容（改审核状态，保留数据留档）。
            await pool.execute(
                `UPDATE \`${report.target_table}\` SET review_status = 'rejected', review_note = ? WHERE id = ?`,
                [note || '违规举报成立，已下架', report.target_id]
            );
            takedownDone = true;
        }

        await pool.execute(
            'UPDATE content_reports SET status = ?, handle_note = ?, handled_by = ?, handled_at = NOW(6) WHERE id = ?',
            [decision, note || null, req.openid, report.id]
        );
        const [after] = await pool.execute('SELECT * FROM content_reports WHERE id = ?', [report.id]);
        return res.json(ok({ report: normalizeRow(after[0]), takedownDone }));
    } catch (e) {
        return res.json(fail(e.message));
    }
});

module.exports = router;
