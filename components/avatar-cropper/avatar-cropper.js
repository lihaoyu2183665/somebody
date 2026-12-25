// 头像裁剪弹层：选好照片后，双指缩放 / 拖动到固定方框内，确认后导出正方形头像。
// 只负责「框选 + 导出临时文件」，不写云端；父页面拿到 tempFilePath 后再压缩、上传、写档案。
// 计算逻辑在 utils/crop.js（纯函数），本组件只处理手势与画布导出。

const crop = require('../../utils/crop');
const image = require('../../utils/image');

// 画布导出：用离屏 2d canvas 把取景框区域画成正方形头像，边长与全站上传压缩上限一致（1080px）。
function exportSquare(src, rect) {
    return new Promise(resolve => {
        try {
            if (!wx.createOffscreenCanvas || !wx.canvasToTempFilePath) return resolve('');
            const size = image.MAX_EDGE;
            const canvas = wx.createOffscreenCanvas({ type: '2d', width: size, height: size });
            const ctx = canvas.getContext('2d');
            const img = canvas.createImage();
            let done = false;
            const finish = value => { if (!done) { done = true; resolve(value || ''); } };
            img.onload = () => {
                try {
                    ctx.clearRect(0, 0, size, size);
                    ctx.drawImage(img, rect.sx, rect.sy, rect.side, rect.side, 0, 0, size, size);
                    wx.canvasToTempFilePath({
                        canvas,
                        x: 0, y: 0, width: size, height: size,
                        destWidth: size, destHeight: size,
                        fileType: 'jpg',
                        quality: 0.9,
                        success: res => finish((res && res.tempFilePath) || ''),
                        fail: () => finish(''),
                    });
                } catch (e) { finish(''); }
            };
            img.onerror = () => finish('');
            img.src = src;
        } catch (e) {
            resolve('');
        }
    });
}

Component({
    properties: {
        show: { type: Boolean, value: false },
        src: { type: String, value: '' },
        title: { type: String, value: '裁剪头像' },
    },

    data: {
        area: 0,       // 方框边长 px
        dispW: 0,      // 图片显示宽 px（未缩放）
        dispH: 0,
        initX: 0,
        initY: 0,
        scaleMin: 1,
        scaleMax: 4,
        working: false,
    },

    observers: {
        'show, src': function (show, src) {
            if (show && src) this.prepare(src);
        },
    },

    methods: {
        async prepare(src) {
            this._t = { x: 0, y: 0, scale: 1 };
            this._natural = null;
            let area = 600;
            try {
                const sys = wx.getSystemInfoSync();
                area = Math.max(240, Math.min((sys.windowWidth || 375) - 48, 640));
            } catch (e) {}
            let info = null;
            try {
                info = await new Promise(resolve => {
                    if (!wx.getImageInfo) return resolve(null);
                    wx.getImageInfo({ src, success: resolve, fail: () => resolve(null) });
                });
            } catch (e) { info = null; }
            if (!info || !info.width || !info.height) {
                // 读不到尺寸：回退原图，不阻塞上传。
                this.triggerEvent('crop', { path: src, fallback: true });
                return;
            }
            const W = info.width;
            const H = info.height;
            const base = Math.max(area / W, area / H);
            const dispW = W * base;
            const dispH = H * base;
            this._natural = { W, H, dispW, dispH, area };
            this._t = { x: (area - dispW) / 2, y: (area - dispH) / 2, scale: 1 };
            this.setData({
                area, dispW, dispH,
                initX: this._t.x, initY: this._t.y,
                scaleMin: 1, scaleMax: 4, working: false,
            });
        },

        onMove(event) {
            const d = event.detail || {};
            if (typeof d.x === 'number') this._t.x = d.x;
            if (typeof d.y === 'number') this._t.y = d.y;
            if (typeof d.scale === 'number') this._t.scale = d.scale;
        },

        onScale(event) {
            const d = event.detail || {};
            if (typeof d.scale === 'number') this._t.scale = d.scale;
            if (typeof d.x === 'number') this._t.x = d.x;
            if (typeof d.y === 'number') this._t.y = d.y;
        },

        onNoop() {},

        onClose() {
            if (this.data.working) return;
            this.triggerEvent('cancel');
        },

        async onConfirm() {
            if (this.data.working) return;
            const src = this.data.src;
            if (!src) return;
            if (!this._natural) {
                this.triggerEvent('crop', { path: src, fallback: true });
                return;
            }
            this.setData({ working: true });
            const rect = crop.cropRect(this._natural, this._t);
            const path = rect ? await exportSquare(src, rect) : '';
            this.setData({ working: false });
            this.triggerEvent('crop', { path: path || src, fallback: !path });
        },
    },
});
