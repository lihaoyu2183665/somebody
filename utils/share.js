// 全站页面转发能力：app.js 启动时劫持全局 Page，为所有页面注入默认 onShareAppMessage。
// 只提供转发入口与分享卡片内容，不触碰 utils/guard.js 与各页面的访客门禁、会员审核及权限判断。
// 访客点开分享链接后仍按原页面逻辑显示门禁层，权限口径完全不变。

const DEFAULT_TITLE = '雪域俱乐部 · 滑雪搭子、参团活动与二手雪具';
const DEFAULT_PATH = '/pages/index/index';

function shareTitle(page) {
    const data = page.data || {};
    const title = (data.trip && data.trip.title)
        || (data.post && data.post.title)
        || (data.gear && data.gear.title)
        || (data.coach && (data.coach.name || data.coach.title))
        || (data.resort && (data.resort.name || data.resort.title))
        || (data.map && data.map.title)
        || (data.detail && data.detail.title)
        || '';
    return title ? String(title).slice(0, 36) + ' · 雪域俱乐部' : DEFAULT_TITLE;
}

// 分享路径带当前页面路由与白名单参数，详情页转发后可直接落到同一条内容；
// 不带 id/token 等额外信息，也不改变被分享页的门禁判断。
function sharePath(page) {
    const route = page.route || '';
    if (!route) return DEFAULT_PATH;
    const query = page.options || {};
    const parts = [];
    if (query.id !== undefined && query.id !== null && query.id !== '') {
        parts.push('id=' + encodeURIComponent(query.id));
    }
    if (query.tab !== undefined && query.tab !== null && query.tab !== '') {
        parts.push('tab=' + encodeURIComponent(query.tab));
    }
    return '/' + route + (parts.length ? '?' + parts.join('&') : '');
}

function buildShare(page) {
    return {
        title: shareTitle(page),
        path: sharePath(page),
    };
}

function installShare() {
    if (typeof Page !== 'function') return;
    const nativePage = Page;
    const wrappedPage = function (options) {
        const config = options || {};
        if (!config.onShareAppMessage) {
            config.onShareAppMessage = function () {
                return buildShare(this);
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

module.exports = { installShare, buildShare, shareTitle, sharePath, DEFAULT_TITLE, DEFAULT_PATH };
