const express = require('express');
const multer = require('multer');
const fs = require('fs');
const path = require('path');
const config = require('../config');
const { requireLogin } = require('../auth');
const seccheck = require('../seccheck');

// sharp 可选依赖：用于生成缩略图，避免后台详情/预览直接加载超大原图导致卡顿。
// 未安装或生成失败时静默降级为原图，绝不影响上传主流程。
let sharp = null;
try { sharp = require('sharp'); } catch (e) { sharp = null; }
// 列表/网格缩略图宽度上限：仅用于列表加速，不限制上传画质（上传压缩上限由小程序端 MAX_EDGE 控制）。
const THUMB_MAX_WIDTH = 480;
const THUMB_QUALITY = 72;
// 高清预览图：宽 1920、jpeg q82，体积约几百 KB（原图可达十几 MB），
// 用于点开大图时秒开；原图仅按需下载保存。
const HD_MAX_WIDTH = 1920;
const HD_QUALITY = 82;

// 通用图片档位生成：prefix 为 thumb_ / hd_，已存在或非图片则跳过。
async function ensureVariant(filename, prefix, maxWidth, quality) {
  if (!sharp || !filename || !/\.(jpe?g|png|webp|gif)$/i.test(filename)) return false;
  const src = path.join(config.uploadDir, path.basename(filename));
  const dst = path.join(config.uploadDir, prefix + path.basename(filename));
  if (!fs.existsSync(src) || fs.existsSync(dst)) return fs.existsSync(dst);
  try {
    await sharp(src).rotate().resize({ width: maxWidth, withoutEnlargement: true })
      .jpeg({ quality }).toFile(dst);
    return true;
  } catch (e) {
    return false;
  }
}

// 缩略图（列表/网格用，宽度上限见 THUMB_MAX_WIDTH）。
function ensureThumb(filename) {
  return ensureVariant(filename, 'thumb_', THUMB_MAX_WIDTH, THUMB_QUALITY);
}

// 高清预览图（点开大图用，1920px、q82，秒开）。
function ensureHd(filename) {
  return ensureVariant(filename, 'hd_', HD_MAX_WIDTH, HD_QUALITY);
}

const router = express.Router();
const ok = data => ({ data, error: null });
const fail = message => ({ data: null, error: { message } });

if (!fs.existsSync(config.uploadDir)) fs.mkdirSync(config.uploadDir, { recursive: true });

const storage = multer.diskStorage({
    destination: (req, file, cb) => cb(null, config.uploadDir),
    filename: (req, file, cb) => {
        const ext = path.extname(file.originalname).toLowerCase().replace(/[^.a-z0-9]/g, '') || '.jpg';
        cb(null, `${Date.now()}_${Math.floor(Math.random() * 100000)}${ext}`);
    },
});
const fileFilter = (req, file, cb) => {
    const allowed = ['image/jpeg', 'image/png', 'image/webp', 'image/gif'];
    cb(null, allowed.includes(file.mimetype));
};
// 通用上传：保持 5MB 上限（头像、二手雪具等模块）。
const upload = multer({
    storage,
    limits: { fileSize: config.maxUploadBytes },
    fileFilter,
});
// 雪场图专用上传：雪道图分辨率高、体积大，取消文件大小上限。
// 仅当请求带 scene=ski_resort 时启用，其他模块不受影响；仍走 requireLogin 鉴权。
const uploadSkiResort = multer({ storage, fileFilter });

// 按场景选择上传中间件：multer 需要在解析 multipart 前就确定 limits，故在此分流。
function pickUpload(req, res, next) {
    const mw = req.query.scene === 'ski_resort' ? uploadSkiResort : upload;
    return mw.single('file')(req, res, next);
}

function publicUrl(filename) {
    const base = config.publicBaseUrl.replace(/\/$/, '');
    return `${base}/uploads/${filename}`;
}

// 图片上传：返回可持久保存的路径（文件名）。
// 雪场图（?scene=ski_resort）不限大小；其他模块沿用 5MB 上限。
// 上传成功后异步生成缩略图（失败不影响上传结果）。
router.post('/upload', requireLogin, pickUpload, async (req, res) => {
    if (!req.file) return res.json(fail('图片上传失败或类型不支持'));
    // 内容安全：对上传图片做违法违规检测。明确 risky 才拒绝并删除已落盘文件；
    // 接口异常/未配置一律放行（seccheck.fail-open），不破坏上传主流程。
    const target = path.join(config.uploadDir, req.file.filename);
    try {
        const buffer = fs.readFileSync(target);
        const result = await seccheck.checkImage(buffer, req.file.mimetype);
        if (result.checked && !result.pass) {
            try { fs.unlinkSync(target); } catch (e) { /* ignore */ }
            return res.json(fail('图片包含不符合规范的内容，请更换后重试'));
        }
    } catch (e) {
        console.warn('[storage] seccheck skip: ' + e.message);
    }
    await ensureThumb(req.file.filename);
    await ensureHd(req.file.filename);
    return res.json(ok(req.file.filename));
});

// 档位文件名：prefix + 原文件名（已是档位文件则原样返回）。
function variantNameOf(filename, prefix) {
  const base = path.basename(filename);
  if (!base || base.indexOf('thumb_') === 0 || base.indexOf('hd_') === 0) return base;
  return prefix + base;
}

// 批量签名地址：兼容云端 signedUrls(paths) 的调用方式。
// withThumb=true 时返回 [{url, thumb, hd}]：
//   url=原图，thumb=缩略图（列表/网格，宽度见 THUMB_MAX_WIDTH），hd=1920px 高清预览图（点开秒开）；
//   档位文件不存在时为空串，让前端回退原图。默认仍返回字符串数组，保持旧调用兼容。
router.post('/signed-urls', (req, res) => {
    const body = req.body || {};
    const paths = body.paths || [];
    const withThumb = !!body.withThumb;
    const urls = paths.map(p => {
        if (!p) return withThumb ? { url: '', thumb: '', hd: '' } : '';
        if (p.startsWith('preset:') || /^https?:\/\//i.test(p)) return withThumb ? { url: p, thumb: '', hd: '' } : p;
        const name = path.basename(p);
        const url = publicUrl(name);
        if (!withThumb) return url;
        const tName = variantNameOf(name, 'thumb_');
        const hName = variantNameOf(name, 'hd_');
        const thumb = fs.existsSync(path.join(config.uploadDir, tName)) ? publicUrl(tName) : '';
        const hd = fs.existsSync(path.join(config.uploadDir, hName)) ? publicUrl(hName) : '';
        return { url, thumb, hd };
    });
    return res.json(ok(urls));
});

// 删除图片时一并清理上传时自动生成的档位文件（thumb_ / hd_），避免残留。
// 传入的已是档位文件名时只删自身，不连带删除原图。
function removeImageFiles(filename) {
    const base = path.basename(filename || '');
    if (!base) return;
    const names = [base];
    if (base.indexOf('thumb_') !== 0 && base.indexOf('hd_') !== 0) {
        names.push('thumb_' + base, 'hd_' + base);
    }
    names.forEach(name => {
        const target = path.join(config.uploadDir, name);
        if (!fs.existsSync(target)) return;
        try { fs.unlinkSync(target); } catch (e) { console.warn('[storage] remove failed: ' + name + ' ' + e.message); }
    });
}

// 删除图片对象。
router.delete('/remove', requireLogin, (req, res) => {
    const p = (req.body || {}).path || '';
    if (!p || p.startsWith('preset:') || /^https?:\/\//i.test(p)) return res.json(ok(true));
    removeImageFiles(p);
    return res.json(ok(true));
});

module.exports = router;
// 导出给存量补生成脚本复用（必须在 module.exports = router 之后挂载）。
module.exports.ensureThumb = ensureThumb;
module.exports.THUMB_MAX_WIDTH = THUMB_MAX_WIDTH;
module.exports.ensureHd = ensureHd;
module.exports.HD_MAX_WIDTH = HD_MAX_WIDTH;
