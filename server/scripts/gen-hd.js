// 为 uploads 目录里的存量图片补生成高清预览图 hd_<原文件名>（幂等，已存在则跳过）。
// 用途：高清预览图功能上线后，给历史上传的大图补一份 1920px 预览图，
// 点开大图时秒开，原图仅按需保存。
// 用法：node scripts/gen-hd.js
const fs = require('fs');
const path = require('path');
const config = require('../src/config');
const { ensureHd } = require('../src/routes/storage');

(async () => {
  const dir = config.uploadDir;
  if (!fs.existsSync(dir)) {
    console.log('上传目录不存在:', dir);
    process.exit(0);
  }
  const files = fs.readdirSync(dir).filter(f => !f.startsWith('thumb_') && !f.startsWith('hd_')
    && /\.(jpe?g|png|webp|gif)$/i.test(f));
  let ok = 0, skip = 0, fail = 0;
  for (const f of files) {
    const dst = path.join(dir, 'hd_' + f);
    if (fs.existsSync(dst)) { skip++; continue; }
    const done = await ensureHd(f);
    if (done) { ok++; console.log('  生成高清预览图:', f); }
    else { fail++; console.log('  跳过/失败:', f); }
  }
  console.log(`完成：共 ${files.length} 张，新生成 ${ok}，已存在 ${skip}，失败/非图片 ${fail}`);
})();
