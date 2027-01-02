// 页面通用文案、常量与交互反馈
const TRANSPORTS = ['自驾拼车', '包车大巴', '高铁 / 动车', '飞机 + 接驳', '雪场班车', '自行前往'];
const GEAR_CATEGORIES = ['双板雪板', '单板雪板', '雪鞋', '固定器', '雪服', '头盔', '护具', '雪镜', '手套', '其他'];
// 活动分类：列表页顶部的图片按钮入口，也是编辑页的分类选项。
const ACTIVITY_CATEGORIES = [
    { value: 'club', label: '俱乐部参团', image: 'https://www.xueliski.top/assets/act-club.jpg' },
    { value: 'outdoor', label: '户外', image: 'https://www.xueliski.top/assets/act-outdoor.jpg' },
    { value: 'kids', label: '青少年儿童', image: 'https://www.xueliski.top/assets/act-kids.jpg' },
    { value: 'ticket', label: '雪票', image: 'https://www.xueliski.top/assets/act-ticket.jpg' },
];
const LEVELS = [
    { value: 'beginner', label: '初级 · 初上雪道' },
    { value: 'intermediate', label: '中级 · 顺畅换刃' },
    { value: 'advanced', label: '高级 · 全山自由' },
];
const KINDS = [
    { value: 'carpool', label: '拼车' },
    { value: 'partner', label: '同行招募' },
];
// 联系方式类型：手机号 / 微信号。存储格式为「手机号:xxx」「微信号:xxx」，前缀供详情页直接区分类型。
const CONTACT_TYPES = [
    { value: 'phone', label: '手机号' },
    { value: 'wechat', label: '微信号' },
];

function toast(title) {
    wx.showToast({ title, icon: 'none', duration: 1800 });
}

function success(title) {
    wx.showToast({ title, icon: 'success', duration: 1500 });
}

function confirm(content, title) {
    return new Promise(resolve => {
        wx.showModal({
            title: title || '请确认',
            content,
            confirmText: '确定',
            cancelText: '取消',
            confirmColor: '#3D78A8',
            success: result => resolve(!!result.confirm),
            fail: () => resolve(false),
        });
    });
}

function money(value) {
    const number = Number(value || 0);
    return Number.isFinite(number) ? number.toFixed(2) : '0.00';
}

function parseImages(text) {
    if (!text) return [];
    if (Array.isArray(text)) return text;
    try {
        const parsed = JSON.parse(text);
        return Array.isArray(parsed) ? parsed : [];
    } catch (error) {
        return [];
    }
}

function stringifyImages(paths) {
    return JSON.stringify(paths || []);
}

// 把 /api/storage/signed-urls 的按序返回映射为「图片路径 → {url,thumb,hd}」字典。
// 列表页异步并发处理各行时不能用自增游标取签名结果（完成顺序不定会导致图片与活动串位），
// 统一按路径查表，重复路径也能正确复用同一份签名。
function mapSignedUrls(paths, signed) {
    const map = {};
    (paths || []).forEach((path, index) => {
        if (!path) return;
        map[path] = (signed && signed[index]) || { url: '', thumb: '', hd: '' };
    });
    return map;
}

function levelLabel(value) {
    const found = LEVELS.find(item => item.value === value);
    return found ? found.label : '未填写水平';
}

function kindLabel(value) {
    const found = KINDS.find(item => item.value === value);
    return found ? found.label : '同行招募';
}

function statusLabel(value) {
    const map = {
        open: '报名中', full: '已满员', closed: '已结束',
        on_sale: '在售', reserved: '已预订', sold: '已售出',
        pending: '待确认', confirmed: '已确认', cancelled: '已取消',
        joined: '已加入', booked: '已预约', active: '可预约', inactive: '暂停预约',
    };
    return map[value] || value || '正常';
}

// 状态语义色：coral 珊瑚=进行中/可操作（暖色强调，核心状态），blue 淡蓝=中性进行，
// muted 灰=已结束/暂停，danger 红=失败/驳回。供列表卡片状态标签统一使用。
function statusTone(value) {
    const coral = ['open', 'on_sale', 'active', 'confirmed', 'joined', 'booked'];
    const blue = ['reserved', 'pending'];
    const danger = ['rejected', 'failed', 'cancelled'];
    const muted = ['full', 'closed', 'sold', 'inactive'];
    if (coral.indexOf(value) >= 0) return 'coral';
    if (blue.indexOf(value) >= 0) return 'blue';
    if (danger.indexOf(value) >= 0) return 'danger';
    if (muted.indexOf(value) >= 0) return 'muted';
    return 'blue';
}

// 当前本地时刻，格式 YYYY-MM-DD HH:mm，用于与截止时间做字典序比较（避免时区干扰）。
function nowDateTime() {
    const now = new Date();
    return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())} ${pad(now.getHours())}:${pad(now.getMinutes())}`;
}

// 报名是否已截止：截止时间点严格早于当前时刻才算截止，到达截止时间那一刻即截止。
// deadline 为 YYYY-MM-DD HH:mm；兼容旧纯日期数据，视为当天 23:59 截止（保持旧语义）。
function isSignupClosed(deadline) {
    if (!deadline) return false;
    const text = String(deadline);
    const full = text.length <= 10 ? `${text.slice(0, 10)} 23:59` : text.slice(0, 16);
    return full < nowDateTime();
}

// 滑雪搭子报名截止：出发日期已过 或 拼车人数已满，任一满足即截止（与活动模块印章/状态同口径）。
// depart_time 为「YYYY-MM-DD HH:mm」日期串，沿用日期字典序比较；seats<=0 视为不限人数。
function isCarpoolClosed(departTime, enrolled, seats) {
    if (isSignupClosed(departTime)) return true;
    const cap = Number(seats) || 0;
    const n = Number(enrolled) || 0;
    return cap > 0 && n >= cap;
}

// 活动卡片人数进度：与详情页 enrollment 同口径（enrolled 已报名、capacity 总名额）。
// capacity<=0 视为不限：不画进度条，文案显示「已报名 X 人 · 名额不限」。
// 有限名额：百分比封顶 100，文案「X / Y 人」；满员时 tone=coral 让进度条转为暖色强调。
function enrollmentProgress(enrolled, capacity) {
    const n = Math.max(0, Number(enrolled) || 0);
    const cap = Number(capacity) || 0;
    if (cap <= 0) {
        return { unlimited: true, percent: 0, full: false, tone: 'muted', text: `已报名 ${n} 人 · 名额不限` };
    }
    const percent = Math.min(100, Math.round(n / cap * 100));
    const full = n >= cap;
    return {
        unlimited: false,
        percent,
        full,
        tone: full ? 'coral' : 'blue',
        text: `${n} / ${cap} 人`,
    };
}

function reviewLabel(value) {
    const map = {
        pending: '待审核',
        approved: '已通过',
        rejected: '已驳回',
    };
    return map[value] || '待审核';
}

function memberStatusLabel(value) {
    const map = {
        guest: '未注册',
        draft: '资料待完善',
        pending: '待审核会员',
        active: '正式会员',
        rejected: '审核未通过',
        cancelled: '账号已被移除',
        admin: '俱乐部管理员',
        superAdmin: '高级管理员',
    };
    return map[value] || '资料待完善';
}

// 角色与审核状态是两个维度：角色决定权限层级，审核状态决定能否使用功能。
// 四级权限：member 注册会员 / coach 认证教练 / admin 俱乐部管理员（可多名）/ super_admin 高级管理员（唯一、最高权限）。
function roleLabel(value) {
    if (value === 'super_admin') return '高级管理员';
    if (value === 'admin') return '俱乐部管理员';
    if (value === 'coach') return '认证教练';
    return '注册会员';
}

// 用户信息列表：角色标签后附实名姓名，方便管理员不展开资料即可辨识具体会员。
// 历史已移除账号的实名资料会被清空，此时只显示角色，避免出现「未填写」之类的冗余后缀。
function memberRoleName(role, realName) {
    const label = roleLabel(role);
    const name = String(realName || '').trim();
    return name ? `${label} · ${name}` : label;
}

// 权限配色：高级管理员紫 / 管理员红 / 教练蓝 / 正式用户黑 / 普通会员（待审核、驳回、未注册）灰。
const ROLE_COLORS = {
    super: '#6B3FA0',
    admin: '#B23A32',
    coach: '#2F6FB0',
    formal: '#374D62',
    guest: '#8FA8BC',
};

function roleTone(role, status) {
    if (role === 'super_admin' && status === 'active') return 'super';
    if (role === 'admin' && status === 'active') return 'admin';
    if (role === 'coach' && status === 'active') return 'coach';
    if (status === 'active') return 'formal';
    return 'guest';
}

function roleColor(role, status) {
    return ROLE_COLORS[roleTone(role, status)];
}

// 系统可选头像只保留 9 张卡通插画：本地内置图片，仍以 preset: 开头，
// 因此不会被当成云端照片对象去取签名地址或误删云端文件。
// 资源由 tools/build_avatars.py 从 9 张雪友插画压缩生成（240x240 JPEG）。
// 界面只展示图片，不展示名称；label 仅作为资源元信息保留，方便日后替换原图。
const AVATAR_ILLUSTRATIONS = [
    { key: 'preset:art:1', label: '女1', image: 'https://www.xueliski.top/assets/avatar-art-1.jpg', glyph: '雪', className: '' },
    { key: 'preset:art:2', label: '女2', image: 'https://www.xueliski.top/assets/avatar-art-2.jpg', glyph: '雪', className: '' },
    { key: 'preset:art:3', label: '女3', image: 'https://www.xueliski.top/assets/avatar-art-3.jpg', glyph: '雪', className: '' },
    { key: 'preset:art:4', label: '女4', image: 'https://www.xueliski.top/assets/avatar-art-4.jpg', glyph: '雪', className: '' },
    { key: 'preset:art:5', label: '男1', image: 'https://www.xueliski.top/assets/avatar-art-5.jpg', glyph: '雪', className: '' },
    { key: 'preset:art:6', label: '男2', image: 'https://www.xueliski.top/assets/avatar-art-6.jpg', glyph: '雪', className: '' },
    { key: 'preset:art:7', label: '男3', image: 'https://www.xueliski.top/assets/avatar-art-7.jpg', glyph: '雪', className: '' },
    { key: 'preset:art:8', label: '男4', image: 'https://www.xueliski.top/assets/avatar-art-8.jpg', glyph: '雪', className: '' },
    { key: 'preset:art:9', label: '男5', image: 'https://www.xueliski.top/assets/avatar-art-9.jpg', glyph: '雪', className: '' },
];

// 历史 preset:1 ~ preset:6 文字头像已下线：查不到时返回 null，
// 展示层回退到昵称首字，并在资料页提示用户重新选择卡通头像。
const ALL_AVATAR_PRESETS = AVATAR_ILLUSTRATIONS;

function avatarPreset(value) {
    return ALL_AVATAR_PRESETS.find(item => item.key === value) || null;
}

// 卡通头像返回本地资源路径；上传照片与历史文字预设返回空串。
function avatarImage(value) {
    const preset = avatarPreset(value);
    return preset && preset.image ? preset.image : '';
}

// 非 preset: 开头的值即云端图片对象路径。
function isPhotoAvatar(value) {
    return !!value && String(value).indexOf('preset:') !== 0;
}

function pad(value) {
    return value < 10 ? `0${value}` : `${value}`;
}

function today() {
    const now = new Date();
    return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}

// 月历网格：用于教练可约时段的日历式日期选择。weekday 从周日开始，前后补空格凑整周。
function calendarMonth(year, month, selected) {
    const y = Number(year) || new Date().getFullYear();
    const m = Math.min(12, Math.max(1, Number(month) || 1));
    const firstWeekday = new Date(y, m - 1, 1).getDay();
    const total = new Date(y, m, 0).getDate();
    const cells = [];
    for (let i = 0; i < firstWeekday; i += 1) cells.push({ key: '', day: '', muted: true, selected: false });
    for (let d = 1; d <= total; d += 1) {
        const key = `${y}-${pad(m)}-${pad(d)}`;
        cells.push({ key, day: String(d), muted: false, selected: key === selected });
    }
    while (cells.length % 7 !== 0) cells.push({ key: '', day: '', muted: true, selected: false });
    return { year: y, month: m, label: `${y} 年 ${m} 月`, cells, selected: selected || '' };
}

// 起止日期展开为逐日列表（含首尾），用于批量生成可约时段。非法区间或超过 max 返回 null。
function dateRange(start, end, max) {
    const sa = String(start || '').split('-').map(Number);
    const ea = String(end || '').split('-').map(Number);
    if (sa.length !== 3 || ea.length !== 3 || sa.some(isNaN) || ea.some(isNaN)) return null;
    let cur = new Date(sa[0], sa[1] - 1, sa[2]);
    const stop = new Date(ea[0], ea[1] - 1, ea[2]);
    if (cur > stop) return null;
    const limit = Number(max) || 31;
    const out = [];
    while (cur <= stop) {
        out.push(`${cur.getFullYear()}-${pad(cur.getMonth() + 1)}-${pad(cur.getDate())}`);
        cur = new Date(cur.getFullYear(), cur.getMonth(), cur.getDate() + 1);
        if (out.length > limit) return null;
    }
    return out;
}

// 去掉联系方式里的汉字：手机号/微信号本就不该含汉字，输入时实时过滤。
function stripChinese(text) {
    return String(text == null ? '' : text).replace(/[\u3400-\u9FFF\uF900-\uFAFF]/g, '');
}

// 把联系方式拆成 { type, value }。兼容旧数据：无「手机号:/微信号:」前缀时按内容判断（纯数字视为手机号）。
function parseContact(text) {
    const value = String(text == null ? '' : text).trim();
    for (const item of CONTACT_TYPES) {
        const prefix = item.label + ':';
        if (value.indexOf(prefix) === 0) {
            return { type: item.value, value: value.slice(prefix.length).trim() };
        }
    }
    const type = /^\d+$/.test(value) ? 'phone' : 'wechat';
    return { type, value };
}

// 组装联系方式：{ type, value } -> 「手机号:xxx」/「微信号:xxx」。value 为空时返回空串。
function formatContact(type, value) {
    const item = CONTACT_TYPES.find(entry => entry.value === type) || CONTACT_TYPES[0];
    const clean = stripChinese(value).trim();
    return clean ? item.label + ':' + clean : '';
}

function currentTime() {
    const now = new Date();
    return `${pad(now.getHours())}:${pad(now.getMinutes())}`;
}

function joinDateTime(date, time) {
    return `${date} ${time}`;
}

function splitDateTime(text) {
    const value = text || '';
    const parts = value.split(' ');
    return { date: parts[0] || today(), time: parts[1] || '09:00' };
}

// 返程不得早于出发：按 'YYYY-MM-DD HH:mm' 字典序比较，同日同刻视为合法。
function isReturnBeforeDepart(departDate, departTime, returnDate, returnTime) {
    const depart = joinDateTime(departDate || '', departTime || '').replace('T', ' ').slice(0, 16);
    const back = joinDateTime(returnDate || '', returnTime || '').replace('T', ' ').slice(0, 16);
    return depart.length >= 10 && back.length >= 10 && back < depart;
}

// 编辑页出发/返程时间选择器联动：
// 改出发时间晚于原返程时自动顺延返程；改返程时间早于出发时拒绝选择并提示。
// 返回 { patch, warning }，patch 为 null 表示本次选择被拒绝。
function syncReturnPickers(state, field, value) {
    const patch = { [field]: value };
    const next = Object.assign({}, state, patch);
    if (field === 'departDate' || field === 'departTime') {
        if (next.returnDate && next.returnDate < next.departDate) patch.returnDate = next.departDate;
        const backDate = patch.returnDate || next.returnDate;
        if (backDate === next.departDate && next.returnTime < next.departTime) {
            patch.returnTime = next.departTime;
        }
    } else if (isReturnBeforeDepart(next.departDate, next.departTime, next.returnDate, next.returnTime)) {
        return {
            patch: null,
            warning: field === 'returnDate' ? '返程日期不能早于出发日期' : '返程时间不能早于出发时间',
        };
    }
    return { patch, warning: '' };
}

function shortText(text, length) {
    const value = String(text || '');
    const max = length || 40;
    return value.length > max ? `${value.slice(0, max)}…` : value;
}

function initial(text) {
    const value = String(text || '雪').trim();
    return value ? value.slice(0, 1) : '雪';
}

function markMine(rows, userId) {
    return (rows || []).map(row => Object.assign({}, row, { isMine: !!userId && row.owner_id === userId }));
}

// 统一图片全屏预览：过滤空地址，支持双指缩放、左右切换与长按保存。
function previewImages(urls, index) {
    const list = (urls || []).filter(Boolean);
    if (!list.length) return;
    const i = Math.max(0, Math.min(list.length - 1, Number(index) || 0));
    wx.previewImage({ current: list[i], urls: list });
}

// 会员搜索：空格分隔多个关键词（全部命中），可按昵称、微信昵称、姓名、手机号、
// 会员编号、账号标识、身份证号、角色、审核状态与滑雪水平精确定位。
function memberSearchTokens(keyword) {
    return String(keyword || '').trim().toLowerCase().split(/\s+/).filter(Boolean);
}

function matchMemberKeyword(row, keywordOrTokens) {
    const tokens = Array.isArray(keywordOrTokens)
        ? keywordOrTokens.map(token => String(token).toLowerCase()).filter(Boolean)
        : memberSearchTokens(keywordOrTokens);
    if (!tokens.length) return true;
    const detail = (row && row.detail) || {};
    const fields = [
        row && row.name,
        detail.wxName,
        detail.realName,
        row && row.phone,
        detail.idCard,
        detail.uid,
        row && row.id != null ? `#${row.id}` : '',
        row && row.id,
        row && row.roleText,
        row && row.roleNameText,
        row && row.statusText,
        row && row.level,
        row && row.timeText,
    ];
    const haystack = fields.map(value => String(value == null ? '' : value).toLowerCase()).join(' ');
    return tokens.every(token => haystack.indexOf(token) >= 0);
}

module.exports = {
    TRANSPORTS,
    GEAR_CATEGORIES,
    ACTIVITY_CATEGORIES,
    LEVELS,
    KINDS,
    CONTACT_TYPES,
    stripChinese,
    parseContact,
    formatContact,
    toast,
    success,
    confirm,
    money,
    parseImages,
    stringifyImages,
    levelLabel,
    kindLabel,
    statusLabel,
    statusTone,
    enrollmentProgress,
    isSignupClosed,
    isCarpoolClosed,
    nowDateTime,
    reviewLabel,
    memberStatusLabel,
    roleLabel,
    memberRoleName,
    ROLE_COLORS,
    roleTone,
    roleColor,
    AVATAR_ILLUSTRATIONS,
    avatarPreset,
    avatarImage,
    isPhotoAvatar,
    today,
    calendarMonth,
    dateRange,
    currentTime,
    joinDateTime,
    splitDateTime,
    isReturnBeforeDepart,
    syncReturnPickers,
    shortText,
    initial,
    markMine,
    previewImages,
    memberSearchTokens,
    matchMemberKeyword,
    mapSignedUrls,
};
