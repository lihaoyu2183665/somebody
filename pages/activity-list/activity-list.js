const api = require('../../utils/api');
const ui = require('../../utils/ui');
const guard = require('../../utils/guard');
const payment = require('../../utils/payment');
const avatarUtil = require('../../utils/avatar');
const ACTIVITY_CATEGORIES = ui.ACTIVITY_CATEGORIES;

// 活动列表：由 trips 页四个图片入口进入，按入口分类只显示对应活动，标题显示实际入口分类。
// 访客可浏览概览，报名 / 发布 / 收款仍限正式会员与管理员。
Page({
    data: {
        category: 'club',
        categoryLabel: '',
        loading: true,
        error: '',
        list: [],
        all: [],
        gate: null,
        isAdmin: false,
        canAct: false,
        canView: false,
        guest: false,
        actHint: '',
    },

    // 入口分类：俱乐部参团 / 户外 / 青少年儿童 / 雪票；标题与列表都按该分类显示。
    onLoad(options) {
        const value = (options && options.category) || '';
        const found = ACTIVITY_CATEGORIES.find(item => item.value === value);
        const category = found ? value : '';
        const label = found ? found.label : '活动';
        this.setData({ category, categoryLabel: label });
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
        this.setData({
            gate: null, isAdmin: access.isAdmin,
            canAct, canView: visitor.canView, guest: visitor.guest, actHint: visitor.actHint,
        });
        const __swc0 = await Promise.all([
            api.list('trip_activities', { limit: 100 }),
            api.list('trip_price_options', { limit: 300 }),
        ]);
        const activityResult = __swc0[0], optionResult = __swc0[1];
        if (activityResult.error) {
            this.setData({ loading: false, error: activityResult.error.message });
            return;
        }
        const activities = guard.approvedOnly(activityResult.data);
        const visibleIds = {};
        activities.forEach(row => { visibleIds[row.id] = true; });
        const options = (optionResult.error ? [] : optionResult.data)
            .filter(option => visibleIds[option.trip_id]);
        // 活动列表封面取活动详情第一张图，批量签缩略图（列表）与高清图（点开预览）。
        // 按图片路径查表，禁止在异步并发回调里用自增游标（完成顺序不定会让封面串到别的活动）。
        const firstCoverPaths = activities.map(row => ui.parseImages(row.detail_images)[0] || '').filter(Boolean);
        const coverSigned = await api.signedUrlsWithThumb(firstCoverPaths);
        const coverMap = ui.mapSignedUrls(firstCoverPaths, coverSigned);
        const rows = await Promise.all(activities.map(async row => {
            const prices = options
                .filter(option => option.trip_id === row.id)
                .map(option => Number(option.price || 0))
                .filter(value => Number.isFinite(value));
            const lowest = prices.length > 0 ? Math.min.apply(null, prices) : null;
            const degraded = false;
            // 报名截止：deadline 严格早于今天才算截止，截止当天仍可报名。
            // 状态标签与水印印章保持同口径，避免过期卡片仍显示「报名中」自相矛盾。
            const signupClosed = ui.isSignupClosed(row.deadline);
            const owner = await avatarUtil.publisher(row);
            const firstCover = ui.parseImages(row.detail_images)[0] || '';
            const cover = firstCover ? coverMap[firstCover] : null;
            return Object.assign({}, row, {
                isPinned: Number(row.pinned) === 1,
                coverUrl: cover ? (cover.thumb || cover.hd || cover.url) : '',
                coverPreviewUrl: cover ? (cover.hd || cover.url) : '',
                statusText: signupClosed ? '已截止' : ui.statusLabel(row.status),
                statusTone: signupClosed ? 'muted' : ui.statusTone(row.status),
                isOpen: row.status === 'open' && !signupClosed,
                signupClosed: signupClosed,
                resortText: row.resort || '待定',
                priceText: lowest === null ? '价格待定' : `¥${ui.money(lowest)}`,
                paymentText: payment.methodLabel(row.payment_method, degraded),
                paymentOnline: row.payment_method === 'online',
                ownerText: owner.name,
                ownerPhotoUrl: owner.photoUrl,
                ownerAvatarClass: owner.className,
                ownerGlyph: owner.glyph,
                ownerFrameClass: owner.frameClass,
                // 人数进度条：enrolled 由后端按报名订单人数批量附带，与详情页同口径。
                enroll: ui.enrollmentProgress(row.enrolled, row.capacity),
            });
        }));
        // 只显示与入口分类一致的活动；老数据无 category 字段归入「俱乐部参团」。
        // 无合法分类参数时（found 为空）显示全部，避免空列表。
        const category = this.data.category;
        const list = category ? rows.filter(row => (row.category || 'club') === category) : rows.slice();
        // 每个分类的置顶活动排在最前；后端已保证置顶唯一，前端按标记兜底排序。
        list.sort((a, b) => {
            const pa = a.isPinned ? 1 : 0;
            const pb = b.isPinned ? 1 : 0;
            if (pa !== pb) return pb - pa;
            return String(b.created_at || '').localeCompare(String(a.created_at || ''));
        });
        this.setData({ all: rows, list, loading: false });
    },

    // 管理员设置 / 取消本分类置顶活动（每个分类最多一个，服务端自动取消同分类旧置顶）。
    async onTogglePin(event) {
        if (!this.data.isAdmin) return;
        const id = event.currentTarget.dataset.id;
        const row = (this.data.list || []).find(item => String(item.id) === String(id));
        if (!row) return;
        const next = row.isPinned ? 0 : 1;
        const tip = next
            ? `将「${row.title}」设为本分类置顶活动？同分类原有置顶将自动取消。`
            : `取消「${row.title}」的置顶？`;
        const confirmed = await ui.confirm(tip);
        if (!confirmed) return;
        const res = await api.update('trip_activities', id, { pinned: next });
        if (res.error) return ui.toast(res.error.message);
        ui.success(next ? '已置顶' : '已取消置顶');
        await this.load();
    },

    onOpen(event) {
        wx.navigateTo({
            url: `/pages/trip-detail/trip-detail?id=${event.currentTarget.dataset.id}`,
        });
    },

    onPreviewImage(event) {
        const index = Number(event.currentTarget.dataset.index) || 0;
        const row = (this.data.list || [])[index] || {};
        ui.previewImages([row.coverPreviewUrl || row.coverUrl], 0);
    },

    onPublish() {
        // 从分类列表点新建时预选当前分类（雪票无需时间地点出行字段）。
        const category = this.data.category;
        guard.requireAdminPublish('/pages/trip-edit/trip-edit' + (category ? `?category=${category}` : ''));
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
