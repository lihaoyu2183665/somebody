// 内容安全（微信公众平台内容安全 API）——UGC 合规接入。
// 覆盖：文本 security.msgSecCheck(v2)、图片 security.imgSecCheck、异步媒体 security.mediaCheckAsync。
// 设计原则：
//   1) access_token 进程内缓存，避免每次 UGC 写入都换取，2 小时有效期内复用。
//   2) 只有接口明确判定 risky 才拦截；pass/review 放行；接口异常或配置缺失一律 fail-open，
//      绝不因内容安全服务抖动而破坏正常报名/发布（同时打日志便于追溯）。
//   3) 密钥只来自环境变量 WX_APPID / WX_SECRET，不入库、不写死、不回传前端。
const TOKEN_URL = 'https://api.weixin.qq.com/cgi-bin/token';
const MSG_CHECK_URL = 'https://api.weixin.qq.com/wxa/msg_sec_check';
const IMG_CHECK_URL = 'https://api.weixin.qq.com/wxa/img_sec_check';
const MEDIA_ASYNC_URL = 'https://api.weixin.qq.com/wxa/media_check_async';

let cached = { token: '', expireAt: 0 };

function credentials() {
    return { appid: process.env.WX_APPID || '', secret: process.env.WX_SECRET || '' };
}

// 本项目内部 openid 统一带 'wx:' 前缀（见 auth.js codeToOpenid），
// 但微信内容安全 API 需要微信原始 openid（o 开头），调用前必须剥掉前缀，否则报 40003 invalid openid。
function wxOpenid(openid) {
    return String(openid || '').replace(/^wx:/, '');
}

// 获取并缓存 access_token；失败返回空串（由调用方 fail-open）。
async function getAccessToken(forceRefresh) {
    const { appid, secret } = credentials();
    if (!appid || !secret) return '';
    const now = Date.now();
    if (!forceRefresh && cached.token && cached.expireAt > now + 60 * 1000) return cached.token;
    try {
        const url = `${TOKEN_URL}?grant_type=client_credential&appid=${encodeURIComponent(appid)}&secret=${encodeURIComponent(secret)}`;
        const resp = await fetch(url, { signal: AbortSignal.timeout(8000) });
        const data = await resp.json();
        if (!data || !data.access_token) {
            console.warn('[seccheck] token fail errcode=' + (data && data.errcode) + ' errmsg=' + (data && data.errmsg));
            return '';
        }
        cached = { token: data.access_token, expireAt: now + Math.max(1, Number(data.expires_in) || 7200) * 1000 };
        return cached.token;
    } catch (e) {
        console.warn('[seccheck] token exc ' + e.message);
        return '';
    }
}

// 文本安全检测（msgSecCheck v2）。
// 返回 { checked, pass, suggest, label, errcode, errmsg }；checked=false 表示未真正检测（fail-open）。
async function checkText(content, openid, scene) {
    const text = String(content || '').slice(0, 2500).trim();
    if (!text) return { checked: false, pass: true, reason: 'empty' };
    const token = await getAccessToken();
    if (!token) return { checked: false, pass: true, reason: 'no-token' };
    try {
        const body = {
            content: text,
            version: 2,
            scene: Number(scene) || 2,
            openid: wxOpenid(openid),
        };
        const resp = await fetch(`${MSG_CHECK_URL}?access_token=${encodeURIComponent(token)}`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(body),
            signal: AbortSignal.timeout(8000),
        });
        const data = await resp.json();
        const errcode = Number(data && data.errcode) || 0;
        // openid 无效/超时等调用错误：fail-open，不误伤业务。
        if (errcode !== 0) {
            console.warn('[seccheck] msgSecCheck errcode=' + errcode + ' errmsg=' + (data && data.errmsg));
            return { checked: false, pass: true, errcode, errmsg: (data && data.errmsg) || '' };
        }
        const suggest = (data.result && data.result.suggest) || 'pass';
        const label = (data.result && data.result.label) || 0;
        return { checked: true, pass: suggest !== 'risky', suggest, label, errcode: 0, trace_id: data.trace_id || '' };
    } catch (e) {
        console.warn('[seccheck] msgSecCheck exc ' + e.message);
        return { checked: false, pass: true, reason: 'exc' };
    }
}

// 图片安全检测（imgSecCheck，multipart/form-data 上传文件）。
// buffer: 图片二进制；contentType: 图片 MIME。返回结构同 checkText。
async function checkImage(buffer, contentType) {
    if (!buffer || !buffer.length) return { checked: false, pass: true, reason: 'empty' };
    const token = await getAccessToken();
    if (!token) return { checked: false, pass: true, reason: 'no-token' };
    try {
        const form = new FormData();
        const mime = contentType || 'image/jpeg';
        const ext = mime.includes('png') ? 'png' : mime.includes('gif') ? 'gif' : mime.includes('webp') ? 'webp' : 'jpg';
        form.append('media', new Blob([buffer], { type: mime }), 'seccheck.' + ext);
        const resp = await fetch(`${IMG_CHECK_URL}?access_token=${encodeURIComponent(token)}`, {
            method: 'POST', body: form, signal: AbortSignal.timeout(12000),
        });
        const data = await resp.json();
        const errcode = Number(data && data.errcode) || 0;
        if (errcode !== 0) {
            // 87014 = 含违法违规内容 → 拒绝；其余调用错误 fail-open。
            if (errcode === 87014) return { checked: true, pass: false, suggest: 'risky', errcode, errmsg: data.errmsg || 'risky content' };
            console.warn('[seccheck] imgSecCheck errcode=' + errcode + ' errmsg=' + data.errmsg);
            return { checked: false, pass: true, errcode, errmsg: data.errmsg || '' };
        }
        const suggest = (data.result && data.result.suggest) || 'pass';
        return { checked: true, pass: suggest !== 'risky', suggest, errcode: 0, trace_id: data.trace_id || '' };
    } catch (e) {
        console.warn('[seccheck] imgSecCheck exc ' + e.message);
        return { checked: false, pass: true, reason: 'exc' };
    }
}

// 异步媒体安全检测（mediaCheckAsync）——视频/大图场景；发起成功即返回 trace_id，
// 检测结果由微信消息推送回调送达。这里只负责发起 + 返回可供举证的调用结果。
async function checkMediaAsync(mediaUrl, openid, mediaType) {
    if (!mediaUrl) return { checked: false, pass: true, reason: 'empty' };
    const token = await getAccessToken();
    if (!token) return { checked: false, pass: true, reason: 'no-token' };
    try {
        const body = {
            media_url: mediaUrl,
            media_type: Number(mediaType) || 1,
            scene: 2,
            openid: wxOpenid(openid),
        };
        const resp = await fetch(`${MEDIA_ASYNC_URL}?access_token=${encodeURIComponent(token)}`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(body),
            signal: AbortSignal.timeout(8000),
        });
        const data = await resp.json();
        const errcode = Number(data && data.errcode) || 0;
        return { errcode, errmsg: (data && data.errmsg) || '', trace_id: data && data.trace_id ? data.trace_id : '' };
    } catch (e) {
        console.warn('[seccheck] mediaCheckAsync exc ' + e.message);
        return { errcode: -1, errmsg: e.message, trace_id: '' };
    }
}

// 自检：真实调用三大内容安全接口并返回可供举证的 errcode/结果（不返回 token/secret）。
//   - msgSecCheck v2：需要「近两小时访问过小程序」的真实 openid，故文本检测仅在带登录态 openid 时执行；
//   - imgSecCheck：不依赖 openid，用 1x1 透明 png 验证通道，作为稳定举证依据；
//   - mediaCheckAsync：用公网可访问的图片 URL 发起异步检测，errcode=0 即证明接口已接入可用。
// 一屏即可同时看到三个接口的真实返回，供微信审核举证截图/录屏使用。
async function selfTest(openid) {
    const tokenOk = !!(await getAccessToken(true));
    const oid = String(openid || '');
    let text;
    if (oid) {
        text = await checkText('滑雪俱乐部内容安全自检：这是一段正常文本', oid, 2);
    } else {
        text = { checked: false, pass: true, reason: 'need-login-openid' };
    }
    // 用一张 1x1 透明 png 走图片检测，验证 imgSecCheck 通道（不依赖 openid）。
    const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFAAH/q842iQAAAABJRU5ErkJggg==', 'base64');
    const image = await checkImage(png, 'image/png');
    // 异步媒体检测：用一张公网可访问的图片 URL 发起，errcode=0 表示接口接入成功。
    const mediaUrl = process.env.SELFTEST_MEDIA_URL || 'https://www.xueliski.top/logo.png';
    const media = await checkMediaAsync(mediaUrl, oid, 1);
    return {
        tokenOk,
        text: { checked: text.checked, pass: text.pass, suggest: text.suggest || '', errcode: typeof text.errcode === 'number' ? text.errcode : null },
        image: { checked: image.checked, pass: image.pass, errcode: image.errcode },
        media: { errcode: media.errcode, errmsg: media.errmsg || '', trace_id: media.trace_id || '' },
        ready: tokenOk && image.checked,
    };
}

module.exports = { getAccessToken, checkText, checkImage, checkMediaAsync, selfTest };
