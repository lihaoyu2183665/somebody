const ui = require('../../utils/ui');
const guard = require('../../utils/guard');
const api = require('../../utils/api');
const ACTIVITY_CATEGORIES = ui.ACTIVITY_CATEGORIES;

// 活动入口页：俱乐部参团 / 户外 / 青少年儿童 / 雪票四个图片按钮分类，点击跳转到 activity-list 查看该分类活动。
// 分类入口下方滚动播报最近报名动态（昵称打码、公开可读），每条 GO 直达对应活动详情。
Page({
    data: {
        categories: ACTIVITY_CATEGORIES,
        pinnedRows: [],
        gate: null,
        isAdmin: false,
        canAct: false,
        canView: false,
        guest: false,
        actHint: '',
        feed: [],
        feedIndex: 0,
    },

    onShow() {
        this.loadAccess();
        this.loadFeed();
        this.loadPinned();
    },

    // 分模块活动总览：俱乐部参团 / 户外 / 青少年儿童 / 雪票各分类展示全部已审核活动（含已结束），
    // 每个分类置顶活动排最前；封面取详情第一张图并按路径映射签名链接，点击直达活动详情。
    async loadPinned() {
        const buildGroups = () => ACTIVITY_CATEGORIES.map(item => ({
            value: item.value,
            label: item.label,
            activities: [],
        }));
        try {
            const result = await api.list('trip_activities', { limit: 500 });
            if (result && result.error) return;
            const rows = guard.approvedOnly((result && result.data) || []);
            const byCategory = {};
            const coverPaths = [];
            ACTIVITY_CATEGORIES.forEach(item => { byCategory[item.value] = []; });
            rows.forEach(row => {
                const key = row.category || 'club';
                if (!byCategory[key]) return;
                const coverPath = ui.parseImages(row.detail_images)[0] || '';
                if (coverPath) coverPaths.push(coverPath);
                byCategory[key].push({ row, coverPath });
            });
            // 按图片路径查表，禁止在异步回调里用自增游标取签名链接（避免封面串位）。
            const coverSigned = await api.signedUrlsWithThumb(coverPaths);
            const coverMap = ui.mapSignedUrls(coverPaths, coverSigned);
            const groups = ACTIVITY_CATEGORIES.map(item => ({
                value: item.value,
                label: item.label,
                activities: (byCategory[item.value] || [])
                    .sort((a, b) => {
                        const pa = Number(a.row.pinned) === 1 ? 1 : 0;
                        const pb = Number(b.row.pinned) === 1 ? 1 : 0;
                        if (pa !== pb) return pb - pa;
                        return String(b.row.created_at || '').localeCompare(String(a.row.created_at || ''));
                    })
                    .map(entry => {
                        const row = entry.row;
                        const cover = entry.coverPath ? coverMap[entry.coverPath] : null;
                        const ended = ui.isSignupClosed(row.deadline) || row.status === 'closed';
                        return {
                            id: row.id,
                            title: row.title,
                            meta: [row.depart_time, row.resort].filter(Boolean).join(' · ')
                                || (row.deadline ? `截止 ${String(row.deadline).slice(0, 10)}` : ''),
                            coverUrl: cover ? (cover.thumb || cover.hd || cover.url) : '',
                            coverPreviewUrl: cover ? (cover.hd || cover.url) : '',
                            isPinned: Number(row.pinned) === 1,
                            ended,
                            statusText: ended ? '已结束' : ui.statusLabel(row.status),
                        };
                    }),
            }));
            this.setData({ pinnedRows: groups });
        } catch (e) {
            this.setData({ pinnedRows: buildGroups() });
        }
    },

    onHide() {
        this.stopFeedTimer();
    },

    onUnload() {
        this.stopFeedTimer();
    },

    // 报名播报：公开接口，失败时静默（不遮挡分类入口）；逐条轮播，每条带活动 id 供 GO 跳转。
    async loadFeed() {
        try {
            const result = await api.tripFeed();
            const rows = result && !result.error && result.data && result.data.list ? result.data.list : [];
            if (!rows.length) {
                this.stopFeedTimer();
                this.setData({ feed: [], feedIndex: 0 });
                return;
            }
            const feed = rows
                .filter(row => row && Number(row.tripId) > 0)
                .map(row => {
                    let text = `${row.nick}报名了${row.title}`;
                    if (row.dateText) text += `｜${row.dateText}`;
                    if (row.priceText) text += `，${row.priceText}`;
                    return { tripId: Number(row.tripId), text };
                });
            if (!feed.length) {
                this.stopFeedTimer();
                this.setData({ feed: [], feedIndex: 0 });
                return;
            }
            this.setData({ feed, feedIndex: 0 });
            this.startFeedTimer();
        } catch (e) {
            this.stopFeedTimer();
            this.setData({ feed: [], feedIndex: 0 });
        }
    },

    startFeedTimer() {
        this.stopFeedTimer();
        if (this.data.feed.length <= 1) return;
        this._feedTimer = setInterval(() => {
            this.setData({ feedIndex: (this.data.feedIndex + 1) % this.data.feed.length });
        }, 4000);
    },

    stopFeedTimer() {
        if (this._feedTimer) {
            clearInterval(this._feedTimer);
            this._feedTimer = null;
        }
    },

    // GO：直接跳到当前这条播报对应的活动详情。
    onFeedGo() {
        const item = this.data.feed[this.data.feedIndex];
        if (!item || !item.tripId) return;
        wx.navigateTo({
            url: `/pages/trip-detail/trip-detail?id=${item.tripId}`,
        });
    },

    async loadAccess() {
        const access = await guard.access();
        // 入口页仅渲染权限概览提示，不加载活动列表；报名 / 发布 / 收款写操作仍限正式会员 / 管理员。
        const visitor = guard.visitorState(access);
        const canAct = access.canView;
        this.setData({
            gate: null, isAdmin: access.isAdmin,
            canAct, canView: visitor.canView, guest: visitor.guest, actHint: visitor.actHint,
        });
    },

    onCategory(event) {
        const value = event.currentTarget.dataset.value;
        wx.navigateTo({
            url: `/pages/activity-list/activity-list?category=${value}`,
        });
    },

    // 分模块置顶活动：点标题直达活动详情，不进入分类列表。
    onPinnedGo(event) {
        const id = event.currentTarget.dataset.id;
        if (!id) return;
        wx.navigateTo({
            url: `/pages/trip-detail/trip-detail?id=${id}`,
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
