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
const THUMB_MAX_WIDTH = 480;
const THUMB_QUALITY = 72;

// 为已存在的图片生成缩略图 thumb_<原文件名>；已存在或非图片则跳过。
async function ensureThumb(filename) {
  if (!sharp || !filename || !/\.(jpe?g|png|webp|gif)$/i.test(filename)) return false;
  const src = path.join(config.uploadDir, path.basename(filename));
  const dst = path.join(config.uploadDir, 'thumb_' + path.basename(filename));
  if (!fs.existsSync(src) || fs.existsSync(dst)) return fs.existsSync(dst);
  try {
    await sharp(src).rotate().resize({ width: THUMB_MAX_WIDTH, withoutEnlargement: true })
      .jpeg({ quality: THUMB_QUALITY }).toFile(dst);
    return true;
  } catch (e) {
    return false;
  }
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
    return res.json(ok(req.file.filename));
});

// 缩略图文件名：thumb_<原文件名>（不存在时前端回退原图）。
function thumbNameOf(filename) {
  const base = path.basename(filename);
  if (!base || base.indexOf('thumb_') === 0) return base;
  return 'thumb_' + base;
}

// 批量签名地址：兼容云端 signedUrls(paths) 的调用方式。
// withThumb=true 时返回 [{url, thumb}]（缩略图存在才给 thumb，否则为空串让前端回退原图）；
// 默认仍返回字符串数组，保持旧调用兼容。
router.post('/signed-urls', (req, res) => {
    const body = req.body || {};
    const paths = body.paths || [];
    const withThumb = !!body.withThumb;
    const urls = paths.map(p => {
        if (!p) return withThumb ? { url: '', thumb: '' } : '';
        if (p.startsWith('preset:') || /^https?:\/\//i.test(p)) return withThumb ? { url: p, thumb: '' } : p;
        const name = path.basename(p);
        const url = publicUrl(name);
        if (!withThumb) return url;
        const tName = thumbNameOf(name);
        const thumb = fs.existsSync(path.join(config.uploadDir, tName)) ? publicUrl(tName) : '';
        return { url, thumb };
    });
    return res.json(ok(urls));
});

// 删除图片对象。
router.delete('/remove', requireLogin, (req, res) => {
    const p = (req.body || {}).path || '';
    if (!p || p.startsWith('preset:') || /^https?:\/\//i.test(p)) return res.json(ok(true));
    const target = path.join(config.uploadDir, path.basename(p));
    if (fs.existsSync(target)) fs.unlinkSync(target);
    return res.json(ok(true));
});

module.exports = router;
// 导出给存量补生成脚本复用（必须在 module.exports = router 之后挂载）。
module.exports.ensureThumb = ensureThumb;
module.exports.THUMB_MAX_WIDTH = THUMB_MAX_WIDTH;
