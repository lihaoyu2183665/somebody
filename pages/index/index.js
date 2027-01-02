const api = require('../../utils/api');
const ui = require('../../utils/ui');
const guard = require('../../utils/guard');
const avatarUtil = require('../../utils/avatar');

Page({
    data: {
        filter: 'all',
        loading: true,
        error: '',
        list: [],
        all: [],
        gate: null,
        canView: false,
        guest: false,
        actHint: '',
    },

    onShow() {
        this.load();
    },

    async load() {
        this.setData({ loading: true, error: '' });
        const access = await guard.access();
        // 初始入口无需登录：访客直接停留在滑雪同行招募，也能切换到任意模块浏览内容概览。
        // 详细信息由各详情页统一渲染注册 / 审核门禁（gate），列表页不再拦截。
        this.setData(Object.assign({ gate: null }, guard.visitorState(access)));
        const result = await api.list('carpool_posts', { limit: 100 });
        if (result.error) {
            this.setData({ loading: false, error: result.error.message });
            return;
        }
        const rows = await Promise.all(guard.approvedOnly(result.data).map(async row => {
            // 滑雪同行招募截止：出发日期已过或拼满人数，状态标签与印章同口径。
            const signupClosed = ui.isCarpoolClosed(row.depart_time, row.enrolled, row.seats);
            const owner = await avatarUtil.publisher(row);
            return Object.assign({}, row, {
                kindText: ui.kindLabel(row.kind),
                statusText: signupClosed ? '已截止' : ui.statusLabel(row.status),
                statusTone: signupClosed ? 'muted' : ui.statusTone(row.status),
                isOpen: row.status === 'open' && !signupClosed,
                signupClosed: signupClosed,
                resortText: row.resort || '待定',
                ownerText: owner.name,
                ownerPhotoUrl: owner.photoUrl,
                ownerAvatarClass: owner.className,
                ownerGlyph: owner.glyph,
                ownerFrameClass: owner.frameClass,
                feeShort: ui.shortText(row.fee_rule || '费用面议', 18),
                // 同行招募进度与活动卡片同口径：已报名人数由后端按报名记录批量附带，
                // 分母用发布时填的「可拼人数」，与详情页报名人数统计一致。
                enroll: ui.enrollmentProgress(row.enrolled, row.seats),
            });
        }));
        this.setData({ all: rows, loading: false });
        this.applyFilter();
    },

    applyFilter() {
        const filter = this.data.filter;
        const list = filter === 'all'
            ? this.data.all
            : this.data.all.filter(row => row.kind === filter);
        this.setData({ list });
    },

    onFilter(event) {
        this.setData({ filter: event.currentTarget.dataset.value });
        this.applyFilter();
    },

    onOpen(event) {
        wx.navigateTo({
            url: `/pages/carpool-detail/carpool-detail?id=${event.currentTarget.dataset.id}`,
        });
    },

    onPublish() {
        guard.requirePublish('/pages/carpool-edit/carpool-edit');
    },

    onLogin() {
        if (this.data.guest) {
            wx.navigateTo({ url: '/pages/login/login' });
            return;
        }
        wx.switchTab({ url: '/pages/mine/mine' });
    },

    async onRefresh() {
        await this.load();
        ui.success('列表已刷新');
    },
});
