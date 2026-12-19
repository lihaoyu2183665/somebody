const api = require('../../utils/api');
const ui = require('../../utils/ui');
const guard = require('../../utils/guard');
const profile = require('../../utils/profile');
const memberAdmin = require('../../utils/member-admin');

const CONTENT_SOURCES = [
    {
        table: 'carpool_posts',
        typeText: '滑雪搭子',
        path: row => `/pages/carpool-detail/carpool-detail?id=${row.id}`,
    },
    {
        table: 'trip_activities',
        typeText: '俱乐部参团',
        path: row => `/pages/trip-detail/trip-detail?id=${row.id}`,
    },
    {
        table: 'gear_items',
        typeText: '雪具交易',
        path: row => `/pages/gear-detail/gear-detail?id=${row.id}`,
    },
    {
        table: 'coaches',
        typeText: '教练主页',
        path: row => `/pages/coach-detail/coach-detail?id=${row.id}`,
    },
    {
        table: 'coach_slots',
        typeText: '可约时段',
        path: row => `/pages/coach-detail/coach-detail?id=${row.coach_id}`,
    },
];

// 已通过 = 所有审核通过的用户（含教练与管理员）；教练 / 管理员另有专属角色页签。
// 会员状态与内容审核状态是两套取值，避免用 approved 去查 members.status。
const MEMBER_FILTERS = [
    { value: 'pending', label: '待审核' },
    { value: 'draft', label: '未提交' },
    { value: 'active', label: '已通过' },
    { value: 'coach', label: '教练' },
    { value: 'admin', label: '管理员' },
    { value: 'rejected', label: '已驳回' },
    { value: 'all', label: '全部' },
];

const CONTENT_FILTERS = [
    { value: 'pending', label: '待审核' },
    { value: 'approved', label: '已通过' },
    { value: 'rejected', label: '已驳回' },
];

const REPORT_FILTERS = [
    { value: 'pending', label: '待处理' },
    { value: 'resolved', label: '已处理' },
    { value: 'dismissed', label: '已忽略' },
];

// 退款管理页签：按退款状态筛选，待审核优先由服务端排序。
const REFUND_FILTERS = [
    { value: 'requesting', label: '待审核' },
    { value: 'refunded', label: '已退款' },
    { value: 'rejected', label: '已驳回' },
    { value: 'failed', label: '失败' },
    { value: '', label: '全部' },
];

const REFUND_STATUS_LABEL = {
    requesting: '退款审核中',
    refunded: '已退款',
    rejected: '已驳回',
    failed: '退款失败',
};

// 微信退款查询返回的原始状态 → 中文（v2: SUCCESS/PROCESSING/CLOSED/CHANGE；v3 另有 ABNORMAL）。
const WX_REFUND_STATUS_LABEL = {
    SUCCESS: '退款成功',
    PROCESSING: '退款处理中',
    CLOSED: '退款关闭',
    CHANGE: '退款异常',
    ABNORMAL: '退款异常',
};


const REPORT_REASON_LABELS = {
    spam: '垃圾广告 / 导流', fraud: '诈骗 / 虚假信息', porn: '色情低俗',
    abuse: '辱骂 / 人身攻击', fake: '冒充 / 侵权', other: '其他违规',
};

function timeText(value) {
    if (!value) return '';
    const date = new Date(value);
    if (isNaN(date.getTime())) return '';
    const pad = number => (number < 10 ? `0${number}` : `${number}`);
    return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

function maskUid(value) {
    const text = String(value || '');
    return text ? `${text.slice(0, 12)}…` : '未获取';
}

function confirmReject() {
    return new Promise(resolve => {
        wx.showModal({
            title: '驳回申请',
            content: '',
            editable: true,
            placeholderText: '填写驳回原因（选填）',
            confirmText: '确认驳回',
            cancelText: '取消',
            confirmColor: '#3D78A8',
            success: result => resolve(result.confirm ? (result.content || '').trim() : null),
            fail: () => resolve(null),
        });
    });
}

// 违规处置原因输入：用于停用账号、举报成立等场景。
function promptReason(title, placeholder) {
    return new Promise(resolve => {
        wx.showModal({
            title: title || '填写原因',
            content: '',
            editable: true,
            placeholderText: placeholder || '填写原因（选填）',
            confirmText: '下一步',
            cancelText: '取消',
            confirmColor: '#3D78A8',
            success: result => resolve(result.confirm ? (result.content || '').trim() : null),
            fail: () => resolve(null),
        });
    });
}

Page({
    data: {
        gate: null,
        isAdmin: false,
        tab: 'members',
        status: 'pending',
        memberFilters: MEMBER_FILTERS,
        contentFilters: CONTENT_FILTERS,
        reportFilters: REPORT_FILTERS,
        refundFilters: REFUND_FILTERS,
        loading: true,
        error: '',
        list: [],
        expandedId: null,
        refundOrder: null,
        refundAmount: '',
        refundNote: '',
        refundSubmitting: false,
        counts: { memberPending: 0, memberDraft: 0, contentPending: 0, reportPending: 0, refundPending: 0, coachCount: 0, adminCount: 0, memberTotal: 0 },
    },

    onShow() {
        this.load();
    },

    async load() {
        this.setData({ loading: true, error: '' });
        const access = await guard.access();
        if (!access.isAdmin) {
            this.setData({
                loading: false,
                list: [],
                isAdmin: false,
                gate: access.state === 'guest' ? access.gate : guard.gateData('forbidden'),
            });
            return;
        }
        const selfUid = access.session && access.session.user ? access.session.user.id : '';
        // 实名姓名仅管理员可见：审核中心本身有管理员门禁，这里再按权限生成展示字段。
        this.setData({ gate: null, isAdmin: access.isAdmin });

        const tab = this.data.tab;
        const status = this.data.status;
        if (tab === 'refunds') return this.loadRefunds(status);
        // 一次取回全部会员：既用于统计，也用于按状态 / 角色筛选与展示完整注册资料。
        const results = await Promise.all([
            api.list('members', { limit: 200 }),
            api.listReports('pending'),
        ].concat(CONTENT_SOURCES.map(source => api.list(source.table, {
            filters: [{ column: 'review_status', value: 'pending' }],
            limit: 200,
        }))));
        const memberResult = results[0];
        const reportPendingResult = results[1];
        const pendingResults = results.slice(2);
        if (memberResult.error) {
            this.setData({ loading: false, error: memberResult.error.message });
            return;
        }

        // 高级管理员档案已由云端 RLS 对其他用户隐藏，前端再过滤一次作为双保险。
        const allMembers = (memberResult.data || []).filter(row => row.role !== 'super_admin');
        const adminCount = allMembers.filter(row => row.role === 'admin' && row.status === 'active').length;
        const coachCount = allMembers.filter(row => row.role === 'coach' && row.status === 'active').length;
        const memberPending = allMembers.filter(row => row.status === 'pending').length;
        const memberDraft = allMembers.filter(row => row.status === 'draft').length;
        const contentPending = pendingResults.reduce(
            (sum, result) => sum + (result.error ? 0 : result.data.length), 0);
        let list = [];

        if (tab === 'members') {
            const rows = allMembers.filter(row => {
                if (status === 'all') return true;
                if (status === 'admin') return row.role === 'admin';
                if (status === 'coach') return row.role === 'coach';
                if (status === 'active') return row.status === 'active';
                return row.status === status;
            });
            list = rows.map(row => ({
                key: `member-${row.id}`,
                id: row.id,
                table: 'members',
                isMember: true,
                typeText: ui.roleLabel(row.role),
                roleText: ui.roleLabel(row.role),
                roleNameText: access.isAdmin
                    ? ui.memberRoleName(row.role, row.real_name)
                    : ui.roleLabel(row.role),
                roleColor: ui.roleColor(row.role, row.status),
                isAdminRole: row.role === 'admin',
                isCoachRole: row.role === 'coach',
                isSelf: row.owner_id === selfUid,
                // 删除不可恢复；本人与最后一名管理员由云端再次拦截。
                canDelete: row.owner_id !== selfUid,
                // 违规账户处置：停用/解封（软停用，保留数据留档）。
                canDeactivate: row.owner_id !== selfUid && row.role !== 'super_admin' && row.status !== 'cancelled',
                canReactivate: row.owner_id !== selfUid && row.role !== 'super_admin' && row.status === 'cancelled',
                title: row.display_name || row.owner_name || '新会员',
                sub: `手机号：${row.phone || '未填写'} · ${ui.levelLabel(row.snow_level)}`,
                timeText: timeText(row.created_at),
                statusText: ui.memberStatusLabel(row.status),
                statusTone: row.status === 'active' ? 'chip-ok' : 'chip-warn',
                noteText: row.review_note || '',
                path: '',
                // 只有已提交且资料完整的待审核申请才能通过；未提交的 draft 不进入审批动作。
                canApprove: row.status === 'pending',
                canReject: row.status === 'pending' || row.status === 'active',
                canReset: row.status !== 'pending' && row.status !== 'draft' && row.status !== 'cancelled',
                // 提权以正式会员为前提，不能把未提交审核的 draft 直接提为管理员。
                canPromote: row.role !== 'admin' && row.status === 'active',
                canDemote: row.role === 'admin' && row.status !== 'cancelled' && !(row.owner_id === selfUid && adminCount === 1),
                canSetCoach: row.role === 'member' && row.status === 'active',
                canRevokeCoach: row.role === 'coach' && row.status !== 'cancelled',
                detail: {
                    uid: maskUid(row.owner_id),
                    name: row.display_name || row.owner_name || '未填写',
                    wxName: row.owner_name || '未填写',
                    realName: row.real_name || '未填写',
                    idCard: profile.normalizeIdCard(row.id_card_no) || '未填写',
                    gender: profile.genderLabel(row.gender),
                    phone: row.phone || '未填写',
                    level: ui.levelLabel(row.snow_level),
                    role: ui.roleLabel(row.role),
                    status: ui.memberStatusLabel(row.status),
                    profileComplete: profile.reviewCheck(row).complete ? '已完整' : '未完整',
                    registeredAt: timeText(row.created_at) || '未记录',
                    submittedAt: timeText(row.submitted_at) || '尚未提交',
                    reviewedAt: timeText(row.reviewed_at) || '暂无',
                    reviewNote: row.review_note || '无',
                },
            }));
        } else if (tab === 'reports') {
            // 违规举报：按当前状态筛选，管理员处理入口。
            const reportResult = await api.listReports(status);
            const rows = reportResult.error ? [] : (reportResult.data || []);
            list = rows.map(row => ({
                key: `report-${row.id}`,
                id: row.id,
                table: 'content_reports',
                isReport: true,
                typeText: '违规举报',
                roleNameText: '违规举报',
                title: row.target_title || '被举报内容',
                sub: `原因：${REPORT_REASON_LABELS[row.reason] || row.reason || '未分类'}${row.detail ? ' · ' + row.detail : ''}`,
                timeText: timeText(row.created_at),
                statusText: row.status === 'resolved' ? '已处理（违规成立）' : (row.status === 'dismissed' ? '已忽略' : '待处理'),
                statusTone: row.status === 'pending' ? 'chip-warn' : 'chip-ok',
                noteText: row.handle_note || '',
                path: '',
                targetTable: row.target_table,
                targetId: row.target_id,
                targetOwner: row.target_owner,
                canTakedown: row.target_table !== 'members',
                canHandle: row.status === 'pending',
            }));
            list.sort((a, b) => (a.timeText < b.timeText ? 1 : -1));
        } else {
            const contentResults = await Promise.all(CONTENT_SOURCES.map(source => api.list(source.table, {
                filters: [{ column: 'review_status', value: status }],
                limit: 100,
            })));
            contentResults.forEach((result, index) => {
                if (result.error) return;
                const source = CONTENT_SOURCES[index];
                result.data.forEach(row => list.push({
                    key: `${source.table}-${row.id}`,
                    id: row.id,
                    table: source.table,
                    isMember: false,
                    typeText: source.typeText,
                    roleNameText: source.typeText,
                    title: row.title || row.name || `${row.date || '可约时段'} ${row.start_time || ''}`.trim(),
                    sub: `发布者：${row.owner_name || '雪友'} · ${row.depart_place || row.resort || row.category || row.trade_place || '查看完整信息'}`,
                    timeText: timeText(row.created_at),
                    statusText: ui.reviewLabel(row.review_status),
                    statusTone: row.review_status === 'approved' ? 'chip-ok' : 'chip-warn',
                    noteText: row.review_note || '',
                    path: source.path(row),
                    canApprove: row.review_status !== 'approved',
                    canReject: row.review_status !== 'rejected',
                    canReset: row.review_status !== 'pending',
                    canPromote: false,
                    canDemote: false,
                    detail: null,
                }));
            });
            list.sort((a, b) => (a.timeText < b.timeText ? 1 : -1));
        }

        this.setData({
            loading: false,
            list,
            counts: {
                memberPending,
                memberDraft,
                contentPending,
                reportPending: reportPendingResult.error ? 0 : (reportPendingResult.data || []).length,
                coachCount,
                adminCount,
                memberTotal: allMembers.length,
            },
        });
    },

    // 退款管理：管理员列出全部退款申请；状态筛选由服务端按待审核优先排序。
    async loadRefunds(status) {
        const [applications, readiness] = await Promise.all([
            api.refundApplications(status || ''),
            api.refundReadiness(),
        ]);
        if (applications.error) {
            this.setData({ loading: false, error: applications.error.message });
            return;
        }
        const rows = applications.data || [];
        const list = rows.map(row => ({
            key: `refund-${row.id}`,
            id: row.id,
            table: 'trip_orders',
            isRefund: true,
            title: row.option_name || row.trip_title || '活动报名订单',
            sub: `订单 #${row.id} · 申请人：${row.member_display_name || row.owner_name || '雪友'} · 订单金额 ¥${ui.money(row.amount)}`,
            timeText: timeText(row.refund_requested_at || row.created_at),
            statusText: REFUND_STATUS_LABEL[row.refund_status] || row.refund_status || '未知',
            statusTone: row.refund_status === 'refunded' ? 'chip-ok'
                : row.refund_status === 'requesting' ? 'chip-warn' : 'chip-muted',
            amountText: row.refund_amount
                ? ui.money(row.refund_amount)
                : (row.refund_requested_amount ? ui.money(row.refund_requested_amount) : '—'),
            reasonText: row.refund_reason || '',
            reviewNoteText: row.refund_review_note || '',
            failedReasonText: row.refund_failed_reason || '',
            refundStatus: row.refund_status,
            canReview: row.refund_status === 'requesting' || row.refund_status === 'failed',
            canQuery: !!row.refund_out_no,
        }));
        this.setData({
            loading: false,
            list,
            refundReady: !readiness.error && !!(readiness.data && readiness.data.ready),
            refundReadyReason: (readiness.data && readiness.data.reason) || '',
        });
    },

    onTab(event) {
        const tab = event.currentTarget.dataset.value;
        this.setData({ tab, status: tab === 'refunds' ? 'requesting' : 'pending', expandedId: null });
        this.load();
    },

    onStatus(event) {
        this.setData({ status: event.currentTarget.dataset.value, expandedId: null });
        this.load();
    },

    onToggleDetail(event) {
        const id = Number(event.currentTarget.dataset.id);
        this.setData({ expandedId: this.data.expandedId === id ? null : id });
    },

    // 打开退款审核弹窗：金额默认取申请金额，管理员可调（不超过订单金额），通过后原路退回。
    onOpenRefundReview(event) {
        const id = Number(event.currentTarget.dataset.id);
        const item = this.data.list.find(row => row.id === id);
        if (!item || !item.canReview) return;
        this.setData({
            refundOrder: { id, title: item.title, sub: item.sub },
            refundAmount: item.amountText === '—' ? '' : item.amountText,
            refundNote: '',
            refundSubmitting: false,
        });
    },

    onCloseRefundReview() {
        this.setData({ refundOrder: null, refundSubmitting: false });
    },

    onRefundAmountInput(event) {
        this.setData({ refundAmount: event.detail.value });
    },

    onRefundNoteInput(event) {
        this.setData({ refundNote: event.detail.value });
    },

    // 通过并退款：二次确认后调用微信退款接口，钱款原路退回。接口未就绪时后端拒绝且不扣款。
    async onApproveRefund() {
        const order = this.data.refundOrder;
        if (!order || this.data.refundSubmitting) return;
        if (!this.data.refundReady) {
            ui.toast('退款接口未就绪：' + (this.data.refundReadyReason || '请配置商户证书'));
            return;
        }
        const amount = Number(this.data.refundAmount);
        if (!(amount > 0)) { ui.toast('请填写有效的退款金额'); return; }
        if (!Number.isFinite(amount)) { ui.toast('退款金额格式不正确'); return; }
        const agreed = await ui.confirm(
            `确认向订单 #${order.id} 退款 ¥${amount}？通过后立即调用微信退款，钱款原路退回，操作不可撤销。`,
            '确认退款',
        );
        if (!agreed) return;
        this.setData({ refundSubmitting: true });
        const result = await api.refundReview(order.id, 'approve', amount, this.data.refundNote);
        this.setData({ refundSubmitting: false });
        if (result.error) { ui.toast(result.error.message); return; }
        this.setData({ refundOrder: null });
        ui.success('退款已受理，钱款将原路退回');
        this.load();
    },

    // 驳回退款申请：会员可再次申请。
    async onRejectRefund(event) {
        const id = Number(event.currentTarget.dataset.id);
        const note = await confirmReject();
        if (note === null) return;
        const result = await api.refundReview(id, 'reject', undefined, note);
        if (result.error) { ui.toast(result.error.message); return; }
        ui.success('已驳回退款申请');
        this.load();
    },

    // 查询微信侧退款状态。
    async onQueryRefund(event) {
        const id = Number(event.currentTarget.dataset.id);
        const result = await api.refundQuery(id);
        if (result.error) { ui.toast(result.error.message); return; }
        const d = result.data || {};
        const raw = d.raw || {};
        const refundFen = (raw.amount && raw.amount.refund) || raw.refund_fee_0 || 0;
        // v2 退款查询返回 out_refund_no_0 / refund_id_0（带 _0 后缀），v3 返回 out_refund_no / refund_id。
        const outRefundNo = d.outRefundNo || raw.out_refund_no_0 || raw.out_refund_no || '—';
        const wxRefundId = d.refundId || raw.refund_id_0 || raw.refund_id || '—';
        const statusText = WX_REFUND_STATUS_LABEL[d.status] || d.status || '—';
        const text = `商户退款单号：${outRefundNo}\n微信退款单号：${wxRefundId}\n状态：${statusText}\n退款金额：¥${ui.money(refundFen / 100)}`;
        wx.showModal({ title: '微信退款状态', content: text, showCancel: false, confirmText: '知道了' });
    },

    async onRefresh() {
        await this.load();
        ui.success('审核列表已刷新');
    },

    onOpen(event) {
        const path = event.currentTarget.dataset.path;
        if (path) wx.navigateTo({ url: path });
    },

    onMembers() {
        wx.navigateTo({ url: '/pages/members/members' });
    },

    async onApprove(event) {
        const { id, table } = event.currentTarget.dataset;
        const isMember = table === 'members';
        const result = isMember
            ? await api.reviewMember(Number(id), 'active', '')
            : await api.reviewContent(table, Number(id), 'approved', '');
        if (result.error) {
            ui.toast(result.error.message);
            return;
        }
        ui.success(isMember ? '已通过，升级为正式会员' : '已通过，内容已公开展示');
        this.setData({ expandedId: null });
        this.load();
    },

    async onReject(event) {
        const note = await confirmReject();
        if (note === null) return;
        const { id, table } = event.currentTarget.dataset;
        const isMember = table === 'members';
        const result = isMember
            ? await api.reviewMember(Number(id), 'rejected', note)
            : await api.reviewContent(table, Number(id), 'rejected', note);
        if (result.error) {
            ui.toast(result.error.message);
            return;
        }
        ui.success('已驳回');
        this.setData({ expandedId: null });
        this.load();
    },

    async onReset(event) {
        const { id, table } = event.currentTarget.dataset;
        const isMember = table === 'members';
        const agreed = await ui.confirm('恢复为待审核后，该会员或内容将重新进入待办列表。', '恢复待审核');
        if (!agreed) return;
        const result = isMember
            ? await api.reviewMember(Number(id), 'pending', '')
            : await api.reviewContent(table, Number(id), 'pending', '');
        if (result.error) {
            ui.toast(result.error.message);
            return;
        }
        ui.success('已恢复待审核');
        this.setData({ expandedId: null });
        this.load();
    },

    // 提权为教练：仅正式会员可提权，提权后可发布教练主页与可约时段。
    async onSetCoach(event) {
        const { id, name } = event.currentTarget.dataset;
        const agreed = await ui.confirm(
            `将「${name || '该会员'}」提升为认证教练？提权后可发布并管理教练主页、安排可约时段、查看学员预约；教练资料与时段仍需管理员审核通过后展示。`,
            '确认设为教练',
        );
        if (!agreed) return;
        const result = await api.setMemberRole(Number(id), 'coach');
        if (result.error) {
            ui.toast(result.error.message);
            return;
        }
        ui.success('已提升为认证教练');
        this.setData({ expandedId: null });
        this.load();
    },

    async onRevokeCoach(event) {
        const { id, name } = event.currentTarget.dataset;
        const agreed = await ui.confirm(
            `撤销「${name || '该会员'}」的教练身份？撤销后仍保留正式会员身份，但不再能编辑或新增教练资料与可约时段。`,
            '确认撤销教练',
        );
        if (!agreed) return;
        const result = await api.setMemberRole(Number(id), 'member');
        if (result.error) {
            ui.toast(result.error.message);
            return;
        }
        ui.success('已撤销教练身份');
        this.setData({ expandedId: null });
        this.load();
    },

    // 提权：把注册用户提升为管理员，同时激活为正式会员，无需再单独审核。
    async onPromote(event) {
        const { id, name } = event.currentTarget.dataset;
        const agreed = await ui.confirm(
            `将「${name || '该会员'}」提升为俱乐部管理员？提权后自动成为正式会员，可查看全部注册信息、审批会员与发布内容、发布参团活动并确认收款。`,
            '确认提权',
        );
        if (!agreed) return;
        const result = await api.setMemberRole(Number(id), 'admin');
        if (result.error) {
            ui.toast(result.error.message);
            return;
        }
        ui.success('已提升为管理员');
        this.setData({ expandedId: null });
        this.load();
    },

    async onDemote(event) {
        const { id, name } = event.currentTarget.dataset;
        const agreed = await ui.confirm(
            `撤销「${name || '该会员'}」的管理员身份？撤销后仍保留正式会员身份，可继续使用全部会员功能。`,
            '确认撤销',
        );
        if (!agreed) return;
        const result = await api.setMemberRole(Number(id), 'member');
        if (result.error) {
            ui.toast(result.error.message);
            return;
        }
        ui.success('已撤销管理员身份');
        this.setData({ expandedId: null });
        this.load();
    },

    // 违规账户处置：停用（软停用，保留数据留档，可恢复）。
    async onDeactivate(event) {
        const { id, name } = event.currentTarget.dataset;
        const reason = await promptReason('停用账号', '填写违规处置原因（选填）');
        if (reason === null) return;
        const agreed = await ui.confirm(
            `停用「${name || '该会员'}」？其账号将立即失去全部会员权限，历史报名与发布数据仍保留留档。填写的原因会记入违规处置记录，日后可解封恢复。`,
            '确认停用账号',
        );
        if (!agreed) return;
        const result = await api.deactivateMember(Number(id), reason || '违规举报成立，管理员停用');
        if (result.error) {
            ui.toast(result.error.message);
            return;
        }
        ui.success('账号已停用');
        this.setData({ expandedId: null });
        this.load();
    },

    async onReactivate(event) {
        const { id, name } = event.currentTarget.dataset;
        const agreed = await ui.confirm(
            `解封「${name || '该会员'}」？将恢复其正式会员身份与全部权限。`,
            '确认解封',
        );
        if (!agreed) return;
        const result = await api.reactivateMember(Number(id));
        if (result.error) {
            ui.toast(result.error.message);
            return;
        }
        ui.success('账号已解封');
        this.setData({ expandedId: null });
        this.load();
    },

    // 处理违规举报：忽略 / 违规成立（可选下架被举报内容）。
    async onHandleReport(event) {
        const { id, decision } = event.currentTarget.dataset;
        const reportId = Number(id);
        if (decision === 'dismissed') {
            const agreed = await ui.confirm('忽略这条举报？该举报会被标记为已忽略。', '忽略举报');
            if (!agreed) return;
            const result = await api.handleReport(reportId, 'dismissed', '');
            if (result.error) return ui.toast(result.error.message);
            ui.success('已忽略举报');
            this.load();
            return;
        }
        const note = await promptReason('举报成立', '填写处理说明（选填）');
        if (note === null) return;
        const isContent = !!event.currentTarget.dataset.content;
        const agreed = await ui.confirm(
            isContent
                ? '违规成立并将被举报内容下架（从公开展示移除，数据留档）。确认处理？'
                : '违规成立。该举报对象为会员，如需停用账号请在「会员注册」页签操作。确认标记举报成立？',
            '违规成立',
        );
        if (!agreed) return;
        const result = await api.handleReport(reportId, 'resolved', note || '举报成立', isContent);
        if (result.error) return ui.toast(result.error.message);
        ui.success(isContent ? '举报已处理，内容已下架' : '举报已处理');
        this.load();
    },

    // 删除用户，与「全部用户信息」页共用同一套一次确认与云端操作。
    async onDeleteMember(event) {
        const { id, name } = event.currentTarget.dataset;
        const done = await memberAdmin.remove(id, name);
        if (done) {
            this.setData({ expandedId: null });
            this.load();
        }
    },
});
