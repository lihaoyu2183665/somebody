const api = require('../../utils/api');
const ui = require('../../utils/ui');
const guard = require('../../utils/guard');

Page({
    data: {
        filter: 'all',
        loading: true,
        error: '',
        list: [],
        all: [],
        upcoming: [],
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
        // 初始入口无需登录：访客直接停留在滑雪搭子，也能切换到任意模块浏览内容概览。
        // 详细信息由各详情页统一渲染注册 / 审核门禁（gate），列表页不再拦截。
        this.setData(Object.assign({ gate: null }, guard.visitorState(access)));
        // 「正在发生」活动与拼车列表并行加载；活动失败不影响拼车列表展示。
        const [result, activityResult, optionResult] = await Promise.all([
            api.list('carpool_posts', { limit: 100 }),
            api.list('trip_activities', { limit: 100 }),
            api.list('trip_price_options', { limit: 300 }),
        ]);
        if (result.error) {
            this.setData({ loading: false, error: result.error.message });
            return;
        }
        const rows = guard.approvedOnly(result.data).map(row => Object.assign({}, row, {
            kindText: ui.kindLabel(row.kind),
            statusText: ui.statusLabel(row.status),
            statusTone: ui.statusTone(row.status),
            isOpen: row.status === 'open',
            resortText: row.resort || '待定',
            ownerText: row.owner_name || '雪友',
            feeShort: ui.shortText(row.fee_rule || '费用面议', 18),
            // 搭子进度与活动卡片同口径：已报名人数由后端按报名记录批量附带，
            // 分母用发布时填的「可拼人数」，与详情页报名人数统计一致。
            enroll: ui.enrollmentProgress(row.enrolled, row.seats),
        }));
        this.setData({ all: rows, loading: false, upcoming: this.buildUpcoming(activityResult, optionResult) });
        this.applyFilter();
    },

    // 首页「正在发生」：取报名中的活动，按出发时间就近排序，最多 3 条。
    // 起价取该活动所有档位的最低价；人数进度与活动详情/列表同口径（enrolled 由后端批量附带）。
    buildUpcoming(activityResult, optionResult) {
        if (!activityResult || activityResult.error) return [];
        const activities = guard.approvedOnly(activityResult.data)
            .filter(row => row.status === 'open')
            .slice()
            .sort((a, b) => String(a.depart_time || '').localeCompare(String(b.depart_time || '')))
            .slice(0, 3);
        if (!activities.length) return [];
        const visibleIds = {};
        activities.forEach(row => { visibleIds[row.id] = true; });
        const options = (optionResult && !optionResult.error ? optionResult.data : [])
            .filter(option => visibleIds[option.trip_id]);
        const categoryImage = {};
        ui.ACTIVITY_CATEGORIES.forEach(item => { categoryImage[item.value] = item.image; });
        return activities.map(row => {
            const prices = options
                .filter(option => option.trip_id === row.id)
                .map(option => Number(option.price || 0))
                .filter(value => Number.isFinite(value));
            const lowest = prices.length > 0 ? Math.min.apply(null, prices) : null;
            return Object.assign({}, row, {
                statusText: ui.statusLabel(row.status),
                statusTone: ui.statusTone(row.status),
                resortText: row.resort || '待定',
                dateShort: ui.shortText(row.depart_time || '', 16),
                priceText: lowest === null ? '价格待定' : `¥${ui.money(lowest)}`,
                coverImage: categoryImage[row.category || 'club'] || categoryImage.club,
                enroll: ui.enrollmentProgress(row.enrolled, row.capacity),
            });
        });
    },

    onOpenUpcoming(event) {
        wx.navigateTo({
            url: `/pages/trip-detail/trip-detail?id=${event.currentTarget.dataset.id}`,
        });
    },

    onOpenActivities() {
        // 用户主动点击「查看更多」才进入活动列表（非自动跳转），不带分类参数即显示全部活动。
        wx.navigateTo({ url: '/pages/activity-list/activity-list' });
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
