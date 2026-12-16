// 头像框选裁剪的纯计算：把「固定方框 + 图片当前变换」换算成原图上的正方形取景框。
// 供裁剪组件与单元测试共用，不依赖 wx，便于在 node 里验证。
//
// natural: { W, H, dispW, dispH, area }
//   W/H      原图像素尺寸
//   dispW/H  图片在方框里的显示尺寸（未缩放），已按 cover 铺满方框
//   area     方框边长（px，正方形）
// transform: { x, y, scale }
//   x/y     movable-view 当前平移（方框坐标系，px）
//   scale   当前缩放倍数（>=1）
// 返回: { sx, sy, side } —— 原图上要裁的正方形区域。
function clamp(value, min, max) {
    const lo = Number(min) || 0;
    const hi = (max < lo) ? lo : (Number(max) || lo);
    return Math.max(lo, Math.min(Number(value) || 0, hi));
}

function cropRect(natural, transform) {
    const n = natural || {};
    const t = transform || {};
    const W = Number(n.W) || 0;
    const H = Number(n.H) || 0;
    const dispW = Number(n.dispW) || 0;
    const dispH = Number(n.dispH) || 0;
    const area = Number(n.area) || 0;
    if (!W || !H || !dispW || !dispH || !area) return null;

    const scale = Number(t.scale) > 0 ? Number(t.scale) : 1;
    const px = Number(t.x) || 0;
    const py = Number(t.y) || 0;
    const shownW = dispW * scale;
    const shownH = dispH * scale;
    // movable-view 以自身中心缩放：显示区左上角 = 平移后左上角 + 缩放收缩量。
    const left = px + dispW / 2 - shownW / 2;
    const top = py + dispH / 2 - shownH / 2;

    let sx = (0 - left) / shownW * W;
    let sy = (0 - top) / shownH * H;
    let sw = area / shownW * W;
    let sh = area / shownH * H;

    sx = clamp(sx, 0, W - 1);
    sy = clamp(sy, 0, H - 1);
    sw = Math.min(sw, W - sx);
    sh = Math.min(sh, H - sy);
    // 方框是正方形，理论上 sw==sh；取较小值保证不越界、不变形。
    const side = Math.max(1, Math.min(sw, sh));
    sx = clamp(sx, 0, W - side);
    sy = clamp(sy, 0, H - side);
    return { sx, sy, side };
}

// 计算把图片「盖满」正方形方框所需的显示尺寸与初始居中位置。
function coverFrame(W, H, area) {
    const w = Number(W) || 0;
    const h = Number(H) || 0;
    const a = Number(area) || 0;
    if (!w || !h || !a) return null;
    const base = Math.max(a / w, a / h);
    const dispW = w * base;
    const dispH = h * base;
    return { dispW, dispH, x: (a - dispW) / 2, y: (a - dispH) / 2, base };
}

module.exports = { clamp, cropRect, coverFrame };
