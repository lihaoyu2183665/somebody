const api = require('../../utils/api');
const ui = require('../../utils/ui');
const guard = require('../../utils/guard');
const payment = require('../../utils/payment');
const ACTIVITY_CATEGORIES = ui.ACTIVITY_CATEGORIES;

// 活动列表：由 trips 页三个图片入口进入，标题显示实际入口分类，列表统一展示全部活动。
// 访客可浏览概览，报名 / 发布 / 收款仍限正式会员与管理员。
Page({
    data: {
        categoryLabel: '',
        loading: true,
        error: '',
        list: [],
        all: [],
        gate: null,
        isAdmin: false,
        gatewayReady: false,
        canAct: false,
        canView: false,
        guest: false,
        actHint: '',
    },

    // 标题显示实际入口分类（俱乐部参团 / 户外 / 青少年儿童），列表内容仍为全部活动。
    onLoad(options) {
        const value = (options && options.category) || '';
        const found = ACTIVITY_CATEGORIES.find(item => item.value === value);
        const label = found ? found.label : '活动';
        this.setData({ categoryLabel: label });
        wx.setNavigationBarTitle({ title: label });
    },

    onShow() {
        this.load();
    },

    async load() {
        this.setData({ loading: true, error: '' });
        const access = await guard.access();
        const visitor = guard.visitorState(access);
        const canAct = access.canView;
        const ready = payment.readiness().ready;
        this.setData({
            gate: null, isAdmin: access.isAdmin, gatewayReady: ready,
            canAct, canView: visitor.canView, guest: visitor.guest, actHint: visitor.actHint,
        });
        const [activityResult, optionResult] = await Promise.all([
            api.list('trip_activities', { limit: 100 }),
            api.list('trip_price_options', { limit: 300 }),
        ]);
        if (activityResult.error) {
            this.setData({ loading: false, error: activityResult.error.message });
            return;
        }
        const activities = guard.approvedOnly(activityResult.data);
        const visibleIds = {};
        activities.forEach(row => { visibleIds[row.id] = true; });
        const options = (optionResult.error ? [] : optionResult.data)
            .filter(option => visibleIds[option.trip_id]);
        const rows = activities.map(row => {
            const prices = options
                .filter(option => option.trip_id === row.id)
                .map(option => Number(option.price || 0))
                .filter(value => Number.isFinite(value));
            const lowest = prices.length > 0 ? Math.min.apply(null, prices) : null;
            const degraded = row.payment_method === 'online' && !ready;
            return Object.assign({}, row, {
                statusText: ui.statusLabel(row.status),
                isOpen: row.status === 'open',
                resortText: row.resort || '待定',
                priceText: lowest === null ? '价格待定' : `¥${ui.money(lowest)}`,
                paymentText: payment.methodLabel(row.payment_method, degraded),
                paymentOnline: row.payment_method === 'online',
            });
        });
        // 不按分类、也不按来源过滤，三个入口统一展示全部活动。
        this.setData({ all: rows, list: rows.slice(), loading: false });
    },

    onOpen(event) {
        wx.navigateTo({
            url: `/pages/trip-detail/trip-detail?id=${event.currentTarget.dataset.id}`,
        });
    },

    onPublish() {
        guard.requireAdminPublish('/pages/trip-edit/trip-edit');
    },

    onPayment() {
        if (!this.data.isAdmin) return;
        wx.navigateTo({ url: '/pages/payment/payment' });
    },

    async onRefresh() {
        await this.load();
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
