const api = require('../../utils/api');
const ui = require('../../utils/ui');

// 雪场图详情：展示雪场资料与全部雪道图，点图走 wx.previewImage（支持双指缩放与保存）。
Page({
    data: {
        loading: true,
        error: '',
        id: null,
        resort: null,
        photos: [],
        imageUrls: [],
    },

    onLoad(options) {
        this.setData({ id: options.id });
        this.load();
    },

    async load() {
        this.setData({ loading: true, error: '' });
        const result = await api.get('ski_resorts', this.data.id);
        if (result.error) {
            this.setData({ loading: false, error: result.error.message });
            return;
        }
        const row = result.data;
        if (!row) {
            this.setData({ loading: false, error: '雪场资料不存在或已下架' });
            return;
        }
        const paths = ui.parseImages(row.images);
        if (!paths.length) {
            this.setData({
                loading: false,
                resort: Object.assign({}, row, { regionText: row.region || '未知地区', isIndoor: Number(row.indoor) === 1 }),
                photos: [],
                imageUrls: [],
            });
            return;
        }
        const urls = await api.signedUrls(paths);
        const photos = paths.map((p, i) => ({ path: p, url: urls[i] || '' }));
        this.setData({
            loading: false,
            resort: Object.assign({}, row, { regionText: row.region || '未知地区', isIndoor: Number(row.indoor) === 1 }),
            photos,
            imageUrls: photos.map(p => p.url).filter(Boolean),
        });
    },

    onPreview(event) {
        const index = Number(event.currentTarget.dataset.index) || 0;
        const urls = this.data.imageUrls;
        if (!urls.length) return;
        wx.previewImage({ current: urls[index] || urls[0], urls });
    },

    async onRefresh() {
        await this.load();
    },
});
