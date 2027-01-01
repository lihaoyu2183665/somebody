// 会员实名资料：姓名 / 身份证号 / 手机号 / 性别。
// 仅本人可编辑（members_update_policy），本人与管理员可读（members_read_own / members_admin_read）。
// 证件号在会员资料、参团台账与导出中完整展示；读取范围仍由 RLS 限制为本人与管理员。
// 性别取值仅男 / 女；首项是未选择时的占位提示，不计入性别取值。
const ui = require('./ui');
const GENDER_PLACEHOLDER = '请选择性别';
const GENDERS = [
    { value: '', label: GENDER_PLACEHOLDER },
    { value: 'male', label: '男' },
    { value: 'female', label: '女' },
];

const ID_WEIGHTS = [7, 9, 10, 5, 8, 4, 2, 1, 6, 3, 7, 9, 10, 5, 8, 4, 2];
const ID_CHECK_CODES = ['1', '0', 'X', '9', '8', '7', '6', '5', '4', '3', '2'];

function normalizeIdCard(value) {
    return String(value === undefined || value === null ? '' : value)
        .replace(/\s/g, '')
        .toUpperCase();
}

function plausibleBirth(birth) {
    const year = Number(birth.slice(0, 4));
    const month = Number(birth.slice(4, 6));
    const day = Number(birth.slice(6, 8));
    const now = new Date();
    if (year < 1900 || year > now.getFullYear()) return false;
    if (month < 1 || month > 12 || day < 1 || day > 31) return false;
    const date = new Date(year, month - 1, day);
    return date.getFullYear() === year && date.getMonth() === month - 1 && date.getDate() === day;
}

function isValidIdCard(value) {
    const text = normalizeIdCard(value);
    if (!/^\d{17}[\dX]$/.test(text)) return false;
    if (!plausibleBirth(text.slice(6, 14))) return false;
    let sum = 0;
    for (let index = 0; index < 17; index += 1) {
        sum += Number(text[index]) * ID_WEIGHTS[index];
    }
    return ID_CHECK_CODES[sum % 11] === text[17];
}

// 返回错误文案，空字符串代表通过；证件号可留空（不影响报名，但会影响保险名单完整度）。
function validateIdCard(value) {
    const text = normalizeIdCard(value);
    if (!text) return '';
    if (!/^\d{17}[\dX]$/.test(text)) return '身份证号需为 18 位，末位可为 X';
    if (!isValidIdCard(text)) return '身份证号校验位或出生日期不正确，请核对';
    return '';
}

function validatePhone(value) {
    const text = String(value === undefined || value === null ? '' : value).trim();
    if (!text) return '请填写手机号';
    return /^1[3-9]\d{9}$/.test(text) ? '' : '请填写正确的 11 位手机号';
}

function validateRealName(value) {
    const text = String(value === undefined || value === null ? '' : value).trim();
    if (!text) return '请填写姓名';
    if (text.length < 2 || text.length > 20) return '姓名长度应为 2-20 个字符';
    return /^[\u4e00-\u9fa5A-Za-z·\s]+$/.test(text) ? '' : '姓名仅支持中文、字母与间隔号';
}

function genderLabel(value) {
    if (!value) return '未填写';
    const found = GENDERS.find(item => item.value && item.value === value);
    if (found) return found.label;
    // 兼容历史订单里直接存的中文性别；旧档案里的其它取值一律按未填写展示。
    if (value === '男' || value === '女') return value;
    return '未填写';
}

function maskPhone(value) {
    const text = String(value || '').trim();
    if (text.length < 7) return text || '未填写';
    return `${text.slice(0, 3)}****${text.slice(-4)}`;
}

// 从会员档案取出实名四要素；旧账号没有新字段时给出可编辑的空值。
function profileOf(member) {
    const row = member || {};
    return {
        realName: row.real_name || '',
        idCardNo: normalizeIdCard(row.id_card_no),
        phone: row.phone || '',
        gender: row.gender || '',
    };
}

// 参团报名时「调用我的资料」：没有实名姓名时退回昵称，避免报不上名。
function signupValues(member) {
    const row = member || {};
    const info = profileOf(row);
    return {
        realName: info.realName || row.display_name || row.owner_name || '',
        idCardNo: info.idCardNo,
        phone: info.phone,
        gender: info.gender,
    };
}

function isComplete(member) {
    const info = profileOf(member);
    return !!(info.realName && info.phone
        && GENDERS.some(item => item.value && item.value === info.gender)
        && isValidIdCard(info.idCardNo));
}

function completenessText(member) {
    return isComplete(member) ? '实名资料已完整，报名时可直接调用' : '实名资料未填写完整，报名时仍可手动填写';
}

// 提交会员审核前必须填写完整的基本信息。与云端 member_profile_complete() 保持同一套规则，
// 前端负责逐项提示，数据库触发器负责最终拦截，避免绕过页面直接改 status。
// 必填项对齐「基本信息 = 姓名 / 身份证号 / 手机号 / 性别」的定义，
// 昵称由微信授权自动带入、滑雪水平注册时默认初级，二者也纳入校验但不会增加填写负担。
const REVIEW_FIELDS = [
    { key: 'display_name', label: '昵称' },
    { key: 'real_name', label: '姓名' },
    { key: 'id_card_no', label: '身份证号' },
    { key: 'phone', label: '手机号' },
    { key: 'gender', label: '性别' },
    { key: 'snow_level', label: '滑雪水平' },
];

const LEVEL_VALUES = ['beginner', 'intermediate', 'advanced'];

function fieldState(key, row) {
    const source = row || {};
    const text = String(source[key] === undefined || source[key] === null ? '' : source[key]).trim();
    if (key === 'display_name') {
        return text ? '' : REVIEW_FIELDS.find(item => item.key === key).label;
    }
    if (key === 'real_name') {
        return text ? (validateRealName(text) ? '姓名（格式不正确）' : '') : '姓名';
    }
    if (key === 'id_card_no') {
        const card = normalizeIdCard(text);
        return card ? (validateIdCard(card) ? '身份证号（格式或校验位不正确）' : '') : '身份证号';
    }
    if (key === 'phone') {
        return text ? (validatePhone(text) ? '手机号（格式不正确）' : '') : '手机号';
    }
    if (key === 'gender') {
        return GENDERS.some(item => item.value && item.value === text) ? '' : '性别';
    }
    if (key === 'snow_level') {
        return LEVEL_VALUES.indexOf(text) >= 0 ? '' : '滑雪水平';
    }
    return '';
}

// 返回逐项完成状态与缺失项，供资料页展示清单，也用于提交前的即时校验。
function reviewChecklist(member) {
    return REVIEW_FIELDS.map(item => {
        const reason = fieldState(item.key, member);
        return { key: item.key, label: item.label, done: !reason, reason };
    });
}

function reviewCheck(member) {
    const checklist = reviewChecklist(member);
    const missing = checklist.filter(item => !item.done).map(item => item.reason);
    return { complete: missing.length === 0, missing, checklist };
}

function reviewHint(member) {
    const result = reviewCheck(member);
    return result.complete
        ? '基本信息已填写完整，可以提交审核'
        : `还需补充：${result.missing.join('、')}`;
}

// 雪票等活动的「报名人需填写信息」：管理员可增删字段；
// 命中会员档案的字段自动调用，档案没有的字段由报名人手动补足后才能提交。
const SIGNUP_FIELD_PRESETS = [
    { key: 'real_name', label: '姓名', profileKey: 'real_name', type: 'text', validate: 'realName', placeholder: '与证件一致的真实姓名' },
    { key: 'id_card_no', label: '身份证号', profileKey: 'id_card_no', type: 'idcard', validate: 'idCard', placeholder: '18 位，用于保险名单' },
    { key: 'phone', label: '手机号', profileKey: 'phone', type: 'phone', validate: 'phone', placeholder: '活动联络用 11 位手机号' },
    { key: 'gender', label: '性别', profileKey: 'gender', type: 'gender', placeholder: '请选择性别' },
    { key: 'snow_level', label: '滑雪水平', profileKey: 'snow_level', type: 'level', placeholder: '请选择滑雪水平' },
    { key: 'display_name', label: '昵称', profileKey: 'display_name', type: 'text', placeholder: '微信昵称' },
    { key: 'shoe_size', label: '雪鞋尺码', type: 'text', placeholder: '例如：42' },
    { key: 'birth_date', label: '出生日期', type: 'text', placeholder: '例如：1995-08-20' },
    { key: 'snowboard_type', label: '雪板类型', type: 'text', placeholder: '单板 / 双板' },
];
const DEFAULT_SIGNUP_FIELD_KEYS = ['real_name', 'id_card_no', 'phone', 'gender'];
const SIGNUP_BASE_KEYS = ['real_name', 'id_card_no', 'phone', 'gender'];

function parseSignupFields(text) {
    if (!text) return [];
    let list = text;
    if (typeof text === 'string') {
        try { list = JSON.parse(text); } catch (error) { return []; }
    }
    if (!Array.isArray(list)) return [];
    const seen = {};
    return list.filter(item => item && typeof item.key === 'string' && typeof item.label === 'string'
        && item.key && item.label && !seen[item.key] && (seen[item.key] = true))
        .map(item => ({ key: item.key, label: String(item.label).slice(0, 30) }))
        .slice(0, 15);
}

function presetSignupField(key) {
    return SIGNUP_FIELD_PRESETS.find(item => item.key === key) || null;
}

function defaultSignupFields() {
    return DEFAULT_SIGNUP_FIELD_KEYS.map(key => {
        const preset = presetSignupField(key);
        return { key: preset.key, label: preset.label };
    });
}

// 从会员档案调用单个配置字段的值；没有档案映射或档案为空时返回 fromProfile=false。
function signupFieldFromProfile(key, member) {
    const row = member || {};
    const preset = presetSignupField(key);
    if (!preset || !preset.profileKey) return { value: '', display: '', fromProfile: false };
    // 姓名仅认实名档案，不拿昵称冒充实名；缺少实名时由报名人手动补足。
    const value = key === 'real_name' ? profileOf(row).realName
        : key === 'id_card_no' ? normalizeIdCard(row.id_card_no)
            : String(row[preset.profileKey] === undefined || row[preset.profileKey] === null ? '' : row[preset.profileKey]).trim();
    if (!value) return { value: '', display: '', fromProfile: false };
    const display = key === 'gender' ? genderLabel(value)
        : key === 'snow_level' ? ui.levelLabel(value) : value;
    return { value, display, fromProfile: true };
}

// 提取配置字段对应的会员档案值映射：只保留本活动配置到的字段，提交时可复用而不必再次传入完整会员档案。
function signupFieldAutoMap(configFields, member) {
    const map = {};
    parseSignupFields(configFields).forEach(item => {
        const auto = signupFieldFromProfile(item.key, member);
        if (auto.fromProfile) map[item.key] = { value: auto.value, display: auto.display, fromProfile: true };
    });
    return map;
}

// 按配置字段 + 档案值映射 + 手填值构建报名页面/提交字段列表。
function buildSignupFieldsFromAuto(configFields, autoMap, inputValues) {
    const inputs = inputValues || {};
    const autos = autoMap || {};
    return parseSignupFields(configFields).map(item => {
        const preset = presetSignupField(item.key);
        const auto = autos[item.key] || { value: '', display: '', fromProfile: false };
        const typed = String(inputs[item.key] === undefined || inputs[item.key] === null ? '' : inputs[item.key]).trim();
        const value = auto.fromProfile ? auto.value : (preset && preset.type === 'idcard' ? normalizeIdCard(typed) : typed);
        const display = auto.fromProfile ? auto.display
            : (preset && preset.type === 'gender' ? genderLabel(value)
                : (preset && preset.type === 'level' ? ui.levelLabel(value) : value));
        return {
            key: item.key,
            label: item.label,
            type: preset ? preset.type : 'text',
            validate: preset ? (preset.validate || '') : '',
            placeholder: preset ? preset.placeholder : `请填写${item.label}`,
            maxlength: preset && preset.type === 'idcard' ? 18 : (preset && preset.type === 'phone' ? 11 : 100),
            fromProfile: auto.fromProfile,
            value,
            display,
            options: preset && preset.type === 'gender' ? GENDERS.map(item => item.label)
                : (preset && preset.type === 'level' ? ui.LEVELS.map(item => item.label) : []),
            pickerIndex: preset && preset.type === 'gender' ? Math.max(0, GENDERS.findIndex(item => item.value === value))
                : (preset && preset.type === 'level' ? Math.max(0, ui.LEVELS.findIndex(item => item.value === value)) : 0),
            required: true,
        };
    });
}

// 构建报名页字段列表：有档案值的直接带出，其余用报名人手填值（必须补齐才能提交）。
function buildSignupFields(configFields, member, inputValues) {
    return buildSignupFieldsFromAuto(configFields, signupFieldAutoMap(configFields, member), inputValues);
}

// 逐项校验配置字段，返回错误文案或空串（空串代表可报名）。
function validateSignupFields(fields) {
    const missing = [];
    for (const field of (fields || [])) {
        const text = String(field.value === undefined || field.value === null ? '' : field.value).trim();
        if (!text) { missing.push(field.label || field.key); continue; }
        const preset = presetSignupField(field.key);
        let error = '';
        if (preset) {
            if (preset.validate === 'realName') error = validateRealName(text);
            else if (preset.validate === 'idCard') error = validateIdCard(text);
            else if (preset.validate === 'phone') error = validatePhone(text);
            else if (preset.type === 'gender' && !GENDERS.some(item => item.value && item.value === text)) {
                error = '请选择性别（男 / 女）';
            } else if (preset.type === 'level' && ui.LEVELS.every(item => item.value !== text)) {
                error = '请选择滑雪水平';
            }
        }
        if (error) return `${field.label || field.key}：${error}`;
    }
    return missing.length ? `请补全：${missing.join('、')}` : '';
}

// 生成写入订单的字段快照，保留值、中文显示与来源，便于名单核对与导出。
function signupFieldSnapshot(fields) {
    return (fields || []).map(item => ({
        key: item.key,
        label: item.label,
        value: String(item.value === undefined || item.value === null ? '' : item.value).trim(),
        display: item.display || String(item.value === undefined || item.value === null ? '' : item.value).trim(),
        fromProfile: !!item.fromProfile,
    }));
}

// 解析订单快照：兼容单人扁平数组与多人「每人一个快照数组」的嵌套结构。
function parseSignupFieldGroups(text) {
    let items = null;
    if (Array.isArray(text)) items = text;
    else if (typeof text === 'string' && text) {
        try {
            const parsed = JSON.parse(text);
            if (Array.isArray(parsed)) items = parsed;
        } catch (error) { items = null; }
    }
    if (!Array.isArray(items)) return [];
    if (items.length > 0 && Array.isArray(items[0])) return items;
    return items.length ? [items] : [];
}

function formatSignupFieldList(items, includeBase) {
    return (items || []).filter(item => item && (item.label || item.key)
        && (includeBase || SIGNUP_BASE_KEYS.indexOf(item.key) < 0))
        .map(item => `${item.label || item.key}：${item.display || item.value || ''}`)
        .join('；');
}

// 订单快照 → 名单可读文本。多人时按「报名人 N：…」逐人标注；默认排除已在基础列展示的姓名/证件/手机/性别。
function formatSignupFields(text, includeBase) {
    const groups = parseSignupFieldGroups(text);
    if (groups.length > 1) {
        return groups.map((group, index) => {
            const line = formatSignupFieldList(group, includeBase);
            return line ? `报名人${index + 1}：${line}` : '';
        }).filter(Boolean).join('；');
    }
    return formatSignupFieldList(groups[0] || [], includeBase);
}

// 按报名人序号取单人补充信息，供名单表逐行展示时与每行人员一一对应。
function formatSignupFieldPerson(text, index, includeBase) {
    const groups = parseSignupFieldGroups(text);
    return formatSignupFieldList(groups[index] || [], includeBase);
}

module.exports = {
    GENDERS,
    SIGNUP_FIELD_PRESETS,
    DEFAULT_SIGNUP_FIELD_KEYS,
    parseSignupFields,
    presetSignupField,
    defaultSignupFields,
    signupFieldFromProfile,
    signupFieldAutoMap,
    buildSignupFieldsFromAuto,
    buildSignupFields,
    validateSignupFields,
    signupFieldSnapshot,
    parseSignupFieldGroups,
    formatSignupFields,
    formatSignupFieldPerson,
    GENDER_PLACEHOLDER,
    normalizeIdCard,
    isValidIdCard,
    validateIdCard,
    validatePhone,
    validateRealName,
    genderLabel,
    maskPhone,
    profileOf,
    signupValues,
    isComplete,
    completenessText,
    REVIEW_FIELDS,
    reviewChecklist,
    reviewCheck,
    reviewHint,
};
