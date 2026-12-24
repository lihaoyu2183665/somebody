const api = require('../../utils/api');
const ui = require('../../utils/ui');

// 雪场图列表：公共资料，访客也可浏览。数据由管理员在网页后台录入。
// 按省份分组展示，省份可折叠；数据按 sort_order 排序，与全国雪场分布图一致。
Page({
    data: {
        loading: true,
        error: '',
        groups: [],      // [{ province, count, indoorCount, expanded, resorts }]
        totalCount: 0,
        provinceCount: 0,
    },

    onShow() {
        this.load();
    },

    async load() {
        this.setData({ loading: true, error: '' });
        const result = await api.list('ski_resorts', { order: 'sort_order', ascending: true, limit: 500 });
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
            row.isIndoor = Number(row.indoor) === 1;
            paths.push.apply(paths, row.imagePaths);
        });
        // 用缩略图做列表封面，点开预览用高清图；无档位时回退原图。
        const signed = await api.signedUrlsWithThumb(paths);
        let cursor = 0;
        rows.forEach(row => {
            const items = signed.slice(cursor, cursor + row.imagePaths.length);
            cursor += row.imagePaths.length;
            row.coverUrl = items.length ? (items[0].thumb || items[0].hd || items[0].url) : '';
            row.previewUrls = items.map(s => s.hd || s.url);
        });

        // 上一轮展开状态按省份记住，刷新后保持用户的展开习惯。
        const previous = {};
        (this.data.groups || []).forEach(g => { previous[g.province] = g.expanded; });
        const byProvince = new Map();
        rows.forEach(row => {
            const province = (row.region || '未知地区').toString().split('·')[0].trim() || '未知地区';
            if (!byProvince.has(province)) byProvince.set(province, []);
            byProvince.get(province).push(row);
        });
        const groups = Array.from(byProvince.entries()).map(entry => {
            const province = entry[0];
            const resorts = entry[1];
            return {
                province,
                count: resorts.length,
                indoorCount: resorts.filter(r => r.isIndoor).length,
                expanded: previous[province] !== false, // 默认展开
                resorts,
            };
        });
        this.setData({
            groups,
            totalCount: rows.length,
            provinceCount: groups.length,
            loading: false,
        });
    },

    // 省份标题点击：整组展开/收起
    onToggleGroup(event) {
        const province = event.currentTarget.dataset.province;
        const groups = this.data.groups.map(g =>
            g.province === province ? Object.assign({}, g, { expanded: !g.expanded }) : g
        );
        this.setData({ groups });
    },

    onToggleAll() {
        const allExpanded = this.data.groups.every(g => g.expanded);
        const groups = this.data.groups.map(g => Object.assign({}, g, { expanded: !allExpanded }));
        this.setData({ groups });
    },

    // 点击列表缩略图直接打开全屏大图，支持左右切换该雪场的多张雪道图；不进入详情页。
    onPreviewImage(event) {
        const id = Number(event.currentTarget.dataset.id);
        const groups = this.data.groups || [];
        for (let g = 0; g < groups.length; g += 1) {
            const resorts = groups[g].resorts || [];
            for (let i = 0; i < resorts.length; i += 1) {
                if (resorts[i].id === id) {
                    ui.previewImages(resorts[i].previewUrls, 0);
                    return;
                }
            }
        }
    },

    onOpen(event) {
        wx.navigateTo({ url: `/pages/ski-map-detail/ski-map-detail?id=${event.currentTarget.dataset.id}` });
    },

    async onRefresh() {
        await this.load();
        ui.success('雪场图已刷新');
    },
});
