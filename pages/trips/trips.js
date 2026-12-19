const api = require('../../utils/api');
const ui = require('../../utils/ui');
const guard = require('../../utils/guard');
const ACTIVITY_CATEGORIES = ui.ACTIVITY_CATEGORIES;

// 活动入口页：三个图片按钮分类，点击跳转到 activity-list 查看该分类活动。
// 本页不再渲染活动详情列表；权限概览与说明卡片仍对访客开放。
Page({
    data: {
        categories: ACTIVITY_CATEGORIES,
        upcoming: [],
        gate: null,
        isAdmin: false,
        canAct: false,
        canView: false,
        guest: false,
        actHint: '',
    },

    onShow() {
        this.loadAccess();
    },

    async loadAccess() {
        const access = await guard.access();
        // 入口页只加载权限与活动预览，完整列表由分类入口进入的 activity-list 承载；
        // 报名 / 发布 / 收款写操作仍限正式会员 / 管理员。
        const visitor = guard.visitorState(access);
        const canAct = access.canView;
        this.setData({
            gate: null, isAdmin: access.isAdmin,
            canAct, canView: visitor.canView, guest: visitor.guest, actHint: visitor.actHint,
        });
        // 分类入口下方「正在发生」：近期报名中的活动，失败不影响入口页渲染。
        const [activityResult, optionResult] = await Promise.all([
            api.list('trip_activities', { limit: 100 }),
            api.list('trip_price_options', { limit: 300 }),
        ]);
        this.setData({ upcoming: this.buildUpcoming(activityResult, optionResult) });
    },

    // 「正在发生」：取报名中的活动，按出发时间就近排序，最多 3 条。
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
        // 用户主动点击「查看更多」才进入完整活动列表（非自动跳转），不带分类参数即显示全部活动。
        wx.navigateTo({ url: '/pages/activity-list/activity-list' });
    },

    onCategory(event) {
        const value = event.currentTarget.dataset.value;
        wx.navigateTo({
            url: `/pages/activity-list/activity-list?category=${value}`,
        });
    },

    async onRefresh() {
        await this.loadAccess();
        ui.success('活动已刷新');
    },

    onLogin() {
        if (this.data.guest) {
            wx.navigateTo({ url: '/pages/login/login' });
            return;
        }
        wx.switchTab({ url: '/pages/mine/mine' });
    },
});
