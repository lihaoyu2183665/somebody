const ui = require('../../utils/ui');
const guard = require('../../utils/guard');
const payment = require('../../utils/payment');
const ACTIVITY_CATEGORIES = ui.ACTIVITY_CATEGORIES;

// 活动入口页：三个图片按钮分类，点击跳转到 activity-list 查看该分类活动。
// 本页不再渲染活动详情列表；权限概览与说明卡片仍对访客开放。
Page({
    data: {
        categories: ACTIVITY_CATEGORIES,
        gate: null,
        isAdmin: false,
        gatewayReady: false,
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
        // 入口页仅渲染权限概览提示，不加载活动列表；报名 / 发布 / 收款写操作仍限正式会员 / 管理员。
        const visitor = guard.visitorState(access);
        const canAct = access.canView;
        this.setData({
            gate: null, isAdmin: access.isAdmin,
            gatewayReady: payment.readiness().ready,
            canAct, canView: visitor.canView, guest: visitor.guest, actHint: visitor.actHint,
        });
    },

    onCategory(event) {
        const value = event.currentTarget.dataset.value;
        wx.navigateTo({
            url: `/pages/activity-list/activity-list?category=${value}`,
        });
    },

    onPayment() {
        if (!this.data.isAdmin) return;
        wx.navigateTo({ url: '/pages/payment/payment' });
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
