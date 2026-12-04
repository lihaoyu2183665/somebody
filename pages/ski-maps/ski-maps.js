const api = require('../../utils/api');
const ui = require('../../utils/ui');

// 雪场图列表：公共资料，访客也可浏览。数据由管理员在网页后台录入。
Page({
    data: {
        loading: true,
        error: '',
        list: [],
        all: [],
        regions: ['全部'],
        region: '全部',
    },

    onShow() {
        this.load();
    },

    async load() {
        this.setData({ loading: true, error: '' });
        const result = await api.list('ski_resorts', { order: 'sort_order', ascending: true, limit: 200 });
        if (result.error) {
            this.setData({ loading: false, error: result.error.message });
            return;
        }
        const rows = (result.data || []).filter(row => !row.status || row.status === 'active');
        const paths = [];
        rows.forEach(row => {
            row.imagePaths = ui.parseImages(row.images);
            row.coverPath = row.imagePaths[0] || '';
            row.imageCount = row.imagePaths.length;
            row.regionText = row.region || '未知地区';
            if (row.coverPath) paths.push(row.coverPath);
        });
        const urls = await api.signedUrls(paths);
        let cursor = 0;
        rows.forEach(row => {
            row.coverUrl = row.coverPath ? (urls[cursor++] || '') : '';
        });
        const regions = ['全部'];
        rows.forEach(row => { if (row.regionText && regions.indexOf(row.regionText) < 0) regions.push(row.regionText); });
        this.setData({ all: rows, regions, loading: false });
        this.applyFilter();
    },

    applyFilter() {
        const region = this.data.region;
        this.setData({
            list: region === '全部' ? this.data.all : this.data.all.filter(row => row.regionText === region),
        });
    },

    onRegion(event) {
        this.setData({ region: event.currentTarget.dataset.value });
        this.applyFilter();
    },

    onOpen(event) {
        wx.navigateTo({ url: `/pages/ski-map-detail/ski-map-detail?id=${event.currentTarget.dataset.id}` });
    },

    async onRefresh() {
        await this.load();
        ui.success('雪场图已刷新');
    },
});
