// 头像解析：卡通头像用本地图片，上传照片用云端短时签名地址，
// 未设置或历史文字预设（preset:1~6）回退到昵称首字。
const ui = require('./ui');
const api = require('./api');

async function resolve(value, name) {
    const initial = ui.initial(name);
    const builtin = ui.avatarImage(value);
    if (builtin) {
        return {
            photoUrl: builtin,
            className: '',
            glyph: initial,
            isPhoto: true,
        };
    }
    if (ui.isPhotoAvatar(value)) {
        const urls = await api.signedUrls([value]);
        return {
            photoUrl: urls[0] || '',
            className: '',
            glyph: initial,
            isPhoto: true,
        };
    }
    const preset = ui.avatarPreset(value);
    return {
        photoUrl: '',
        className: preset ? preset.className : '',
        glyph: preset ? preset.glyph : initial,
        isPhoto: false,
    };
}

// 成就头像框：后端只存成就 key，前端统一换成对应的动态框样式类。
// 与 server/src/achievements.js 的 DEFINITIONS.frameClass 一一对应。
// 放在 avatar.js 内而非单独文件，避免开发者工具增量编译漏掉新增模块。
const FRAME_CLASSES = {
    first_snow: 'frame-frost',
    gold_coach: 'frame-gold',
    night_driver: 'frame-night',
    slope_veteran: 'frame-veteran',
    club_admin: 'frame-admin',
};

// 未使用头像框时返回显式 frame-none：.avatar-frame 基类自带蓝色光环，
// 空字符串会退回默认光环，因此必须给一个能关闭 ::before/::after 的类。
function frameClass(key) {
    return FRAME_CLASSES[key] || 'frame-none';
}

// 内容发布者展示信息：头像、昵称、头像框统一从后端按 owner_id 实时附带的会员字段解析。
// 会员资料修改后自动同步，无需改装备 / 活动 / 同行招募记录本身。
async function publisher(row) {
    const source = row || {};
    const name = source.ownerDisplayName || source.owner_name || '雪友';
    const info = await resolve(source.ownerAvatar, name);
    return {
        name: name,
        photoUrl: info.photoUrl || '',
        className: info.className || '',
        glyph: info.glyph || '雪',
        frameClass: frameClass(source.ownerFrame),
    };
}

module.exports = { resolve, FRAME_CLASSES, frameClass, publisher };
