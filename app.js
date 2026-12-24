const { cloud } = require('./utils/cloud');
const api = require('./utils/api');

// 全站页面转发能力：劫持全局 Page，为未定义 onShareAppMessage / onShareTimeline 的页面注入默认分享回调。
// 内联在 app.js，避免新增独立模块在开发者工具未刷新文件索引时报 module is not defined。
// 只提供转发入口与分享卡片内容，不触碰 utils/guard.js 与各页面的访客门禁、会员审核及权限判断。
// 朋友圈为单页模式：无登录态、不可跳转与支付，getSession() 返回访客态，门禁只会显示不会放宽。
const SHARE_DEFAULT_TITLE = '雪域俱乐部 · 滑雪搭子、参团活动与二手雪具';
const SHARE_DEFAULT_PATH = '/pages/index/index';

function buildShare(page) {
    const data = page.data || {};
    const title = (data.trip && data.trip.title)
        || (data.post && data.post.title)
        || (data.gear && data.gear.title)
        || (data.coach && (data.coach.name || data.coach.title))
        || (data.resort && (data.resort.name || data.resort.title))
        || (data.map && data.map.title)
        || (data.detail && data.detail.title)
        || '';
    const route = page.route || '';
    let path = SHARE_DEFAULT_PATH;
    if (route) {
        const query = page.options || {};
        const parts = [];
        if (query.id !== undefined && query.id !== null && query.id !== '') {
            parts.push('id=' + encodeURIComponent(query.id));
        }
        if (query.tab !== undefined && query.tab !== null && query.tab !== '') {
            parts.push('tab=' + encodeURIComponent(query.tab));
        }
        path = '/' + route + (parts.length ? '?' + parts.join('&') : '');
    }
    return {
        title: title ? String(title).slice(0, 36) + ' · 雪域俱乐部' : SHARE_DEFAULT_TITLE,
        path: path,
    };
}

// 朋友圈分享：与好友转发同标题，query 只取路径参数部分（不含路径本身）。
function buildShareTimeline(page) {
    const share = buildShare(page);
    const qIndex = share.path.indexOf('?');
    return {
        title: share.title,
        query: qIndex >= 0 ? share.path.slice(qIndex + 1) : '',
    };
}

// 点击头像查看大图：云端上传的头像优先取 1920px 高清档，缺档回退原图；
// 内置卡通头像 / 外部地址直接预览。已在 app.js 内联，避免新增模块文件索引问题。
async function previewAvatar(url) {
    if (!url) return;
    let full = url;
    const match = String(url).match(/\/uploads\/([^?]+)/);
    if (match) {
        const name = match[1].replace(/^(thumb_|hd_)/, '');
        const signed = await api.signedUrlsWithThumb([name]);
        const item = (signed && signed[0]) || {};
        full = item.hd || item.url || url;
    }
    wx.previewImage({ current: full, urls: [full] });
}

if (typeof Page === 'function') {
    const nativePage = Page;
    const wrappedPage = function (options) {
        const config = options || {};
        if (!config.onPreviewAvatar) {
            config.onPreviewAvatar = function (event) {
                previewAvatar((event && event.currentTarget && event.currentTarget.dataset && event.currentTarget.dataset.url) || '');
            };
        }
        if (!config.onShareAppMessage) {
            config.onShareAppMessage = function () {
                return buildShare(this);
            };
        }
        if (!config.onShareTimeline) {
            config.onShareTimeline = function () {
                return buildShareTimeline(this);
            };
        }
        return nativePage(config);
    };
    try {
        Page = wrappedPage;
    } catch (e) {
        if (typeof globalThis !== 'undefined') globalThis.Page = wrappedPage;
    }
}

App({
    globalData: {
        session: null,
        member: null,
    },

    onLaunch() {
        this.sessionPromise = cloud.auth.getSession();
    },

    ensureSession() {
        if (!this.sessionPromise) {
            this.sessionPromise = cloud.auth.getSession();
        }
        return this.sessionPromise;
    },

    setSession(session) {
        this.globalData.session = session;
        this.sessionPromise = Promise.resolve({ data: session, error: null });
    },

    resetSession() {
        this.sessionPromise = null;
        this.globalData.session = null;
        this.globalData.member = null;
    },
});
