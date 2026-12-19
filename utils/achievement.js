// 成就头像框的样式映射：后端只存成就 key，前端统一换成对应的动态框样式类。
// 与 server/src/achievements.js 的 DEFINITIONS.frameClass 一一对应。
const FRAME_CLASSES = {
    first_snow: 'frame-frost',
    gold_coach: 'frame-gold',
    night_driver: 'frame-night',
    slope_veteran: 'frame-veteran',
};

function frameClass(key) {
    return FRAME_CLASSES[key] || '';
}

module.exports = { FRAME_CLASSES, frameClass };
