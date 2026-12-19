// 未付款订单补付落地页：小程序码 scene 携带 "o<订单id>"，或小程序内由「我的记录」带 order_id 进入。
// 逻辑：解析订单 id → 校验登录与归属 → 展示订单与应付金额 → 调 /api/wxpay/repay 重新下单 → 经 payment 封装拉起收银台 → 查单确认。
const api = require('../../utils/api');
const ui = require('../../utils/ui');
const guard = require('../../utils/guard');
const payment = require('../../utils/payment');

function parseOrderId(options) {
    const q = options || {};
    // 扫码进入：scene=o<id>（需解码）；小程序内跳转：order_id=<id>。
    let scene = q.scene || '';
    try { scene = decodeURIComponent(scene); } catch (e) { /* ignore */ }
    const fromScene = /^o(\d+)$/.exec(scene);
    if (fromScene) return Number(fromScene[1]);
    const id = Number(q.order_id);
    return id > 0 ? id : 0;
}

Page({
    data: {
        orderId: 0,
        title: '',
        sub: '',
        amountText: '0.00',
        loading: true,
        paying: false,
        paid: false,
        error: '',
    },

    onLoad(options) {
        const orderId = parseOrderId(options);
        if (!orderId) {
            this.setData({ loading: false, error: '支付码无效，请从「我的记录」进入或重新获取支付码' });
            return;
        }
        this.setData({ orderId });
        this.prepare();
    },

    async prepare() {
        this.setData({ loading: true, error: '' });
        const access = await guard.access();
        if (!access.canView) {
            this.setData({ loading: false, error: '请先登录并经管理员审核通过后完成支付' });
            wx.navigateTo({ url: '/pages/login/login' });
            return;
        }
        // 读取订单快照用于展示（服务端 repay 时会再次以订单金额定价，前端金额只作展示）。
        const __swc9 = await Promise.all([
            api.get('trip_orders', this.data.orderId),
            api.list('trip_activities', { limit: 100 }),
        ]);
        const orderRes = __swc9[0], tripsRes = __swc9[1];
        if (orderRes.error || !orderRes.data) {
            this.setData({ loading: false, error: (orderRes.error && orderRes.error.message) || '订单不存在或无权查看' });
            return;
        }
        const order = orderRes.data;
        if (order.payment_status === 'paid') {
            this.setData({ loading: false, paid: true });
            return;
        }
        const trips = (tripsRes.error ? [] : tripsRes.data) || [];
        const trip = trips.find(t => Number(t.id) === Number(order.trip_id));
        this.setData({
            loading: false,
            title: (trip && trip.title) || '参团活动',
            sub: `${order.option_name || '标准档'} · ${order.quantity || 1} 份 · 订单 #${order.id}`,
            amountText: ui.money(order.amount),
        });
    },

    async pay() {
        if (this.data.paying) return;
        this.setData({ paying: true, error: '' });
        // 重新下单：服务端按订单快照定价，返回 payParams。
        const res = await api.wxpayRepay(this.data.orderId);
        if (res.error || !res.data || !res.data.payParams) {
            this.setData({ paying: false, error: (res.error && res.error.message) || '支付发起失败，请稍后重试' });
            return;
        }
        const result = await payment.requestWxPay(res.data.payParams);
        if (!result.ok) {
            this.setData({ paying: false, error: result.reason || '支付未完成' });
            return;
        }
        // 前端 success 后兜底查单，确认到账再显示成功。
        const query = await api.wxpayQuery(this.data.orderId);
        this.setData({ paying: false, paid: true, error: '' });
        if (query.error || !(query.data && query.data.paid)) {
            ui.toast('支付已提交，到账确认中，请稍后在「我的记录」查看');
        }
    },

    retry() { this.prepare(); },

    goRecords() {
        wx.navigateTo({ url: '/pages/my-records/my-records?tab=orders' });
    },
});
