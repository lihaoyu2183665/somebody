const api = require('../../utils/api');
const ui = require('../../utils/ui');
const guard = require('../../utils/guard');

Page({
    data: {
        condition: 'all',
        category: '全部',
        categories: ['全部'].concat(ui.GEAR_CATEGORIES),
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
        // 二手交易的内容概览对访客公开，点进装备详情时才要求注册并通过审核。
        this.setData(Object.assign({ gate: null }, guard.visitorState(access)));
        const result = await api.list('gear_items', { limit: 100 });
        if (result.error) {
            this.setData({ loading: false, error: result.error.message });
            return;
        }
        const rows = guard.approvedOnly(result.data).map(row => Object.assign({}, row, {
            conditionText: row.condition_type === 'new' ? '全新' : '二手闲置',
            statusText: ui.statusLabel(row.status),
            statusTone: ui.statusTone(row.status),
            priceText: ui.money(row.price),
            originalText: row.original_price ? ui.money(row.original_price) : '',
            tradePlaceText: row.trade_place || '面交',
            imagePaths: ui.parseImages(row.images),
            coverUrl: '',
            previewUrls: [],
        }));
        const paths = [];
        rows.forEach(row => paths.push.apply(paths, row.imagePaths));
        const signed = await api.signedUrlsWithThumb(paths);
        let cursor = 0;
        rows.forEach(row => {
            const items = signed.slice(cursor, cursor + row.imagePaths.length);
            cursor += row.imagePaths.length;
            row.coverUrl = items.length ? (items[0].thumb || items[0].hd || items[0].url) : '';
            row.previewUrls = items.map(s => s.hd || s.url);
        });
        this.setData({ all: rows, loading: false });
        this.applyFilter();
    },

    applyFilter() {
        const condition = this.data.condition;
        const category = this.data.category;
        this.setData({
            list: this.data.all.filter(row => {
                if (condition !== 'all' && row.condition_type !== condition) return false;
                if (category !== '全部' && row.category !== category) return false;
                return true;
            }),
        });
    },

    onCondition(event) {
        this.setData({ condition: event.currentTarget.dataset.value });
        this.applyFilter();
    },

    onCategory(event) {
        this.setData({ category: event.currentTarget.dataset.value });
        this.applyFilter();
    },

    // 点击列表缩略图直接打开全屏大图，支持左右切换该装备的多张图片；不进入详情页。
    onPreviewImage(event) {
        const id = Number(event.currentTarget.dataset.id);
        for (let i = 0; i < this.data.all.length; i += 1) {
            if (this.data.all[i].id === id) {
                ui.previewImages(this.data.all[i].previewUrls, 0);
                return;
            }
        }
    },

    onOpen(event) {
        wx.navigateTo({ url: `/pages/gear-detail/gear-detail?id=${event.currentTarget.dataset.id}` });
    },

    onPublish() {
        guard.requirePublish('/pages/gear-edit/gear-edit');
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
