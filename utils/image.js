// 图片压缩工具：把选中的照片等比缩放到「最长边不超过 1080px（1080p）」后再上传。
// 设计要点：
//   1. 只缩小不放大，保持宽高比，避免图片变形；
//   2. 优先用原生 wx.compressImage（自动处理手机拍照的 EXIF 方向），
//      基础库不支持 compressedWidth 时用离屏 Canvas 兜底；
//   3. 任何一步失败都返回原图，绝不阻塞用户发布。
// 对外同时导出 fit480 / compressTo480 旧名别名，兼容历史调用；边长上限统一由 MAX_EDGE 决定。

const MAX_EDGE = 1080;
const JPEG_QUALITY = 80; // wx.compressImage 的 quality 取 0-100

// 纯函数：按最长边 MAX_EDGE 计算目标尺寸。图片本身已 ≤MAX_EDGE 时 scaled=false，不做处理。
function fitToMaxEdge(width, height) {
    const w = Number(width) || 0;
    const h = Number(height) || 0;
    const max = Math.max(w, h);
    if (!max || max <= MAX_EDGE) return { width: w, height: h, scaled: false };
    const ratio = MAX_EDGE / max;
    return {
        width: Math.max(1, Math.round(w * ratio)),
        height: Math.max(1, Math.round(h * ratio)),
        scaled: true,
    };
}

function getImageInfo(src) {
    return new Promise(resolve => {
        if (!wx.getImageInfo) return resolve(null);
        wx.getImageInfo({ src, success: resolve, fail: () => resolve(null) });
    });
}

function supportsCompressedSize() {
    return !!(wx.compressImage && wx.canIUse && wx.canIUse('compressImage.compressedWidth'));
}

// 原生压缩。withSize=false 时只压质量不指定尺寸（作为最后兜底，仍可减小体积）。
function compressByApi(src, target, withSize) {
    return new Promise(resolve => {
        if (!wx.compressImage) return resolve('');
        const opts = {
            src,
            quality: JPEG_QUALITY,
            success: res => resolve((res && res.tempFilePath) || ''),
            fail: () => resolve(''),
        };
        if (withSize && supportsCompressedSize()) {
            opts.compressedWidth = target.width;
            opts.compressedHeight = target.height;
        }
        wx.compressImage(opts);
    });
}

// 离屏 Canvas 缩放兜底：不依赖页面里的 canvas 节点。
function compressByCanvas(src, target) {
    return new Promise(resolve => {
        if (!wx.createOffscreenCanvas || !wx.canvasToTempFilePath) return resolve('');
        try {
            const canvas = wx.createOffscreenCanvas({
                type: '2d',
                width: target.width,
                height: target.height,
            });
            const ctx = canvas.getContext('2d');
            const img = canvas.createImage();
            let done = false;
            const finish = value => { if (!done) { done = true; resolve(value || ''); } };
            img.onload = () => {
                try {
                    ctx.clearRect(0, 0, target.width, target.height);
                    ctx.drawImage(img, 0, 0, target.width, target.height);
                    wx.canvasToTempFilePath({
                        canvas,
                        x: 0,
                        y: 0,
                        width: target.width,
                        height: target.height,
                        destWidth: target.width,
                        destHeight: target.height,
                        fileType: 'jpg',
                        quality: JPEG_QUALITY / 100,
                        success: res => finish(res && res.tempFilePath),
                        fail: () => finish(''),
                    });
                } catch (e) {
                    finish('');
                }
            };
            img.onerror = () => finish('');
            img.src = src;
        } catch (e) {
            resolve('');
        }
    });
}

// 把单张图片压缩到最长边 MAX_EDGE，返回可直接上传的临时路径；读不到信息或压缩失败时返回原图。
async function compressToMaxEdge(src) {
    if (!src) return src;
    const info = await getImageInfo(src);
    if (!info || !info.width || !info.height) return src;
    const target = fitToMaxEdge(info.width, info.height);
    if (!target.scaled) return src;
    let out = '';
    if (supportsCompressedSize()) out = await compressByApi(src, target, true);
    if (!out) out = await compressByCanvas(src, target);
    if (!out && wx.compressImage) out = await compressByApi(src, target, false);
    return out || src;
}

// 批量压缩，保持顺序与输入一致，供 onChooseImage 使用。
async function compressAll(paths) {
    const list = Array.isArray(paths) ? paths : [];
    const result = [];
    for (let i = 0; i < list.length; i += 1) {
        result.push(await compressToMaxEdge(list[i]));
    }
    return result;
}

// 从相册或相机选图，返回临时文件路径数组；兼容新旧基础库。
function chooseImages(count) {
    return new Promise(resolve => {
        if (wx.chooseMedia) {
            wx.chooseMedia({
                count,
                mediaType: ['image'],
                sourceType: ['album', 'camera'],
                success: result => resolve((result.tempFiles || []).map(file => file.tempFilePath)),
                fail: () => resolve([]),
            });
        } else if (wx.chooseImage) {
            wx.chooseImage({
                count,
                success: result => resolve(result.tempFilePaths || []),
                fail: () => resolve([]),
            });
        } else {
            resolve([]);
        }
    });
}

module.exports = {
    MAX_EDGE,
    JPEG_QUALITY,
    fitToMaxEdge,
    compressToMaxEdge,
    fit480: fitToMaxEdge,
    compressTo480: compressToMaxEdge,
    compressAll,
    chooseImages,
};
