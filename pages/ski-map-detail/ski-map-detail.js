const api = require('../../utils/api');
const ui = require('../../utils/ui');

// 雪场图详情：展示雪场资料与全部雪道图。
// 大图预览：先用 wx.downloadFile 下载原图并显示真实进度条（大图可能十几 MB），
// 下载完成再以本地临时文件打开 wx.previewImage（秒开，仍支持双指缩放与保存）。
// downloadFile 失败（如域名未配）时自动降级为直接预览网络原图，保证功能不失效。
Page({
    data: {
        loading: true,
        error: '',
        id: null,
        resort: null,
        photos: [],
        imageUrls: [],
        downloading: false,     // 是否正在下载大图（显示进度条）
        downloadPercent: 0,     // 下载进度 0-100
        downloadSizeText: '',   // 已下载/总大小的可读文本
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
        const signed = await api.signedUrlsWithThumb(paths);
        // 页面内缩略展示用小图（缩略图不存在则回退原图），点开预览仍用原图大图。
        const photos = paths.map((p, i) => {
            const s = signed[i] || { url: '', thumb: '' };
            if (typeof s === 'string') return { path: p, url: s };
            return { path: p, url: s.thumb || s.url || '', originalUrl: s.url || '' };
        });
        this.setData({
            loading: false,
            resort: Object.assign({}, row, { regionText: row.region || '未知地区', isIndoor: Number(row.indoor) === 1 }),
            photos,
            imageUrls: photos.map(p => p.originalUrl || p.url).filter(Boolean),
        });
    },

    onPreview(event) {
        const index = Number(event.currentTarget.dataset.index) || 0;
        const urls = this.data.imageUrls;
        if (!urls.length) return;
        const target = urls[index] || urls[0];

        // 已是本地临时文件（下载过）直接预览，无需重复下载。
        if (/^wxfile:\/\//.test(target) || target.indexOf('http://tmp/') === 0) {
            wx.previewImage({ current: target, urls });
            return;
        }

        // 下载原图，展示真实进度；失败则降级为直接预览网络图。
        this.setData({ downloading: true, downloadPercent: 0, downloadSizeText: '连接服务器…' });
        const task = this._downloadTask = wx.downloadFile({
            url: target,
            success: (res) => {
                this.setData({ downloading: false });
                if (res.statusCode === 200 && res.tempFilePath) {
                    // 把当前这张替换为本地文件路径，其余仍用网络地址（点哪张下载哪张）。
                    const localUrls = urls.slice();
                    localUrls[index] = res.tempFilePath;
                    wx.previewImage({ current: res.tempFilePath, urls: localUrls });
                } else {
                    wx.previewImage({ current: target, urls });
                }
            },
            fail: () => {
                // 域名未配或网络失败：退回原来的直接预览方式，保证可用。
                this.setData({ downloading: false });
                wx.previewImage({ current: target, urls });
            },
        });
        if (task && task.onProgressUpdate) {
            task.onProgressUpdate((p) => {
                const percent = typeof p.progress === 'number' ? p.progress : 0;
                const written = (p.totalBytesWritten || 0) / 1048576;
                const total = (p.totalBytesExpectedToWrite || 0) / 1048576;
                const sizeText = total > 0
                    ? `${written.toFixed(1)} / ${total.toFixed(1)} MB`
                    : `${written.toFixed(1)} MB`;
                this.setData({ downloadPercent: percent, downloadSizeText: sizeText });
            });
        }
    },

    // 用户主动取消下载。
    onCancelDownload() {
        if (this._downloadTask && this._downloadTask.abort) this._downloadTask.abort();
        this.setData({ downloading: false, downloadPercent: 0, downloadSizeText: '' });
    },

    async onRefresh() {
        await this.load();
    },
});
