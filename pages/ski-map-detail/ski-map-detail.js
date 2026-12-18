const api = require('../../utils/api');
const ui = require('../../utils/ui');

// 雪场图详情：展示雪场资料与全部雪道图。
// 大图预览走三档：列表/网格用 480px 缩略图，点开用 1920px 高清预览图（hd，几百 KB），
// 真正的高清原图（可达十几 MB）仅在用户主动「保存原图」时下载。
// 先用 wx.downloadFile 下载 hd 图并显示进度，完成后以本地临时文件打开 wx.previewImage
// （双指缩放、长按保存均可用）；失败时降级为直接预览网络图，保证功能不失效。
Page({
    data: {
        loading: true,
        error: '',
        id: null,
        resort: null,
        photos: [],
        imageUrls: [],          // 预览用：高清预览图（hd）地址，回退原图
        downloading: false,     // 是否正在下载大图（显示进度条）
        downloadPercent: 0,     // 下载进度 0-100
        downloadSizeText: '',   // 已下载/总大小的可读文本
        savingOriginal: false,  // 是否正在保存高清原图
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
        // 三档：网格用 480px 缩略图，点开用 1920px 高清预览图（hd），原图仅按需保存。
        // 各档缺失时逐级回退原图，保证老数据/老后端仍能显示。
        const photos = paths.map((p, i) => {
            const s = signed[i] || { url: '', thumb: '', hd: '' };
            if (typeof s === 'string') return { path: p, url: s, hdUrl: s, originalUrl: s };
            const original = s.url || '';
            return {
                path: p,
                url: s.thumb || s.hd || original,       // 网格缩略图
                hdUrl: s.hd || original,                // 点开预览的高清预览图
                originalUrl: original,                  // 原图，仅保存时用
                hasHd: !!s.hd,
            };
        });
        this.setData({
            loading: false,
            resort: Object.assign({}, row, { regionText: row.region || '未知地区', isIndoor: Number(row.indoor) === 1 }),
            photos,
            imageUrls: photos.map(p => p.hdUrl || p.originalUrl || p.url).filter(Boolean),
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

        // 下载高清预览图（hd，通常几百 KB），展示真实进度；失败则降级为直接预览网络图。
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

    // 保存高清原图：仅用户主动触发时才下载十几 MB 原图，避免影响看图速度。
    // 从详情页缩略图上的「存原图」按钮进入，用 dataset.index 定位原图地址。
    onSaveOriginal(event) {
        const index = Number(event && event.currentTarget && event.currentTarget.dataset.index) || 0;
        const photo = this.data.photos[index] || {};
        const original = photo.originalUrl || (this.data.imageUrls[index]);
        if (!original) { ui.toast('原图地址不可用'); return; }
        this.setData({ savingOriginal: true });
        wx.showLoading({ title: '下载原图中…' });
        wx.downloadFile({
            url: original,
            success: (res) => {
                wx.hideLoading();
                this.setData({ savingOriginal: false });
                if (res.statusCode !== 200 || !res.tempFilePath) { ui.toast('原图下载失败'); return; }
                wx.saveImageToPhotosAlbum({
                    filePath: res.tempFilePath,
                    success: () => ui.success('高清原图已保存到相册'),
                    fail: (err) => {
                        if ((err.errMsg || '').indexOf('auth deny') >= 0) {
                            ui.toast('请在设置中允许保存到相册');
                        } else {
                            ui.toast('保存失败，请重试');
                        }
                    },
                });
            },
            fail: () => {
                wx.hideLoading();
                this.setData({ savingOriginal: false });
                ui.toast('原图下载失败，请检查网络');
            },
        });
    },

    async onRefresh() {
        await this.load();
    },
});
