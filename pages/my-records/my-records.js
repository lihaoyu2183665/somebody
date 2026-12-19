const api = require('../../utils/api');
const ui = require('../../utils/ui');
const guard = require('../../utils/guard');
const payment = require('../../utils/payment');

function timeText(value) {
    if (!value) return '';
    const date = new Date(value);
    if (isNaN(date.getTime())) return '';
    const pad = number => (number < 10 ? `0${number}` : `${number}`);
    return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

// 个人记录页按入口单一展示：标题与下方标签都跟随入口名称，不再提供 tab 间切换。
const TAB_TITLES = {
    posts: '我的发布',
    signups: '拼车报名',
    roster: '参与记录',
    orders: '订单管理',
    bookings: '约课预约',
};

const POST_SOURCES = [
    {
        table: 'carpool_posts',
        typeText: '滑雪搭子',
        path: id => `/pages/carpool-detail/carpool-detail?id=${id}`,
        edit: id => `/pages/carpool-edit/carpool-edit?id=${id}`,
    },
    {
        table: 'trip_activities',
        typeText: '俱乐部参团',
        path: id => `/pages/trip-detail/trip-detail?id=${id}`,
        edit: id => `/pages/trip-edit/trip-edit?id=${id}`,
    },
    {
        table: 'gear_items',
        typeText: '雪具交易',
        path: id => `/pages/gear-detail/gear-detail?id=${id}`,
        edit: id => `/pages/gear-edit/gear-edit?id=${id}`,
    },
    {
        table: 'coaches',
        typeText: '教练主页',
        path: id => `/pages/coach-detail/coach-detail?id=${id}`,
        edit: id => `/pages/coach-edit/coach-edit?id=${id}`,
    },
];

Page({
    data: {
        tab: 'posts',
        tabTitle: TAB_TITLES.posts,
        loading: true,
        error: '',
        list: [],
        gate: null,
        refundOrder: null,
        refundAmount: '',
        refundReason: '',
        refundSubmitting: false,
    },

    onLoad(options) {
        const valid = Object.keys(TAB_TITLES);
        const tab = options && valid.indexOf(options.tab) >= 0 ? options.tab : 'posts';
        this.setData({ tab, tabTitle: TAB_TITLES[tab] });
    },

    onShow() {
        this.load();
    },

    async load() {
        this.setData({ loading: true, error: '' });
        const access = await guard.access();
        if (!access.canView) {
            this.setData({ loading: false, gate: access.gate, list: [] });
            return;
        }
        this.setData({ gate: null });
        const uid = access.session.user.id;
        const isAdmin = access.isAdmin;
        const ownerFilter = [{ column: 'owner_id', value: uid }];
        let list = [];
        if (this.data.tab === 'posts') {
            const results = await Promise.all(
                POST_SOURCES.map(source => api.list(source.table, { filters: ownerFilter, limit: 100 })),
            );
            list = [];
            results.forEach((result, index) => {
                if (result.error) return;
                const source = POST_SOURCES[index];
                result.data.forEach(row => list.push({
                    key: `${source.table}-${row.id}`,
                    id: row.id,
                    table: source.table,
                    typeText: source.typeText,
                    title: row.title || row.name || '未命名',
                    sub: row.depart_time || row.resort || row.specialties || '点击查看完整信息',
                    statusText: ui.statusLabel(row.status),
                    reviewText: ui.reviewLabel(row.review_status),
                    reviewNote: row.review_note || '',
                    timeText: timeText(row.created_at),
                    path: source.path(row.id),
                    // 参团活动仅管理员、教练资料仅教练 / 管理员可编辑，其他人不应看到编辑入口。
                    editPath: (source.table === 'trip_activities' && !isAdmin)
                        || (source.table === 'coaches' && !access.canCoach)
                        ? '' : source.edit(row.id),
                }));
            });
            list.sort((a, b) => (a.timeText < b.timeText ? 1 : -1));
        } else if (this.data.tab === 'signups') {
            const __swc6 = await Promise.all([
                api.list('carpool_signups', { filters: ownerFilter, limit: 100 }),
                api.list('carpool_posts', { limit: 100 }),
            ]);
            const records = __swc6[0], posts = __swc6[1];
            if (records.error) {
                this.setData({ loading: false, error: records.error.message });
                return;
            }
            const lookup = {};
            (posts.error ? [] : posts.data).forEach(row => { lookup[row.id] = row; });
            list = records.data.map(row => ({
                key: `signup-${row.id}`,
                id: row.id,
                table: 'carpool_signups',
                typeText: '拼车报名',
                title: (lookup[row.post_id] && lookup[row.post_id].title) || '出行信息已删除',
                sub: `${row.seats} 人 · ${row.note || '无备注'}`,
                statusText: ui.statusLabel(row.status),
                timeText: timeText(row.created_at),
                path: row.post_id ? `/pages/carpool-detail/carpool-detail?id=${row.post_id}` : '',
                editPath: '',
            }));
        } else if (this.data.tab === 'roster' || this.data.tab === 'orders') {
            // 参与记录：自己全部报名订单（含已付款，只读台账 + 取消参加）；订单管理：全部订单（已付可退款/未付可继续支付）。
            const isManage = this.data.tab === 'orders';
            const __swc7 = await Promise.all([
                api.list('trip_orders', { filters: ownerFilter, limit: 100 }),
                api.list('trip_activities', { limit: 100 }),
            ]);
            const records = __swc7[0], trips = __swc7[1];
            if (records.error) {
                this.setData({ loading: false, error: records.error.message });
                return;
            }
            const lookup = {};
            (trips.error ? [] : trips.data).forEach(row => { lookup[row.id] = row; });
            const rows = records.data;
            list = rows.map(row => ({
                key: `order-${row.id}`,
                id: row.id,
                table: 'trip_orders',
                typeText: isManage ? '订单管理' : '参与记录',
                title: (lookup[row.trip_id] && lookup[row.trip_id].title) || '活动已删除',
                sub: `${row.option_name || '标准档'} · ${row.quantity} 份 · 合计 ¥${ui.money(row.amount)}`,
                statusText: ui.statusLabel(row.status),
                paymentText: payment.paymentStatusLabel(row.payment_status),
                paymentTone: payment.paymentTone(row.payment_status),
                outTradeNo: row.out_trade_no || '',
                isPaid: row.payment_status === 'paid',
                paymentStatus: row.payment_status,
                refundStatus: row.refund_status || 'none',
                refundText: payment.refundStatusLabel(row.refund_status),
                refundTone: payment.refundTone(row.refund_status),
                refundAmountText: row.refund_amount ? ui.money(row.refund_amount) : (row.refund_requested_amount ? ui.money(row.refund_requested_amount) : ''),
                refundReason: row.refund_reason || '',
                refundReviewNote: row.refund_review_note || '',
                timeText: timeText(row.created_at),
                path: row.trip_id ? `/pages/trip-detail/trip-detail?id=${row.trip_id}` : '',
                editPath: '',
            }));
        } else {
            const __swc8 = await Promise.all([
                api.list('coach_bookings', { filters: ownerFilter, limit: 100 }),
                api.list('coaches', { limit: 100 }),
            ]);
            const records = __swc8[0], coaches = __swc8[1];
            if (records.error) {
                this.setData({ loading: false, error: records.error.message });
                return;
            }
            const lookup = {};
            (coaches.error ? [] : coaches.data).forEach(row => { lookup[row.id] = row; });
            list = records.data.map(row => ({
                key: `booking-${row.id}`,
                id: row.id,
                table: 'coach_bookings',
                typeText: '约课预约',
                title: (lookup[row.coach_id] && lookup[row.coach_id].name) || '教练资料已删除',
                sub: `${row.slot_text || '已选时段'} · ${row.contact_name || ''}`,
                statusText: ui.statusLabel(row.status),
                timeText: timeText(row.created_at),
                path: row.coach_id ? `/pages/coach-detail/coach-detail?id=${row.coach_id}` : '',
                editPath: '',
            }));
        }
        // 统一计算展示标志，避免 WXML 里写复杂条件表达式。
        // 参与记录（roster）：全部报名的只读台账，提供「取消参加」；已支付的引导先去订单管理退款。
        // 订单管理（orders）：全部订单，已支付可申请退款/撤销申请，未支付可继续支付/取消。
        list.forEach(item => {
            const isOrderView = item.table === 'trip_orders';
            const isManage = this.data.tab === 'orders';
            item.showPayment = isOrderView;
            // 继续支付：仅订单管理的未支付订单。
            item.showRepay = isOrderView && isManage && !item.isPaid;
            // 取消订单：订单管理的未支付订单；非订单记录保持可取消。
            item.showCancel = isOrderView ? (isManage && !item.isPaid) : true;
            // 取消参加：仅参与记录的订单，已支付点击后引导先退款。
            item.showCancelAttend = isOrderView && this.data.tab === 'roster';
            // 申请退款：仅订单管理的已支付订单；无申请/已驳回/失败可再次申请；审核中不可重复申请。
            item.showRefund = isOrderView && isManage && item.isPaid
                && ['none', 'rejected', 'failed'].indexOf(item.refundStatus) >= 0;
            // 撤销退款：仅订单管理中审核中的申请可撤销。
            item.showCancelRefund = isOrderView && isManage && item.refundStatus === 'requesting';
        });
        this.setData({ list, loading: false });
    },

    async onRefresh() {
        await this.load();
        if (this.data.gate) ui.toast('仍在审核中，请稍后再试');
        else ui.success('审核已通过，已解锁全部功能');
    },

    onTab(event) {
        const tab = event.currentTarget.dataset.value;
        if (!TAB_TITLES[tab]) return;
        this.setData({ tab, tabTitle: TAB_TITLES[tab] });
        this.load();
    },

    // 未付款订单继续支付：进入补付落地页，由该页重新下单并拉起微信支付。
    onRepay(event) {
        const id = Number(event.currentTarget.dataset.id);
        if (!id) return;
        wx.navigateTo({ url: `/pages/order-pay/order-pay?order_id=${id}` });
    },

    // 申请退款：打开弹窗，金额默认取订单实付金额（管理员审核时可调整实际退款金额）。
    onOpenRefund(event) {
        const id = Number(event.currentTarget.dataset.id);
        const item = this.data.list.find(row => row.id === id);
        if (!item || !item.isPaid) return;
        const amountText = (String(item.sub || '').match(/合计 ¥([\d.]+)/) || [])[1] || '';
        this.setData({
            refundOrder: { id, title: item.title },
            refundAmount: amountText,
            refundReason: '',
            refundSubmitting: false,
        });
    },

    onCloseRefund() {
        this.setData({ refundOrder: null, refundSubmitting: false });
    },

    onRefundAmountInput(event) {
        this.setData({ refundAmount: event.detail.value });
    },

    onRefundReasonInput(event) {
        this.setData({ refundReason: event.detail.value });
    },

    async onSubmitRefund() {
        const order = this.data.refundOrder;
        if (!order || this.data.refundSubmitting) return;
        const amount = Number(this.data.refundAmount);
        const reason = String(this.data.refundReason || '').trim();
        if (!(amount > 0)) { ui.toast('请填写有效的退款金额'); return; }
        if (!reason) { ui.toast('请填写退款原因'); return; }
        this.setData({ refundSubmitting: true });
        const result = await api.refundApply(order.id, amount, reason);
        this.setData({ refundSubmitting: false });
        if (result.error) { ui.toast(result.error.message); return; }
        this.setData({ refundOrder: null });
        ui.success('退款申请已提交，待管理员审核');
        this.load();
    },

    // 撤销退款申请（审核前）。
    async onCancelRefund(event) {
        const id = Number(event.currentTarget.dataset.id);
        if (!id) return;
        const agreed = await ui.confirm('确定撤销这条退款申请吗？', '撤销申请');
        if (!agreed) return;
        const result = await api.refundCancel(id);
        if (result.error) { ui.toast(result.error.message); return; }
        ui.success('已撤销退款申请');
        this.load();
    },

    onOpen(event) {
        const path = event.currentTarget.dataset.path;
        if (!path) {
            ui.toast('原始内容已删除');
            return;
        }
        wx.navigateTo({ url: path });
    },

    onEdit(event) {
        wx.navigateTo({ url: event.currentTarget.dataset.path });
    },

    // 参与记录里的「取消参加」：已支付订单引导先到订单管理申请退款，避免钱收了记录却删除造成账实不符。
    onCancelAttend(event) {
        const id = Number(event.currentTarget.dataset.id);
        const target = this.data.list.find(row => row.id === id);
        if (target && target.isPaid) {
            wx.showModal({
                title: '已支付订单',
                content: '该订单已付款，请先到「订单管理」申请退款，审核通过、钱款退回后再取消参加。',
                confirmText: '去订单管理',
                cancelText: '知道了',
                success: res => {
                    if (res.confirm) wx.navigateTo({ url: '/pages/my-records/my-records?tab=orders' });
                },
            });
            return;
        }
        return this.onRemove(event);
    },

    async onRemove(event) {
        const table = event.currentTarget.dataset.table;
        const id = Number(event.currentTarget.dataset.id);
        const isPost = this.data.tab === 'posts';
        const target = this.data.list.find(row => row.id === id);
        if (target && target.isPaid) {
            ui.toast('已支付订单请先到订单管理申请退款');
            return;
        }
        const agreed = await ui.confirm(
            isPost ? '删除后不可恢复，相关报名记录也会清除。' : '确定取消这条记录吗？',
            isPost ? '删除记录' : '取消记录',
        );
        if (!agreed) return;
        const result = await api.remove(table, id);
        if (result.error) {
            ui.toast(result.error.message);
            return;
        }
        ui.success(isPost ? '已删除' : '已取消');
        this.load();
    },
});
