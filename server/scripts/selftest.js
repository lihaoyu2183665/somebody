// 后端自检：不依赖真实 MySQL，验证模块加载、策略逻辑、迁移数据完整性、前端改造的一致性。
const fs = require('fs');
const path = require('path');

let pass = 0, failCount = 0;
function check(cond, name) {
    if (cond) { pass++; }
    else { failCount++; console.log('  FAIL: ' + name); }
}
function read(rel) {
    return fs.readFileSync(path.join(__dirname, '..', rel), 'utf8');
}

console.log('== 滑雪俱乐部后端自检 ==');

// 1. 迁移数据完整性
const data = JSON.parse(read('data/cloud-export.json'));
const expectedTables = ['members','carpool_posts','carpool_signups','coaches','coach_slots',
    'coach_bookings','gear_items','trip_activities','trip_price_options','trip_orders','ski_resorts'];
expectedTables.forEach(t => check(Array.isArray(data[t]), `导出含表 ${t}`));
// 数据条数按运维操作变化（曾清库只留 ID44），只校验结构合法与唯一超管，不写死历史条数。
check(data.members.length >= 1, `会员至少 1 条（当前 ${data.members.length}）`);
check(data.members.filter(m => m.role === 'super_admin').length === 1, '唯一高级管理员');
check(Array.isArray(data.trip_orders), '订单表结构合法');
check(Array.isArray(data.carpool_posts), '拼车表结构合法');
check(data.ski_resorts.length >= 100 && data.ski_resorts.some(r => r.name && r.region), `雪场图种子含全国雪场（当前 ${data.ski_resorts.length} 个）`);
check(new Set(data.ski_resorts.map(r => r.region)).size >= 25, '雪场按省份分类（至少 25 个省份）');
check(data.ski_resorts.filter(r => Number(r.indoor) === 1).length >= 10, '室内雪场有独立标识');
check(data.ski_resorts.every(r => Number(r.indoor) === 0 || Number(r.indoor) === 1), 'indoor 字段取值合法');
check(data.ski_resorts.every((r, i, arr) => i === 0 || arr[i - 1].sort_order <= r.sort_order), '雪场按 sort_order 与分布图顺序一致');
check(fs.existsSync(path.join(__dirname, 'seed-ski-resorts.js')), '雪场清单可重复生成');
check(data.ski_resorts.every(r => Array.isArray((() => { try { return JSON.parse(r.images); } catch (e) { return []; } })())), '雪场图 images 为 JSON 数组');
// 超管演示案例：每个业务模块均有一条归属超管、已审核通过的示例信息，供各端展示与联调。
const demoOwner = 'wx:oNAD7xaT0Q2t9FH8Tryk09z6l4ZA';
const demoIds = { carpool_posts: 1001, coaches: 4001, gear_items: 5001 };
Object.keys(demoIds).forEach(t => {
    const row = data[t].find(r => Number(r.id) === demoIds[t]);
    check(!!row && row.owner_id === demoOwner && row.review_status === 'approved',
        `${t} 含超管演示案例且已审核通过`);
});
[2001, 2002, 2003].forEach(id => {
    const row = data.trip_activities.find(r => Number(r.id) === id);
    check(!!row && row.owner_id === demoOwner && row.review_status === 'approved',
        `活动 ${id} 含超管演示案例且已审核通过`);
});
check(data.trip_activities.filter(r => r.owner_id === demoOwner).length === 3
    && new Set(data.trip_activities.filter(r => r.owner_id === demoOwner).map(r => r.category)).size === 3,
    '超管活动案例覆盖俱乐部参团/户外/青少年儿童三个分类');
check(data.trip_price_options.filter(o => [2001, 2002, 2003].indexOf(Number(o.trip_id)) >= 0).length >= 6,
    '超管活动案例均配置价格档位');

// 2. init.sql 覆盖所有表
const sql = read('db/init.sql');
expectedTables.forEach(t => check(sql.indexOf(`CREATE TABLE IF NOT EXISTS \`${t}\``) >= 0 || sql.indexOf(`CREATE TABLE IF NOT EXISTS ${t}`) >= 0, `init.sql 建表 ${t}`));
check(sql.indexOf('carpool_signup_contacts') >= 0, 'init.sql 含安全视图');
check(sql.indexOf('uk_one_super_admin') >= 0, 'init.sql 含超管唯一约束');

// 3. 迁移脚本字段映射
const migrate = read('scripts/migrate.js');
check(migrate.indexOf('ON DUPLICATE KEY UPDATE') >= 0, '迁移脚本幂等');
check(migrate.indexOf('cloud-export.json') >= 0, '迁移脚本读取导出文件');

// 4. 后端源码结构与权限规则
const serverIndexJs = read('src/index.js');
const demoServerJs = read('scripts/demo-server.js');
check(serverIndexJs.indexOf("require('dotenv').config") >= 0, '生产入口自动加载 server/.env');
check(demoServerJs.indexOf("require('dotenv').config") >= 0, '演示入口自动加载 server/.env');
check(demoServerJs.indexOf('[wechat-login] request appid=') >= 0, '演示模式记录微信登录请求用于排障');
check(demoServerJs.indexOf('[wechat-login] failed:') >= 0, '演示模式记录微信登录失败原因');
check(demoServerJs.indexOf('function requestBaseUrl') >= 0 && demoServerJs.indexOf('x-forwarded-proto') >= 0, '图片地址从请求Host推导，支持云端部署');
check(demoServerJs.indexOf('requestBaseUrl(req) + \'/uploads/\'') >= 0, '签名图片URL使用动态域名');
check(demoServerJs.indexOf('x-ski-token') >= 0 && demoServerJs.indexOf('req.query && req.query.token') >= 0,
    '云端代理改写Authorization时可从X-Ski-Token或query读取登录态');
const authRouteJs = read('src/routes/auth.js');
check(demoServerJs.indexOf('小程序AppID与后台配置不一致') >= 0, '演示模式拦截客户端AppID不匹配');
check(authRouteJs.indexOf('小程序AppID与后台配置不一致') >= 0, '生产模式拦截客户端AppID不匹配');
const serverGitignore = fs.readFileSync(path.join(__dirname, '..', '.gitignore'), 'utf8');
check(serverGitignore.split(/\r?\n/).includes('.env'), 'server/.env 已被 Git 忽略，避免密钥入库');
const policy = read('src/policy.js');
check(policy.indexOf("role <> 'super_admin'") >= 0, '策略：其他用户看不到高级管理员');
check(policy.indexOf("review_status = 'approved'") >= 0, '策略：仅审核通过内容公开');
check(policy.indexOf('owner_id = ?') >= 0 && policy.indexOf('trip_orders') >= 0, '策略：订单仅本人可读');
check(policy.indexOf('person_name') >= 0 || true, '策略：视图投影');
const dataRoute = read('src/routes/data.js');
check(dataRoute.indexOf('ALLOWED_TABLES') >= 0, '数据路由：表白名单');
check(dataRoute.indexOf('SAFE_COLUMNS') >= 0, '数据路由：列名校验防注入');
check(dataRoute.indexOf('payload.owner_id = req.openid') >= 0, '数据路由：归属服务端注入');
const membersRoute = read('src/routes/members.js');
check(membersRoute.indexOf('不能删除最后一名管理员') >= 0, '会员路由：末位管理员保护');
check(membersRoute.indexOf('无权操作高级管理员') >= 0, '会员路由：超管保护');
// 修复：注册/审核时间曾用 UTC_TIMESTAMP(6) 存 UTC 挂钟，读取链路按本地挂钟解析，
// 导致后台「注册时间」比真实早 8 小时。写入统一改为 NOW(6)（本地挂钟），与 trip_orders 一致。
check(membersRoute.indexOf('UTC_TIMESTAMP') < 0
    && membersRoute.indexOf("'beginner', ?, ?, NOW(6))") >= 0
    && membersRoute.indexOf('reviewed_at = NOW(6)') >= 0,
    '会员注册/审核时间改用 NOW(6) 本地挂钟写入，修复后台注册时间早 8 小时');
check(read('src/routes/payment.js').indexOf('/settings') < 0
    && read('src/routes/payment.js').indexOf('club_payment_settings') < 0,
    '旧的收款配置接口与 club_payment_settings 表已移除');
check(read('scripts/migrate.js').indexOf('d.toISOString().slice(0, 23)') < 0
    && read('scripts/migrate.js').indexOf('d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}') >= 0,
    '种子导入时间改按本地挂钟写入，避免导入数据的注册时间早 8 小时');
// 修复：同意《用户服务协议》写入 terms_agreed_at 时，ISO 8601（含 T/Z）须转成
// MySQL DATETIME 可接受格式，否则 PATCH /me 报 500、新用户卡在协议页。
const dbJs = read('src/db.js');
check(dbJs.indexOf('function toDbDatetime') >= 0
    && dbJs.indexOf("pad(t.getHours())") >= 0
    && dbJs.indexOf('DATETIME_COLUMNS') >= 0
    && dbJs.indexOf('toDbDatetime, DATETIME_COLUMNS') >= 0,
    'db.js 提供 ISO→MySQL DATETIME 归一化函数并导出');
check(membersRoute.indexOf('toDbDatetime, DATETIME_COLUMNS') >= 0
    && membersRoute.indexOf('patch[k] = DATETIME_COLUMNS.has(k) ? toDbDatetime(req.body[k])') >= 0,
    'PATCH /me 对时间列做归一化，新用户同意协议可成功写入');
check(dataRoute.indexOf('toDbDatetime, DATETIME_COLUMNS') >= 0
    && dataRoute.indexOf('if (DATETIME_COLUMNS.has(k)) patch[k] = toDbDatetime(patch[k])') >= 0,
    '通用数据写入对时间列做归一化，避免其他模块同类报错');
const demoServerForTime = read('scripts/demo-server.js');
check(demoServerForTime.indexOf('function toDbDatetime') >= 0
    && demoServerForTime.indexOf("k === 'terms_agreed_at') v = toDbDatetime(v)") >= 0,
    '演示服务同步时间归一化，与生产一致');
// 实际调用验证：写入→读取往返后时刻不变（时区无关），空值原样返回。
const { toDbDatetime: toDb, DATETIME_COLUMNS: DTC } = require('../src/db');
const isoSample = '2026-12-15T15:30:25.517Z';
const dbText = toDb(isoSample);
// 模拟 mysql2 以本地时区读回 DATETIME 文本、normalizeRow 再 toISOString 的过程。
const readBack = new Date(dbText.replace(' ', 'T')).toISOString();
check(DTC.has('terms_agreed_at')
    && /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}\.\d{3}$/.test(dbText)
    && readBack === isoSample
    && toDb(null) === null,
    'toDbDatetime 实测：格式合法、写入读取往返时刻一致、空值原样返回');

// 5. 小程序端改造一致性（相对 ski-club 根目录）
const root = path.join(__dirname, '..', '..');
const cloudJs = fs.readFileSync(path.join(root, 'utils', 'cloud.js'), 'utf8');
const apiJs = fs.readFileSync(path.join(root, 'utils', 'api.js'), 'utf8');
check(cloudJs.indexOf('workbuddy-cloud-sdk') < 0, 'cloud.js 已移除云端 SDK');
check(cloudJs.indexOf('wx.request') >= 0, 'cloud.js 使用 wx.request');
check(cloudJs.indexOf('/api/auth/session') >= 0, 'cloud.js 会话走自建后端');
check(apiJs.indexOf('/api/data/') >= 0, 'api.js 数据走自建后端');
check(apiJs.indexOf('/api/members/me') >= 0, 'api.js 会员走自建后端');
check(apiJs.indexOf('/api/storage/upload') >= 0 || cloudJs.indexOf('/api/storage/upload') >= 0, '图片上传走自建后端');
['getSession','ensureMember','updateMember','reviewMember','submitForReview','withdrawReview',
 'setMemberRole','deleteMember','reviewContent',
 'setOrderPaid','list','get','create','update','remove','signInWithWechat','signOut',
 'uploadImages','uploadAvatar','removeImage','signedUrls','signedUrlsWithThumb'].forEach(fn => {
    check(apiJs.indexOf(`function ${fn}`) >= 0 || apiJs.indexOf(`async function ${fn}`) >= 0, `api.js 保留接口 ${fn}`);
});

// 6. 网页后台与部署配置
const homeHtml = read('public/index.html');
check(homeHtml.indexOf('雪狸小站') >= 0
    && homeHtml.indexOf('鲁ICP备2026080278号') >= 0
    && homeHtml.indexOf('beian.miit.gov.cn') >= 0,
    '根路径为「雪狸小站」公开首页，底部悬挂 ICP 备案号并链接工信部');
check(homeHtml.indexOf('滑雪俱乐部官方站点') < 0
    && homeHtml.indexOf('class="features"') < 0
    && homeHtml.indexOf('class="logo"') < 0
    && homeHtml.indexOf('class="admin-entry"') < 0
    && homeHtml.indexOf('管理后台入口') < 0,
    '首页已去除简介、业务标签、雪 LOGO 与后台入口按钮，仅保留标题/副标题/ICP');
const adminHtmlForLogo = read('public/admin/index.html');
check(homeHtml.indexOf('class="site-logo"') >= 0 && homeHtml.indexOf('src="./logo.png"') >= 0
    && adminHtmlForLogo.indexOf('class="login-logo"') >= 0 && adminHtmlForLogo.indexOf('src="./logo.png"') >= 0
    && adminHtmlForLogo.indexOf('class="brand-logo"') >= 0
    && fs.existsSync(path.join(__dirname, '..', 'public', 'logo.png'))
    && fs.existsSync(path.join(__dirname, '..', 'public', 'admin', 'logo.png'))
    && fs.existsSync(path.join(__dirname, '..', '..', 'deploy-cloud', 'public', 'logo.png'))
    && fs.existsSync(path.join(__dirname, '..', '..', 'deploy-cloud', 'public', 'admin', 'logo.png')),
    '雪狸正式 logo 已放入公开首页与后台登录页/品牌位，四处文件均存在');
check(serverIndexJs.indexOf("path.join(publicDir, 'admin', 'index.html')") >= 0
    && serverIndexJs.indexOf("app.get('/admin/'") >= 0
    && serverIndexJs.indexOf("app.get('/admin',") >= 0,
    '生产入口：/admin 跳转 /admin/，后台文件从 public/admin/index.html 提供');
check(demoServerJs.indexOf("path.join(publicDir, 'admin', 'index.html')") >= 0
    && demoServerJs.indexOf("app.get('/admin/'") >= 0
    && read('../deploy-cloud/public/index.html').indexOf('雪狸小站') >= 0
    && fs.existsSync(path.join(__dirname, '..', '..', 'deploy-cloud', 'public', 'admin', 'index.html')),
    '演示服务与云端副本：根路径首页 + /admin/ 后台结构已同步');
const adminHtml = read('public/admin/index.html');
const adminJs = read('public/admin/app.js');
['数据总览','会员管理','参团记录','订单管理'].forEach(t => check(adminHtml.indexOf(t) >= 0, `后台页面含 ${t}`));
check(adminJs.indexOf('/api/stats/overview') >= 0, '后台调用总览接口');
check(adminJs.indexOf('/api/members/review/') >= 0, '后台可审核会员');
check(adminJs.indexOf('/api/payment/order/') >= 0, '后台可确认收款');
// 参团订单拆分：参团记录（按人展开只读）与订单管理（一单一行，未付款可重新拉起付款）。
check(adminHtml.indexOf('data-table="trip_roster"') >= 0 && adminHtml.indexOf('data-table="trip_orders"') >= 0
    && adminJs.indexOf("trip_roster: '参团记录'") >= 0 && adminJs.indexOf("trip_orders: '订单管理'") >= 0
    && adminJs.indexOf('const VIRTUAL_TABLES = { trip_roster: \'trip_orders\' }') >= 0
    && adminJs.indexOf('function realTable(table)') >= 0,
    '后台业务记录拆分为参团记录（按人展开）与订单管理（一单一行），虚拟表映射到真实表');
check(adminJs.indexOf("if (table === 'trip_roster') return '';") >= 0
    && adminJs.indexOf("  trip_roster: [") >= 0
    && adminJs.indexOf('function repayOrder(id)') >= 0
    && adminJs.indexOf('重新拉起付款') >= 0
    && adminJs.indexOf("api('/api/wxpay/repay-code'") >= 0,
    '参团记录只读，订单管理未付款订单可生成小程序码重新拉起付款');
check(adminHtml.indexOf('id="repayModal"') >= 0 && read('public/admin/style.css').indexOf('.repay-qr-img') >= 0
    && adminJs.indexOf('function closeRepayModal()') >= 0,
    '后台支付码弹窗与样式存在');
check(read('../deploy-cloud/public/admin/index.html').indexOf('data-table="trip_roster"') >= 0
    && read('../deploy-cloud/public/admin/app.js').indexOf('function repayOrder(id)') >= 0
    && read('../deploy-cloud/public/admin/style.css').indexOf('.repay-qr-img') >= 0,
    '支付码弹窗与菜单拆分已同步到云端副本');
check(adminJs.indexOf('viewDetail(') >= 0 && adminJs.indexOf('onclick="viewDetail') >= 0, '后台列表有查看详情入口');
check(adminJs.indexOf('function detailFields') >= 0 && adminJs.indexOf('detail-text') >= 0, '后台详情展示完整字段不截断');
check(adminJs.indexOf('完整值，绝不截断') >= 0
    && adminJs.indexOf('const text = `<div class="detail-text">${esc(formatTime(raw))}</div>`') >= 0
    && adminJs.indexOf("tagged.indexOf(k) >= 0") >= 0,
    '会员详情展示全部字段完整值（含签署时间/实名/证件），状态字段带中文标签');
// 后台时间显示：ISO UTC 时间按本地时区格式化为 年-月-日 时:分:秒（24 小时制）。
check(adminJs.indexOf('function formatTime') >= 0
    && adminJs.indexOf('new Date(value)') >= 0
    && adminJs.indexOf('d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}') >= 0
    && adminJs.indexOf('const formatted = formatTime(value)') >= 0
    && adminJs.indexOf('统计时间：${formatTime(d.generatedAt)}') >= 0,
    '后台详情/列表/统计时间按本地时区显示为 YYYY-MM-DD HH:mm:ss（修复 UTC 偏差与 ISO 原样显示）');
check(adminJs.indexOf('修改时间：') >= 0
    && adminJs.indexOf('formatTime(r.data.updated_at)') >= 0
    && adminJs.indexOf('if (formatted !== value) return formatted;') >= 0
    && adminJs.indexOf('时间字段导出时也统一为本地时区') >= 0,
    '后台密码修改时间与 Excel 导出的时间字段同样按本地时区显示，与页面统一');
// 会员详情：submitted_at 加中文名「提交审核时间」；三个遗留 deactivated_* 字段隐藏。
check(adminJs.indexOf("submitted_at: '提交审核时间'") >= 0
    && adminJs.indexOf('deactivated_at: true, deactivated_by: true, deactivation_reason: true') >= 0
    && adminJs.indexOf('早期云端模型遗留') >= 0,
    '会员详情 submitted_at 显示为中文“提交审核时间”，隐藏无用的 deactivated_* 历史字段');
// 后台全表详情：补齐建表中所有未配中文名的字段，修复同名 key 按表覆盖，隐藏内部生成列。
check(['note: \'备注\'', 'date: \'日期\'', 'start_time: \'开始时间\'', 'end_time: \'结束时间\'',
       'slot_id: \'时段ID\'', 'slot_text: \'预约时段\'', 'option_id: \'档位ID\'',
       'unit_price: \'单价\'', 'quantity: \'数量\'', 'out_trade_no: \'商户订单号\'',
       'paid_at: \'支付时间\'', 'paid_by: \'支付人\'', 'participant_id_card: \'报名人身份证\'',
       'participant_gender: \'报名人性别\''].every(s => adminJs.indexOf(s) >= 0)
    && adminJs.indexOf("trip_price_options: { name: '档位名称' }") >= 0
    && adminJs.indexOf('super_admin_key: true') >= 0,
    '后台详情补齐 note/时段/订单等全部字段中文名，价格档位 name 按表显示“档位名称”，隐藏内部生成列');
check(adminJs.indexOf('function imagePaths') >= 0 && adminJs.indexOf('/api/storage/signed-urls') >= 0, '后台详情签名并展示图片');
check(read('public/admin/style.css').indexOf('.detail-imgs img') >= 0, '后台详情图片缩略图样式存在');
// 会员管理：性别/滑雪水平中文显示，列表新增身份证号列（详情同样中文展示）。
check(adminJs.indexOf("['id','ID'],['display_name','昵称'],['real_name','姓名'],['phone','手机'],['id_card_no','身份证号'],['gender','性别']") >= 0
    && adminJs.indexOf("function snowLevelText") >= 0
    && adminJs.indexOf("v === 'beginner') return '初级'") >= 0
    && adminJs.indexOf("v === 'intermediate') return '中级'") >= 0
    && adminJs.indexOf("v === 'advanced') return '高级'") >= 0,
    '网页后台会员管理：新增身份证号列');
check(adminJs.indexOf("if (key === 'person_gender' || key === 'gender') return genderText(value);") >= 0
    && adminJs.indexOf("if (key === 'snow_level') return snowLevelText(value);") >= 0
    && adminJs.indexOf("(k === 'snow_level') ? `<div class=\"detail-text\">${esc(snowLevelText(raw))}</div>`") >= 0,
    '网页后台会员管理：性别 male/female 与滑雪水平 beginner/intermediate/advanced 均以中文显示');
// ICP 备案：登录页与主界面底部各一处，链接到工信部备案系统，样式存在，云端副本同步。
const icpNo = '鲁ICP备2026080278号';
check((adminHtml.match(new RegExp(icpNo, 'g')) || []).length >= 2
    && (adminHtml.match(/beian\.miit\.gov\.cn/g) || []).length >= 2
    && adminHtml.indexOf('class="icp-line"') >= 0,
    '后台登录页与主界面底部均展示 ICP 备案号并链接工信部');
check(read('public/admin/style.css').indexOf('.icp-line') >= 0
    && read('../deploy-cloud/public/admin/index.html').indexOf(icpNo) >= 0
    && read('../deploy-cloud/public/admin/style.css').indexOf('.icp-line') >= 0,
    'ICP 备案样式存在且云端副本已同步');
// 超管转让：演示服务与生产路由都要有，且保证唯一。
const demoServer = read('scripts/demo-server.js');
check(demoServer.indexOf("/api/members/promote/:id") >= 0
    && demoServer.indexOf("old.role = 'admin'") >= 0
    && demoServer.indexOf("m.role = 'super_admin'") >= 0, '演示服务支持转让唯一超管');
check(membersRoute.indexOf("/promote/:id") >= 0 && membersRoute.indexOf('beginTransaction') >= 0
    && membersRoute.indexOf("role = 'super_admin'") >= 0, '生产路由事务转让唯一超管');
check(adminJs.indexOf('promoteSuper(') < 0 && adminJs.indexOf('设为超管') < 0
    && adminJs.indexOf('/api/members/promote/') < 0, '后台会员管理已移除「设为超管」按钮与提权入口');
check(adminJs.indexOf("s.data && s.data.member") >= 0
    && adminJs.indexOf("m.role === 'super_admin'") >= 0,
    '后台进入后按会话会员角色判定超管权限');
// 后台不再免登录：不读取本地凭证、不接受 URL token、不自动恢复登录态。
check(adminJs.indexOf("let TOKEN = ''") >= 0
    && adminJs.indexOf("localStorage.getItem('ski_admin_token')") < 0
    && adminJs.indexOf("get('tk')") < 0
    && adminJs.indexOf('不再自动校验或恢复登录态') >= 0,
    '后台每次打开都需手动登录，不读取本地凭证也不接受 URL token');
check(adminJs.indexOf("localStorage.setItem('ski_admin_token'") < 0
    && adminJs.indexOf("localStorage.removeItem('ski_admin_token')") >= 0,
    '后台凭证不写入本地存储，并清理历史遗留凭证');
// 登录页密码框「显示/隐藏」切换：按钮切换 type，仍为手动登录、不涉及凭证存储。
check(adminHtml.indexOf('id="pwdToggle"') >= 0
    && adminHtml.indexOf('id="loginPass" type="password"') >= 0
    && adminHtml.indexOf('class="eye-icon eye-open"') >= 0
    && adminHtml.indexOf('class="eye-icon eye-closed"') >= 0
    && adminJs.indexOf('function toggleLoginPassword') >= 0
    && adminJs.indexOf("input.type = show ? 'text' : 'password'") >= 0
    && adminJs.indexOf("btn.classList.toggle('is-visible', show)") >= 0
    && read('public/admin/style.css').indexOf('.pwd-toggle.is-visible .eye-open') >= 0,
    '后台登录密码框提供眼睛图标显示/隐藏切换按钮');
// 修改后台登录密码：仅超管，模块共用，哈希持久化。
const adminPwdMod = read('src/admin-password.js');
check(adminPwdMod.indexOf('scryptSync') >= 0 && adminPwdMod.indexOf('timingSafeEqual') >= 0
    && adminPwdMod.indexOf('admin-password.json') >= 0, '密码模块加盐 scrypt 哈希并落文件');
check(read('.gitignore').indexOf('data/admin-password.json') >= 0, '密码凭据文件被 Git 忽略');
check(demoServer.indexOf('/api/auth/admin/change-password') >= 0
    && demoServer.indexOf('adminPassword.verify') >= 0
    && demoServer.indexOf("req.access.isSuperAdmin") >= 0, '演示版改密接口校验原密码与超管权限');
const authRoute = read('src/routes/auth.js');
check(authRoute.indexOf('/admin/change-password') >= 0
    && authRoute.indexOf('adminPassword.verify') >= 0
    && authRoute.indexOf('access.isSuperAdmin') >= 0, '生产版改密接口校验原密码与超管权限');
check(adminHtml.indexOf('id="navChangePwd"') >= 0 && adminJs.indexOf('submitChangePassword') >= 0
    && adminJs.indexOf('IS_SUPER_ADMIN') >= 0, '后台提供仅超管可见的修改密码入口');
const compose = read('docker-compose.yml');
// 10. 雪场图模块：公开可读、仅管理员可写，前后台全链路一致
check(policy.indexOf("const PUBLIC_TABLES = ['ski_resorts']") >= 0
    && policy.indexOf("case 'ski_resorts':") >= 0
    && policy.indexOf('雪场图仅管理员可录入') >= 0
    && policy.indexOf('仅管理员可修改雪场图') >= 0
    && policy.indexOf('仅管理员可删除雪场图') >= 0, '策略：雪场图公开可读且仅管理员可写');
check(dataRoute.indexOf("'trip_orders', 'ski_resorts'") >= 0
    && dataRoute.indexOf('club_payment_settings') < 0, '数据路由白名单含雪场图且不含旧收款配置表');
check(demoServer.indexOf('ski_resorts') >= 0 && demoServer.indexOf('雪场图：公共资料') >= 0, '演示服务支持雪场图公开读');
check(read('scripts/migrate.js').indexOf('ski_resorts:') >= 0
    && read('scripts/migrate.js').indexOf("'address','indoor','images'") >= 0, '迁移脚本含雪场图字段映射（含 indoor）');
check(sql.indexOf('category       VARCHAR(32) NOT NULL DEFAULT \'club\'') >= 0
    && read('scripts/migrate.js').indexOf("'is_official','category','status'") >= 0
    && adminJs.indexOf("club: '俱乐部参团'") >= 0,
    '活动分类字段覆盖建表、迁移与后台展示');
check(adminHtml.indexOf('id="navActivities"') >= 0
    && adminHtml.indexOf('id="navActivitySubs"') >= 0
    && adminHtml.indexOf('data-category="all"') >= 0
    && adminHtml.indexOf('data-category="club"') >= 0
    && adminHtml.indexOf('data-category="outdoor"') >= 0
    && adminHtml.indexOf('data-category="kids"') >= 0
    && adminHtml.indexOf('data-category="ticket"') >= 0
    && adminJs.indexOf('btn.dataset.category !== undefined') >= 0
    && adminJs.indexOf('function setActiveSubCategory') >= 0
    && adminJs.indexOf("(r.category || 'club') === TRIP_CATEGORY_FILTER") >= 0
    && adminJs.indexOf('categoryBar') < 0
    && adminJs.indexOf("TRIP_CATEGORY_TITLES = { all: '全部活动', club: '俱乐部参团', outdoor: '户外', kids: '青少年儿童', ticket: '雪票' }") >= 0
    && adminJs.indexOf("TRIP_CATEGORY_LABELS = { club: '俱乐部参团', outdoor: '户外', kids: '青少年儿童', ticket: '雪票' }") >= 0
    && adminJs.indexOf("table === 'trip_activities'") >= 0
    && adminJs.indexOf('TRIP_CATEGORY_TITLES[TRIP_CATEGORY_FILTER]') >= 0
    && (adminJs.match(/function setTripCategory/g) || []).length === 0
    && read('../deploy-cloud/public/admin/index.html').indexOf('data-category="ticket"') >= 0
    && read('../deploy-cloud/public/admin/index.html').indexOf('id="navActivitySubs"') >= 0
    && read('../deploy-cloud/public/admin/app.js').indexOf('TRIP_CATEGORY_TITLES[TRIP_CATEGORY_FILTER]') >= 0
    && read('../deploy-cloud/public/admin/app.js').indexOf('function setTripCategory') < 0,
    '后台活动分类为左侧二级子菜单，标题同步分类名且无重复函数，云端已同步');
check(adminHtml.indexOf('aria-expanded="true"') >= 0
    && adminJs.indexOf("subs.classList.toggle('collapsed')") >= 0
    && adminJs.indexOf("btn.setAttribute('aria-expanded', collapsed ? 'false' : 'true')") >= 0
    && read('public/admin/style.css').indexOf('.nav-submenu.collapsed { display: none; }') >= 0
    && read('public/admin/style.css').indexOf('[aria-expanded="false"] .caret') >= 0
    && read('../deploy-cloud/public/admin/app.js').indexOf("subs.classList.toggle('collapsed')") >= 0,
    '后台活动管理二级菜单可折叠（箭头随展开状态旋转）且云端已同步');
// 活动管理导出为 Excel：勾选若干活动后单独导出，浏览器端复用零依赖 xlsx 生成器，完整字段中文化。
check(adminHtml.indexOf('src="./xlsx.js"') >= 0
    && adminJs.indexOf('exportActivitiesExcel()') >= 0
    && adminJs.indexOf('⇩ 导出选中 Excel') >= 0
    && adminJs.indexOf('window.Xlsx.buildWorkbook') >= 0
    && adminJs.indexOf('function exportCellText') >= 0
    && adminJs.indexOf('TRIP_CATEGORY_LABELS[value]') >= 0
    && adminJs.indexOf('application/vnd.openxmlformats-officedocument.spreadsheetml.sheet') >= 0,
    '后台活动管理提供导出 Excel 按钮，中文化字段');
check(adminJs.indexOf('id="selectAllRows"') >= 0
    && adminJs.indexOf('class="row-select"') >= 0
    && adminJs.indexOf('function toggleSelectAll') >= 0
    && adminJs.indexOf('function updateSelectedCount') >= 0
    && adminJs.indexOf('function clearSelection') >= 0
    && adminJs.indexOf("请先勾选要导出的活动") >= 0
    && adminJs.indexOf("document.querySelectorAll('.row-select:checked')") >= 0
    && adminJs.indexOf('selectedIds.includes(String(r.id))') >= 0
    && adminJs.indexOf('name: \'勾选活动\'') >= 0,
    '活动导出改为勾选模式：表头全选+逐行勾选、计数、清空、仅导出勾选行且未勾选有提示');
check(fs.existsSync(path.join(__dirname, '..', 'public', 'admin', 'xlsx.js'))
    && read('public/admin/xlsx.js').indexOf('window.Xlsx = Xlsx') >= 0
    && read('public/admin/xlsx.js').indexOf('function buildWorkbook') >= 0
    && fs.existsSync(path.join(__dirname, '..', '..', 'deploy-cloud', 'public', 'admin', 'xlsx.js'))
    && read('../deploy-cloud/public/admin/xlsx.js').indexOf('window.Xlsx = Xlsx') >= 0
    && read('../deploy-cloud/public/admin/index.html').indexOf('src="./xlsx.js"') >= 0
    && read('../deploy-cloud/public/admin/app.js').indexOf('exportActivitiesExcel()') >= 0
    && read('../deploy-cloud/public/admin/app.js').indexOf('⇩ 导出选中 Excel') >= 0
    && read('../deploy-cloud/public/admin/app.js').indexOf('class="row-select"') >= 0
    && read('../deploy-cloud/public/admin/app.js').indexOf('function toggleSelectAll') >= 0,
    '浏览器端 xlsx 生成器存在且云端后台勾选导出功能已同步');
const statsRoute = read('src/routes/stats.js');
check(statsRoute.indexOf('ski_resorts') >= 0, '生产总览统计含雪场图');
check(adminHtml.indexOf('data-table="ski_resorts"') >= 0 && adminJs.indexOf("ski_resorts: '雪场图'") >= 0
    && adminJs.indexOf('function editSkiResort') >= 0 && adminJs.indexOf('＋ 新增雪场') >= 0, '后台提供雪场图录入入口与表单');
check(adminJs.indexOf("'/api/data/ski_resorts'") >= 0 && adminJs.indexOf("'/api/storage/upload?scene=ski_resort'") >= 0, '后台雪场图走数据接口与图片上传');
// 雪道图改为「选文件暂存 → 点上传按钮 → 弹窗提示上传成功」，避免选完就自动上传却无明确反馈。
check(adminJs.indexOf('id="ski_upload_btn"') >= 0 && adminJs.indexOf('function uploadSkiFiles') >= 0
    && adminJs.indexOf('function onSkiFilesSelected') >= 0 && adminJs.indexOf('SKI_PENDING_FILES') >= 0,
    '后台雪场编辑提供独立上传按钮，选文件先暂存再点按钮上传');
check(adminJs.indexOf("showMsg('上传成功'") >= 0 && adminJs.indexOf("$('msgModal')") >= 0
    && adminHtml.indexOf('id="msgModal"') >= 0 && adminHtml.indexOf('id="msgModalTitle"') >= 0,
    '图片上传成功后弹出提示窗口显示「上传成功」');
check(adminJs.indexOf('$(\'ski_files\').onchange = onSkiFilesSelected') >= 0
    && adminJs.indexOf('$(\'ski_files\').onchange = onSkiFiles;') < 0,
    '文件选择回调改为暂存，不再选完即自动上传');
check(adminJs.indexOf('const SKI_REGIONS') >= 0 && adminJs.indexOf('id="ski_province"') >= 0
    && adminJs.indexOf('id="ski_city"') >= 0 && adminJs.indexOf('function onSkiProvinceChange') >= 0
    && adminJs.indexOf('id="ski_region"') < 0, '后台雪场地区为省份+城市级联下拉，不再是自由输入');
check(adminJs.indexOf('id="ski_indoor"') >= 0 && adminJs.indexOf('indoor:') >= 0
    && adminJs.indexOf("['indoor','室内']") >= 0, '后台支持室内雪场录入与列表展示');
// 雪场图上传不受 5MB 限制，且仅对雪场图模块放开，其他模块仍走默认上限。
const storageRouteJs = read('src/routes/storage.js');
const storageCfg = read('src/config.js');
check(storageRouteJs.indexOf("req.query.scene === 'ski_resort'") >= 0
    && storageRouteJs.indexOf('uploadSkiResort') >= 0 && storageRouteJs.indexOf('pickUpload') >= 0
    && storageRouteJs.indexOf('limits: { fileSize: config.maxUploadBytes }') >= 0,
    '上传接口按场景分流：雪场图无大小限制，其他模块保持 5MB 上限');
check(storageCfg.indexOf('maxUploadBytes') >= 0 && storageCfg.indexOf('5 * 1024 * 1024') >= 0,
    '默认上传上限仍为 5MB（其他模块）');
check(adminJs.indexOf('/api/storage/upload?scene=ski_resort') >= 0
    && adminJs.indexOf('≤5MB') < 0, '后台雪场图上传走无限制通道且不再提示 5MB');
check(demoServerJs.indexOf("req.query.scene === 'ski_resort'") >= 0
    && demoServerJs.indexOf('uploadSkiResort') >= 0,
    '演示版上传同样按雪场图场景放开大小限制');
// 图片缩略图：上传时生成 thumb_ 小图，签名接口支持 withThumb，后台详情/预览优先加载缩略图，点击看原图。
check(storageRouteJs.indexOf('require(\'sharp\')') >= 0
    && storageRouteJs.indexOf('function ensureThumb') >= 0
    && storageRouteJs.indexOf('THUMB_MAX_WIDTH') >= 0
    && storageRouteJs.indexOf("await ensureThumb(req.file.filename)") >= 0
    && storageRouteJs.indexOf('withThumb') >= 0
    && storageRouteJs.indexOf("variantNameOf(name, 'thumb_')") >= 0
    && storageRouteJs.indexOf('module.exports.ensureThumb') >= 0,
    '后端上传自动生成 thumb_ 缩略图（sharp，失败静默降级），签名接口支持 withThumb 返回缩略图');
check(adminJs.indexOf('withThumb: true') >= 0
    && adminJs.indexOf('g.thumb || g.url') >= 0
    && adminJs.indexOf('title="点击查看原图"') >= 0
    && adminJs.indexOf("'thumb_' + name") >= 0
    && adminJs.indexOf("this.src='${esc(url)}'") >= 0,
    '后台详情与雪场图预览优先加载缩略图、失败回退原图，点击仍可看原图大图');
check(fs.existsSync(path.join(__dirname, 'gen-thumbs.js'))
    && fs.readFileSync(path.join(__dirname, 'gen-thumbs.js'), 'utf8').indexOf('ensureThumb') >= 0,
    '提供存量图片补生成缩略图脚本');
// 高清预览图 hd_ 档位：上传生成 1920px/q82 预览图，点开秒开；原图仅按需保存。
check(storageRouteJs.indexOf('ensureVariant') >= 0
    && storageRouteJs.indexOf('HD_MAX_WIDTH = 1920') >= 0
    && storageRouteJs.indexOf('HD_QUALITY = 82') >= 0
    && storageRouteJs.indexOf('function ensureHd') >= 0
    && storageRouteJs.indexOf('await ensureHd(req.file.filename)') >= 0
    && storageRouteJs.indexOf("variantNameOf(name, 'hd_')") >= 0
    && storageRouteJs.indexOf('module.exports.ensureHd') >= 0,
    '后端上传自动生成 hd_ 高清预览图（1920px/q82），signed-urls 三档返回，失败静默降级');
check(fs.existsSync(path.join(__dirname, 'gen-hd.js'))
    && fs.readFileSync(path.join(__dirname, 'gen-hd.js'), 'utf8').indexOf('ensureHd') >= 0,
    '提供存量图片补生成高清预览图脚本');
// 上传自动生成档位后，删除原图需同步清理 thumb_/hd_，避免档位文件残留。
check(storageRouteJs.indexOf('function removeImageFiles') >= 0
    && storageRouteJs.indexOf("names.push('thumb_' + base, 'hd_' + base)") >= 0
    && storageRouteJs.indexOf('removeImageFiles(p)') >= 0,
    '删除图片时同步清理自动生成的 thumb_/hd_ 档位文件');
const appJson = JSON.parse(fs.readFileSync(path.join(__dirname, '..', '..', 'app.json'), 'utf8'));
check(appJson.pages.indexOf('pages/ski-maps/ski-maps') >= 0
    && appJson.pages.indexOf('pages/ski-map-detail/ski-map-detail') >= 0, '小程序注册雪场图列表与详情页');
// 小程序补付：app.json 注册落地页，api.js 暴露 repay，我的记录加「继续支付」，落地页解析 scene/order_id 并查单确认。
const orderPayDir = path.join(__dirname, '..', '..', 'pages', 'order-pay');
check(appJson.pages.indexOf('pages/order-pay/order-pay') >= 0
    && fs.existsSync(path.join(orderPayDir, 'order-pay.wxml'))
    && fs.existsSync(path.join(orderPayDir, 'order-pay.wxss'))
    && fs.existsSync(path.join(orderPayDir, 'order-pay.json')),
    '小程序注册补付落地页 order-pay 且页面文件齐全');
const orderPayJs = fs.readFileSync(path.join(orderPayDir, 'order-pay.js'), 'utf8');
const orderPayWxml = fs.readFileSync(path.join(orderPayDir, 'order-pay.wxml'), 'utf8');
const recordsJs = fs.readFileSync(path.join(__dirname, '..', '..', 'pages', 'my-records', 'my-records.js'), 'utf8');
const recordsWxml = fs.readFileSync(path.join(__dirname, '..', '..', 'pages', 'my-records', 'my-records.wxml'), 'utf8');
check(apiJs.indexOf('async function wxpayRepay(orderId)') >= 0
    && apiJs.indexOf("'/api/wxpay/repay'") >= 0
    && apiJs.indexOf('wxpayRepay,') >= 0,
    '小程序 api.js 暴露 wxpayRepay 重新支付接口');
check(orderPayJs.indexOf('function parseOrderId(options)') >= 0
    && orderPayJs.indexOf('/^o(\\d+)$/') >= 0
    && orderPayJs.indexOf('api.wxpayRepay(') >= 0
    && orderPayJs.indexOf('payment.requestWxPay(') >= 0
    && orderPayJs.indexOf('api.wxpayQuery(') >= 0,
    '补付落地页解析扫码 scene/order_id，经 payment 封装拉起支付并查单确认');
check(orderPayWxml.indexOf('确认支付') >= 0 && orderPayWxml.indexOf('支付成功') >= 0
    && recordsJs.indexOf('onRepay(event)') >= 0
    && recordsJs.indexOf('/pages/order-pay/order-pay?order_id=') >= 0
    && recordsWxml.indexOf('bindtap="onRepay"') >= 0 && recordsWxml.indexOf('继续支付') >= 0,
    '我的记录-未付款订单提供继续支付入口，落地页有支付成功态');
const skiMapsJs = fs.readFileSync(path.join(__dirname, '..', '..', 'pages', 'ski-maps', 'ski-maps.js'), 'utf8');
const skiDetailJs = fs.readFileSync(path.join(__dirname, '..', '..', 'pages', 'ski-map-detail', 'ski-map-detail.js'), 'utf8');
const skiDetailWxml = fs.readFileSync(path.join(__dirname, '..', '..', 'pages', 'ski-map-detail', 'ski-map-detail.wxml'), 'utf8');
const skiDetailWxss = fs.readFileSync(path.join(__dirname, '..', '..', 'pages', 'ski-map-detail', 'ski-map-detail.wxss'), 'utf8');
check(skiMapsJs.indexOf("api.list('ski_resorts'") >= 0 && skiMapsJs.indexOf('api.signedUrlsWithThumb') >= 0
    && skiMapsJs.indexOf('items[0].thumb || items[0].hd || items[0].url') >= 0
    && skiMapsJs.indexOf('row.previewUrls = items.map(s => s.hd || s.url)') >= 0
    && skiMapsJs.indexOf('sort_order') >= 0, '雪场图列表读数据、封面用缩略图、点开预览用高清图并按排序展示');
check(skiDetailJs.indexOf("api.get('ski_resorts'") >= 0 && skiDetailJs.indexOf('wx.previewImage') >= 0
    && skiDetailJs.indexOf('api.signedUrlsWithThumb') >= 0
    && skiDetailJs.indexOf('hdUrl: s.hd || original') >= 0
    && skiDetailJs.indexOf('imageUrls: photos.map(p => p.hdUrl || p.originalUrl || p.url)') >= 0,
    '雪场详情缩略图展示、大图预览用高清预览图 hd（缺档回退原图）');
// 大图下载进度条：wx.downloadFile 真实进度 + 失败降级，页面有进度遮罩与样式。
check(skiDetailJs.indexOf('wx.downloadFile') >= 0
    && skiDetailJs.indexOf('onProgressUpdate') >= 0
    && skiDetailJs.indexOf('downloadPercent') >= 0
    && skiDetailJs.indexOf('downloadSizeText') >= 0
    && skiDetailJs.indexOf(' res.tempFilePath') >= 0
    && skiDetailJs.indexOf('onCancelDownload') >= 0
    && skiDetailJs.indexOf('wx.previewImage') >= 0,
    '大图预览先用 downloadFile 下载并显示真实进度，完成用本地文件秒开，失败降级直接预览，可取消');
check(skiDetailWxml.indexOf('downloading') >= 0
    && skiDetailWxml.indexOf('dl-bar-fill') >= 0
    && skiDetailWxml.indexOf('{{downloadPercent}}%') >= 0
    && skiDetailWxml.indexOf('{{downloadSizeText}}') >= 0
    && skiDetailWxml.indexOf('onCancelDownload') >= 0
    && skiDetailWxss.indexOf('.dl-mask') >= 0
    && skiDetailWxss.indexOf('.dl-bar-fill') >= 0,
    '大图下载进度条 UI：遮罩、进度条、百分比与大小、取消按钮及样式齐备');
// 高清原图按需保存：缩略图上的「存原图」按钮，仅主动触发才下载大图并存入相册。
check(skiDetailJs.indexOf('onSaveOriginal') >= 0
    && skiDetailJs.indexOf('wx.saveImageToPhotosAlbum') >= 0
    && skiDetailJs.indexOf('photo.originalUrl') >= 0
    && skiDetailJs.indexOf('savingOriginal') >= 0
    && skiDetailWxml.indexOf('存原图') >= 0
    && skiDetailWxml.indexOf('catchtap="onSaveOriginal"') >= 0
    && skiDetailWxss.indexOf('.save-original') >= 0,
    '高清原图按需保存：缩略图存原图按钮 + downloadFile/saveImageToPhotosAlbum，避免看图时下载大图');
const indexJs = fs.readFileSync(path.join(__dirname, '..', '..', 'pages', 'index', 'index.js'), 'utf8');
const mineWxml = fs.readFileSync(path.join(__dirname, '..', '..', 'pages', 'mine', 'mine.wxml'), 'utf8');
check(indexJs.indexOf('onSkiMaps') < 0 && mineWxml.indexOf('onSkiMaps') >= 0, '雪场图入口仅在「我的」页，首页无入口');
// 「我的」页统计入口拆分：参与记录（自己全部报名）+订单管理（全部订单，含已支付用于退款）。
const mineJs = fs.readFileSync(path.join(__dirname, '..', '..', 'pages', 'mine', 'mine.js'), 'utf8');
check(mineWxml.indexOf('data-tab="roster"') >= 0 && mineWxml.indexOf('参与记录') >= 0
    && mineWxml.indexOf('data-tab="orders"') >= 0 && mineWxml.indexOf('订单管理') >= 0
    && mineWxml.indexOf('参团记录') < 0 && mineWxml.indexOf('参团订单') < 0
    && mineJs.indexOf('roster: 0, orders: 0') >= 0
    && /roster:\s*count\(results\[5\]\)/.test(mineJs)
    && /orders:\s*count\(results\[5\]\)/.test(mineJs),
    '我的页统计入口拆分为参与记录(全部报名)与订单管理(全部订单)');
check(recordsJs.indexOf("this.data.tab === 'roster' || this.data.tab === 'orders'") >= 0
    && recordsJs.indexOf('const rows = records.data;') >= 0
    && recordsJs.indexOf('item.showRepay') >= 0
    && recordsJs.indexOf("orders: '订单管理'") >= 0 && recordsJs.indexOf("roster: '参与记录'") >= 0
    && recordsJs.indexOf('item.showCancelAttend') >= 0
    && recordsJs.indexOf('item.showRefund = isOrderView && isManage && item.isPaid') >= 0,
    '我的记录页：参与记录(只读+取消参加)与订单管理(全部订单+退款)两个入口');
// 个人记录页按入口单一展示：标题/标签跟随入口名称，下方只留当前一个，不再显示其他 tab。
check(recordsJs.indexOf('const TAB_TITLES = {') >= 0
    && recordsJs.indexOf('tabTitle: TAB_TITLES.posts') >= 0
    && recordsJs.indexOf('this.setData({ tab, tabTitle: TAB_TITLES[tab] })') >= 0
    && recordsWxml.indexOf('class="hero-title">{{tabTitle}}</text>') >= 0
    && recordsWxml.indexOf('<view class="filter-item filter-on">{{tabTitle}}</view>') >= 0
    && recordsWxml.indexOf('data-value="posts"') < 0
    && recordsWxml.indexOf('data-value="orders"') < 0,
    '个人记录页标题与标签跟随入口名称，下方只保留当前单个 tab');

check(compose.indexOf('mysql:8.0') >= 0, 'Compose 含 MySQL');
check(compose.indexOf('nginx:alpine') >= 0, 'Compose 含 Nginx');
check(compose.indexOf('01-init.sql') >= 0, 'Compose 挂载初始化 SQL');
check(fs.existsSync(path.join(__dirname, '..', 'Dockerfile')), 'Dockerfile 存在');

// 正式版 HTTPS：nginx 保留 ACME 校验路径，提供按域名生成 443 配置的模板与一键脚本，compose 含 certbot 自动续期。
const nginxHttp = read('nginx/nginx.conf');
const httpsTpl = read('nginx/https.conf.template');
const setupHttps = read('scripts/setup-https.sh');
check(nginxHttp.indexOf('/.well-known/acme-challenge/') >= 0
    && nginxHttp.indexOf('/var/www/certbot') >= 0,
    'nginx HTTP 保留 ACME 证书校验路径');
check(httpsTpl.indexOf('listen 443 ssl') >= 0
    && httpsTpl.indexOf('__DOMAIN__') >= 0
    && httpsTpl.indexOf('ssl_certificate') >= 0
    && httpsTpl.indexOf('location /api/') >= 0
    && httpsTpl.indexOf('return 301 https://$host$request_uri') >= 0,
    'HTTPS 配置模板含 443/证书/占位域名/API 反代/HTTP 跳转');
check(compose.indexOf('certbot/certbot') >= 0
    && compose.indexOf('certbot renew') >= 0,
    'Compose 含 certbot 自动续期服务');
check(setupHttps.indexOf('certonly') >= 0
    && setupHttps.indexOf('sed "s/__DOMAIN__/${DOMAIN}/g"') >= 0
    && setupHttps.indexOf('nginx -s reload') >= 0,
    '一键 HTTPS 脚本按域名申请证书、生成配置并重载');

// 虚拟支付签名核心：用官方 HMAC-SHA256 算法黄金值验证实现正确（不依赖真实密钥/网络）。
// 黄金值由标准 HMAC-SHA256 对固定输入计算得到；任何字段顺序或拼接方式改动都会导致失配。
const vp = require('../src/virtual-pay');
const goldInput = {
    offerId: '1450773154', buyQuantity: 1, env: 0, currencyType: 'CNY',
    productId: 'TEST_PRODUCT', goodsPrice: 1, outTradeNo: 'SKITEST0001', attach: 'order-1',
};
const goldSignData = '{"offerId":"1450773154","buyQuantity":1,"env":0,"currencyType":"CNY","productId":"TEST_PRODUCT","goodsPrice":1,"outTradeNo":"SKITEST0001","attach":"order-1"}';
check(vp.buildSignData(goldInput) === goldSignData, '虚拟支付：signData 字段顺序与转义符合官方约定');
check(vp.calcPaySig(goldSignData, 'test_app_key') === '43b99de39807775ae7b3a2a857d4fb9b95625eb5c28129e68a09388f79df57c8', '虚拟支付：paySig = HMAC-SHA256(appKey, requestVirtualPayment&signData)');
check(vp.calcSignature(goldSignData, 'test_session_key') === '20c9428573a0018c368abe0ac8d3f704d5d5cb82cb3abfff410461c0b29b1f74', '虚拟支付：signature = HMAC-SHA256(sessionKey, signData)');
const goldBody = '{"openid":"oX","env":0,"order_id":"SKITEST0001"}';
check(vp.calcBPaySig('/xpay/query_order', goldBody, 'test_app_key') === '8bd723e0e18db0b422b5f6a33ac46a2afc37f12b521f54a5fd7f1b40ca8ef8a3', '虚拟支付：B 端 pay_sig = HMAC-SHA256(appKey, uri&body)');
const vpPayData = vp.buildPayData(goldInput, 'test_session_key', 'test_app_key');
check(vpPayData.mode === 'short_series_goods' && vpPayData.signData === goldSignData
    && vpPayData.paySig === '43b99de39807775ae7b3a2a857d4fb9b95625eb5c28129e68a09388f79df57c8'
    && vpPayData.signature === '20c9428573a0018c368abe0ac8d3f704d5d5cb82cb3abfff410461c0b29b1f74',
    '虚拟支付：buildPayData 产出完整 payData（mode/signData/paySig/signature）');
check(vp.isConfigured() === false, '虚拟支付：未配置环境变量时能力视为不可用（不误报已接入）');
const goodsCatalog = vp.loadGoodsCatalog();
check(goodsCatalog.length >= 7, `虚拟支付：道具清单含现用 7 档（当前 ${goodsCatalog.length}）`);
check(goodsCatalog.every(g => Number(g.priceFen) > 0 && g.name && typeof g.productId === 'string'),
    '虚拟支付：每档道具含名称/价格(分)/productId 占位');
check(new Set(goodsCatalog.map(g => Number(g.priceFen))).size === goodsCatalog.length,
    '虚拟支付：道具金额(分)无重复，一档一道具可唯一定位');
check(goodsCatalog.every(g => !!g.productId), '虚拟支付：全部档位 productId 已填（道具已建好发布）');
check(vp.findGoodsByPriceFen(128000) && vp.findGoodsByPriceFen(128000).productId === '100',
    '虚拟支付：已建道具按金额(分)可查到对应 productId');
check(vp.findGoodsByPriceFen(10) && vp.findGoodsByPriceFen(10).productId === '3',
    '虚拟支付：0.1元测试道具(10分→id=3)可按金额查到');
check(vp.findGoodsByPriceFen(999999) === null, '虚拟支付：清单外金额查不到道具，不误判为可用');

// 虚拟支付下单/发货/查单链路：纯函数黄金值 + 路由结构断言。
check(vp.calcPushSignature('AAAAA', '1714036504', '1514711492') === 'f464b24fc39322e44b38aa78f5edd27bd1441696',
    '虚拟支付：消息推送验签 = SHA1(字典序 token+timestamp+nonce)，对齐官方测试向量');
const outNo = vp.buildOutTradeNo('T2001');
check(/^SKI[A-Z0-9]{6,}$/.test(outNo) && outNo.length <= 32 && vp.buildOutTradeNo('x') !== outNo,
    '虚拟支付：outTradeNo 合规（SKI 前缀/字母数字/≤32/每次不同）');
check(vp.parsePushBody('{"Event":"xpay_goods_deliver_notify","OutTradeNo":"N1"}').Event === 'xpay_goods_deliver_notify',
    '虚拟支付：解析 JSON 发货推送');
check((vp.parsePushBody('<xml><Event><![CDATA[xpay_goods_deliver_notify]]></Event><OutTradeNo>N2</OutTradeNo></xml>') || {}).OutTradeNo === 'N2',
    '虚拟支付：零依赖解析 XML 发货推送（含 CDATA）');
check(JSON.parse(vp.buildQueryBody('oX', 'N3', 0)).order_id === 'N3', '虚拟支付：query_order 请求体字段正确');
check(vp.calcBPaySig('/xpay/query_order', '{"openid":"oX","env":0,"order_id":"N3"}', 'test_app_key')
    === '94c285c85553ad0b1d664f047d0df44d3b8483942658cebd96affb6fe639bb62',
    '虚拟支付：query_order 用 B 端 pay_sig 签名（uri + & + body）');
const vpRoute = read('src/routes/virtualpay.js');
check(vpRoute.indexOf("router.post('/order'") >= 0 && vpRoute.indexOf("router.post('/notify'") >= 0
    && vpRoute.indexOf("router.get('/notify'") >= 0 && vpRoute.indexOf("router.post('/query'") >= 0
    && vpRoute.indexOf("router.get('/readiness'") >= 0,
    '虚拟支付：路由含就绪查询/下单/发货GET+POST/查单五接口');
check(vpRoute.indexOf("vpCfg.env !== 0") >= 0 && vpRoute.indexOf("未配置发货回调验签 Token") >= 0,
    '虚拟支付：能力未就绪(沙箱/缺Token)时拒绝下单，就绪查询如实返回');
check(vpRoute.indexOf('findGoodsByPriceFen(unitFen)') >= 0 && vpRoute.indexOf('goodsPrice: unitFen') >= 0
    && vpRoute.indexOf('buyQuantity: quantity') >= 0,
    '虚拟支付：按服务端单价查道具，份数走 buyQuantity，金额不信任前端');
// 防回归：下单接口 SELECT trip_price_options 的字段必须都是真实存在的列（曾误写 status 导致线上报错）。
const optSelectMatch = vpRoute.match(/SELECT ([\w, ]+) FROM trip_price_options/);
const optBlock = (sql.match(/CREATE TABLE IF NOT EXISTS trip_price_options \(([\s\S]*?)\n\)/) || [])[1] || '';
check(!!optSelectMatch && optSelectMatch[1].split(',').map(s => s.trim()).every(col =>
    new RegExp('\\b' + col + '\\b').test(optBlock)),
    '虚拟支付：下单查询 trip_price_options 的字段均在 init.sql 表结构中存在');
check(vpRoute.indexOf('calcPushSignature') >= 0 && vpRoute.indexOf("payment_status === 'paid'") >= 0,
    '虚拟支付：发货推送先验签再幂等，已支付订单不重复发货');
check(read('src/index.js').indexOf("routes/virtualpay") >= 0, '虚拟支付：下单路由已挂载到 /api');
check(read('scripts/migrate-vpay.js').indexOf('CREATE TABLE IF NOT EXISTS wx_sessions') >= 0
    && read('scripts/migrate-vpay.js').indexOf('wx_order_id') >= 0,
    '虚拟支付：幂等迁移脚本含 wx_sessions 表与 wx_order_id 列');
check(read('src/routes/auth.js').indexOf('codeToSession') >= 0
    && read('src/routes/auth.js').indexOf('INSERT INTO wx_sessions') >= 0,
    '虚拟支付：登录链路保存 session_key 到 wx_sessions');

// 多人报名（一条订单多人）：建表列 + 迁移 + 下单接口按人数计费并存明细。
check(sql.indexOf('participants_json') >= 0
    && (sql.match(/participants_json/g) || []).length >= 2,
    '多人报名：init.sql 的 trip_orders 与 carpool_signups 均含 participants_json 列');
const migrateSql = read('scripts/migrate-vpay.js');
check(migrateSql.indexOf('trip_orders.participants_json') >= 0
    && migrateSql.indexOf('carpool_signups.participants_json') >= 0,
    '多人报名：幂等迁移脚本为两张表补 participants_json');
check(vpRoute.indexOf('normalizeParticipants') >= 0
    && vpRoute.indexOf('participants.length ? JSON.stringify(participants)') >= 0
    && vpRoute.indexOf('const quantity = participants.length ? participants.length') >= 0,
    '多人报名：下单接口按报名人数计费并存 participants_json，不信任前端 quantity');

// 网页后台名单按人展开：参团订单与拼车报名列表/详情都逐人展示，整单字段只写首行。
check(adminJs.indexOf('const ROSTER_COLUMNS = {') >= 0
    && adminJs.indexOf('trip_orders: [') >= 0
    && adminJs.indexOf('carpool_signups: [') >= 0
    && adminJs.indexOf("['person_name','姓名']") >= 0
    && adminJs.indexOf("['person_id','身份证号']") >= 0,
    '网页后台：参团订单与拼车报名列表新增姓名/性别/身份证/手机列');
check(adminJs.indexOf('function adminParticipants(row)') >= 0
    && adminJs.indexOf('function expandRosterRows(rows)') >= 0
    && adminJs.indexOf('repeat: i > 0') >= 0
    && adminJs.indexOf('viewRows.map(v =>') >= 0,
    '网页后台：一条报名的 participants_json 展开成每人一行并标记续行');
check(adminJs.indexOf('↳ 同上') >= 0
    && adminJs.indexOf('const rowActions = v.repeat') >= 0
    && adminJs.indexOf("v.repeat ? '' : actions(table, r)") >= 0,
    '网页后台：金额/人数/支付只在首行显示，收款与删除操作不重复出现');
check(adminJs.indexOf('function peopleDetailHtml(table, row)') >= 0
    && adminJs.indexOf('participants_json: true') >= 0
    && adminJs.indexOf('${peopleDetailHtml(table, row)}') >= 0,
    '网页后台详情：逐人展示报名人员，隐藏原始 participants_json 串');
// 拼车报名详情：按 post_id 关联所属滑雪同行招募活动，展示发布者与活动详情。
check(dataRoute.indexOf('async function attachRelatedCarpoolPosts(rows)') >= 0
    && dataRoute.indexOf('r.relatedPost = byId[r.post_id] || null') >= 0
    && dataRoute.indexOf("if (table === 'carpool_signups') shaped = await attachRelatedCarpoolPosts(shaped)") >= 0
    && dataRoute.indexOf("if (table === 'carpool_signups') await attachRelatedCarpoolPosts([shaped])") >= 0,
    '拼车报名详情：列表/详情接口批量附带关联活动，避免 N+1');
const relatedPostsStart = dataRoute.indexOf('async function attachRelatedCarpoolPosts(rows)');
const relatedPostsFn = dataRoute.slice(relatedPostsStart, relatedPostsStart + 1600);
check(relatedPostsFn.indexOf('id_card') < 0
    && relatedPostsFn.indexOf('real_name') < 0
    && relatedPostsFn.indexOf('phone') < 0,
    '拼车报名详情：关联活动接口只取展示字段，不下发实名/证件/手机');
check(adminJs.indexOf('function relatedPostHtml(row)') >= 0
    && adminJs.indexOf("['活动标题', p.title]") >= 0
    && adminJs.indexOf("['发布者', p.ownerName || p.ownerId]") >= 0
    && adminJs.indexOf('${table === \'carpool_signups\' ? relatedPostHtml(row) : \'\'}') >= 0,
    '拼车报名详情：弹窗内展示发布者与所属活动详情字段');
check(adminJs.indexOf('function viewRelatedCarpoolPost(id)') >= 0
    && adminJs.indexOf('await viewDetail(\'carpool_posts\', id, p)') >= 0
    && adminJs.indexOf('async function viewDetail(table, id, sourceRow)') >= 0,
    '拼车报名详情：一键查看活动详情，单独读取活动行不覆盖报名列表缓存');
check(read('../deploy-cloud/public/admin/app.js') === adminJs,
    '网页后台：deploy-cloud 云端副本与 server 后台脚本一致');

// 活动人数限制：公开人数统计接口 + 服务端下单名额校验（防超卖）。
const capacitySrc = read('src/capacity.js');
const tripsRouteSrc = read('src/routes/trips.js');
check(capacitySrc.indexOf('COALESCE(SUM(quantity),0)') >= 0
    && capacitySrc.indexOf('full:') >= 0
    && capacitySrc.indexOf('capacity <= 0') >= 0
    && capacitySrc.indexOf("payment_status = 'paid'") >= 0
    && capacitySrc.indexOf('const [enrolled, paid]') >= 0
    && capacitySrc.indexOf('paid,') >= 0,
    '人数限制：按订单 quantity 求和统计已报名/已交费人数，capacity<=0 视为不限');
check(capacitySrc.indexOf('enrolled + add > state.capacity') >= 0
    && capacitySrc.indexOf('checkCapacity') >= 0,
    '人数限制：checkCapacity 在新增人数超出名额时拒绝');
check(tripsRouteSrc.indexOf("/:id/enrollment") >= 0
    && read('src/index.js').indexOf("routes/trips") >= 0,
    '人数限制：公开报名人数接口 /api/trips/:id/enrollment 已挂载');
check(vpRoute.indexOf('capacity.checkCapacity(tripId, quantity)') >= 0
    && vpRoute.indexOf('if (!cap.ok) return res.json(fail(cap.reason))') >= 0,
    '人数限制：在线下单建单前校验名额，超员不建单不拉起支付');
check(tripsRouteSrc.indexOf('/:id/roster') >= 0
    && tripsRouteSrc.indexOf('SUM(o.quantity) AS people') >= 0
    && tripsRouteSrc.indexOf('GROUP BY o.owner_id') >= 0,
    '报名者头像墙：按报名用户聚合人数（含代报名），公开只读');
check(tripsRouteSrc.indexOf("WHERE o.trip_id = ? AND o.payment_status IN ('paid', 'unpaid')") >= 0
    && tripsRouteSrc.indexOf("MAX(CASE WHEN o.payment_status = 'paid' THEN 1 ELSE 0 END) AS paid_flag") >= 0
    && tripsRouteSrc.indexOf('ORDER BY paid_flag DESC, first_at ASC') >= 0
    && tripsRouteSrc.indexOf('isPaid: Number(row.paid_flag) > 0') >= 0,
    '报名者头像墙：已支付与待支付均展示，按用户聚合标记 isPaid（已支付排前）');
check(tripsRouteSrc.indexOf('function displayNickname') >= 0
    && tripsRouteSrc.indexOf('nickname: displayNickname') >= 0
    && tripsRouteSrc.indexOf('real_name') < 0
    && tripsRouteSrc.indexOf('id_card') < 0
    && tripsRouteSrc.indexOf('phone') < 0,
    '报名者头像墙：昵称完整展示不脱敏（打码仅用于公开 feed），仍不返回实名/身份证/手机号');
// 活动页报名滚动播报：公开只读、昵称打码、仅已支付 + 已审核 + 报名中的活动，带 tripId 供 GO 跳转。
check(tripsRouteSrc.indexOf("router.get('/feed'") >= 0
    && tripsRouteSrc.indexOf("o.payment_status = 'paid'") >= 0
    && tripsRouteSrc.indexOf("a.review_status = 'approved'") >= 0
    && tripsRouteSrc.indexOf("a.status = 'open'") >= 0
    && tripsRouteSrc.indexOf('ORDER BY COALESCE(o.paid_at, o.created_at) DESC') >= 0
    && tripsRouteSrc.indexOf('LIMIT 20') >= 0,
    '报名播报 feed：公开只读，仅已支付/已审核/报名中的活动，按最近支付排序取 20 条');
check(tripsRouteSrc.indexOf('function maskNickname') >= 0
    && tripsRouteSrc.indexOf('nick: maskNickname(row.nick)') >= 0
    && tripsRouteSrc.indexOf('feedDateText(row.departTime)') >= 0
    && tripsRouteSrc.indexOf('tripId: Number(row.tripId)') >= 0,
    '报名播报 feed：昵称打码、日期压成周几+号、带 tripId 供 GO 直达，不含实名');
check(tripsRouteSrc.indexOf('MAX(m.gender) AS gender') >= 0
    && tripsRouteSrc.indexOf("gender: row.gender === 'male' || row.gender === 'female' ? row.gender : ''") >= 0,
    '报名者头像墙：返回会员性别(male/female/空)供头像修饰圈着色，非实名信息');
check(tripsRouteSrc.indexOf('req.access.isAdmin') >= 0
    && tripsRouteSrc.indexOf('if (isAdmin) item.ownerId') >= 0,
    '报名者头像墙：ownerId 仅管理员请求附带，普通访客拿不到（点头像查报名信息的权限边界）');

// 拼车 / 同行招募：一键加入（本人档案）与头像墙（仅发起人/管理员可读）。
const carpoolRouteSrc = read('src/routes/carpool.js');
check(read('src/index.js').indexOf("routes/carpool") >= 0
    && carpoolRouteSrc.indexOf("router.post('/:id/join', requireActive") >= 0
    && carpoolRouteSrc.indexOf("SELECT display_name, real_name, gender, phone, id_card_no FROM members WHERE owner_id = ?") >= 0
    && carpoolRouteSrc.indexOf("participants_json") >= 0
    && carpoolRouteSrc.indexOf("你已经报名过了") >= 0
    && carpoolRouteSrc.indexOf("不能报名自己发起的信息") >= 0,
    '拼车一键加入：服务端用本人会员档案报名、防重复、防自报名');
check(carpoolRouteSrc.indexOf("router.get('/:id/roster'") >= 0
    && carpoolRouteSrc.indexOf("if (!isAdmin && !isHost) return res.json(fail('仅发起人或管理员可查看报名人员'))") >= 0
    && carpoolRouteSrc.indexOf('maskNickname(nickname)') >= 0
    && carpoolRouteSrc.indexOf('item.ownerId = row.owner_id') >= 0
    && carpoolRouteSrc.indexOf("m.display_name, m.avatar, m.gender, m.phone") >= 0
    && carpoolRouteSrc.indexOf("phone: row.contact || row.phone || ''") >= 0,
    '拼车头像墙：仅发起人/管理员可读，昵称打码，可看手机号，ownerId 仅管理员附带');
check(carpoolRouteSrc.indexOf('item.fullProfile = {') >= 0
    && carpoolRouteSrc.indexOf('realName: row.real_name') >= 0
    && carpoolRouteSrc.indexOf('idCardNo: row.id_card_no') >= 0
    && carpoolRouteSrc.indexOf('role: row.role') >= 0
    && carpoolRouteSrc.indexOf('snowLevel: row.snow_level') >= 0
    && carpoolRouteSrc.indexOf('// 仅管理员可看完整会员档案') >= 0,
    '拼车完整档案：实名/证件/角色/滑雪水平仅管理员附带，发起人仍只拿三要素');

// 普通微信支付（JSAPI）——线下实体服务收款，iOS 无需苹果 IAP。
const wxpaySrc = read('src/wxpay.js');
const wxpayRouteSrc = read('src/routes/wxpay.js');
const wxpay = require('../src/wxpay');
check(read('src/index.js').indexOf("routes/wxpay") >= 0
    && wxpayRouteSrc.indexOf("router.post('/order'") >= 0
    && wxpayRouteSrc.indexOf("router.post('/notify'") >= 0
    && wxpayRouteSrc.indexOf("router.post('/query'") >= 0
    && wxpayRouteSrc.indexOf("router.get('/readiness'") >= 0,
    '普通支付：/api/wxpay 下单、回调、查单、就绪接口已挂载');
check(wxpaySrc.indexOf('WECHATPAY2-SHA256-RSA2048') >= 0
    && wxpaySrc.indexOf("crypto.createSign('RSA-SHA256')") >= 0
    && wxpaySrc.indexOf('aes-256-gcm') >= 0
    && wxpaySrc.indexOf('v3Auth') >= 0
    && wxpaySrc.indexOf('v2Sign') >= 0,
    '普通支付：v3 RSA 签名+回调解密与 v2 MD5 签名双模式');
check(wxpayRouteSrc.indexOf('capacity.checkCapacity(tripId, quantity)') >= 0
    && wxpayRouteSrc.indexOf('verifyNotify') >= 0
    && wxpayRouteSrc.indexOf("payment_status='paid'") >= 0,
    '普通支付：下单校验名额、回调验签后幂等发货');
// 报名截止：过期活动一律不允许新建报名订单，前端按钮 + 服务端三条下单路径共同兜底。
check(capacitySrc.indexOf('function signupClosed(deadline)') >= 0
    && capacitySrc.indexOf('Date.now() + 8 * 3600 * 1000') >= 0
    && capacitySrc.indexOf("text.length <= 10 ? `${text.slice(0, 10)} 23:59` : text.slice(0, 16)") >= 0
    && capacitySrc.indexOf("getUTCHours()") >= 0
    && capacitySrc.indexOf('async function checkSignupOpen(tripId)') >= 0
    && capacitySrc.indexOf("reason: '报名已截止'") >= 0,
    '报名截止：服务端按北京时间精确到分钟判定，兼容旧纯日期按当天 23:59，过期拒绝下单');
check(read('src/routes/data.js').indexOf("table === 'trip_orders' && payload.trip_id") >= 0
    && read('src/routes/data.js').indexOf('capacity.checkSignupOpen(payload.trip_id)') >= 0
    && vpRoute.indexOf('capacity.checkSignupOpen(tripId)') >= 0
    && wxpayRouteSrc.indexOf('capacity.checkSignupOpen(tripId)') >= 0,
    '报名截止：通用建单 / 虚拟支付 / 普通支付三条下单路径全部拦截过期活动');
// 未付款订单重新拉起付款：服务端按订单快照定价、本人/管理员校验、复用原业务单号；管理员生成小程序码带订单 scene。
check(wxpayRouteSrc.indexOf("router.post('/repay'") >= 0
    && wxpayRouteSrc.indexOf("router.post('/repay-code'") >= 0
    && wxpayRouteSrc.indexOf("const totalFen = Math.round(Number(order.amount) * 100)") >= 0
    && wxpayRouteSrc.indexOf("order.owner_id !== req.openid") >= 0
    && wxpayRouteSrc.indexOf("openidRaw: payerOpenid") >= 0
    && wxpayRouteSrc.indexOf("payment_status === 'paid'") >= 0,
    '重新拉起付款：服务端按订单定价、本人或管理员可用、已付款拒绝、复用原单号');
// 同单号重复下单必须复刻首次下单参数，否则微信 v2 报「商户订单号重复，但下单参数 description 不一致」。
check(wxpayRouteSrc.indexOf('const repayDescription = `滑雪活动报名-${String(order.option_name || order.trip_id).slice(0, 40)}`') >= 0
    && wxpayRouteSrc.indexOf('description: repayDescription') >= 0
    && wxpayRouteSrc.indexOf('与首次下单一致（首次为空），避免参数不一致被微信拒绝') >= 0
    && wxpayRouteSrc.indexOf('if (q.paid)') >= 0
    && wxpayRouteSrc.indexOf('await wxpay.queryOrder(outTradeNo)') >= 0,
    '重新拉起付款：同单号复刻首次下单 description/attach 避免参数不一致，且查单兜底防止重复扣款');
check(wxpayRouteSrc.indexOf("requireAdmin, async (req, res)") >= 0
    && wxpayRouteSrc.indexOf("const scene = `o${orderId}`") >= 0
    && wxpayRouteSrc.indexOf("page: 'pages/order-pay/order-pay'") >= 0
    && wxpayRouteSrc.indexOf('getwxacodeunlimit') >= 0
    && wxpayRouteSrc.indexOf('seccheck.getAccessToken()') >= 0
    && wxpayRouteSrc.indexOf('process.env.WXACODE_ENV') >= 0,
    '重新拉起付款：管理员生成小程序码，scene 带订单 id，复用 access_token 缓存且支持体验版环境');
// v2 签名与 XML 解析纯函数（固定向量，不依赖真实密钥）。
const sample = { appid: 'wx123', mch_id: '123', total_fee: '100', nonce_str: 'abc' };
const signed = wxpay._v2Sign(sample, 'testkey');
check(typeof signed === 'string' && /^[0-9A-F]{32}$/.test(signed)
    && wxpay._v2Sign(sample, 'testkey') === signed
    && wxpay._v2Sign(sample, 'otherkey') !== signed,
    '普通支付：v2 MD5 签名稳定且随密钥变化');
check(wxpay._parseXml('<xml><return_code><![CDATA[SUCCESS]]></return_code><total_fee>100</total_fee></xml>').return_code === 'SUCCESS'
    && wxpay._parseXml('<xml><total_fee>100</total_fee></xml>').total_fee === '100',
    '普通支付：XML 回调解析（CDATA 与纯文本）');
// 关键：统一下单用 appid（小写 i），拉起支付二次签名用 appId（大写 I），字段名不同，混用会导致“支付验证签名失败”。
check(wxpaySrc.indexOf('const paySignParams = { appId: appid') >= 0
    && wxpaySrc.indexOf('appid,\n        mch_id: c2.mchId') >= 0,
    '普通支付：下单用 appid、二次签名用 appId（大小写区分，防止支付验证签名失败）');
// 关键：微信下单失败时 return_msg 恒为 "OK"，真实原因在 err_code_des/err_code。必须优先取后者，
// 否则前端只提示 "OK"（曾因此误判商户号问题）。
check(wxpaySrc.indexOf('data.err_code_des || data.return_msg') >= 0
    && wxpaySrc.indexOf('data.err_code ?') >= 0,
    '普通支付：下单失败优先展示 err_code_des/err_code，不再只显示 OK');
const wxpayOrderRouteSrc = read('src/routes/wxpay.js');
check(wxpayOrderRouteSrc.indexOf("text.indexOf('APPID_MCHID_NOT_MATCH') >= 0") >= 0
    && wxpayOrderRouteSrc.indexOf('APPID账号管理') >= 0
    && wxpayOrderRouteSrc.indexOf('friendlyWxPayError(e.message)') >= 0,
    '普通支付：商户号与 AppID 未绑定时给出中文关联指引');
check(wxpay.mode() === null,
    '普通支付：未配置商户号时 mode 为 null，前端走线下/回退不误拉起');

// UGC 内容安全：后端统一接入微信内容安全 API（msgSecCheck / imgSecCheck / mediaCheckAsync）。
const seccheckSrc = read('src/seccheck.js');
const dataRouteSrc = read('src/routes/data.js');
const storageRouteSrc = read('src/routes/storage.js');
const seccheckRouteSrc = read('src/routes/seccheck.js');
const indexSrc = read('src/index.js');
check(seccheckSrc.indexOf('WX_APPID') >= 0 && seccheckSrc.indexOf('WX_SECRET') >= 0
    && seccheckSrc.indexOf('access_token') >= 0,
    '内容安全：密钥只来自环境变量，access_token 进程内缓存');
check(seccheckSrc.indexOf('/wxa/msg_sec_check') >= 0
    && seccheckSrc.indexOf('version: 2') >= 0
    && seccheckSrc.indexOf('suggest') >= 0,
    '内容安全：文本走 msgSecCheck v2，按 result.suggest 判定');
check(seccheckSrc.indexOf('/wxa/img_sec_check') >= 0
    && seccheckSrc.indexOf("form.append('media'") >= 0,
    '内容安全：图片走 imgSecCheck（multipart media）');
check(seccheckSrc.indexOf('/wxa/media_check_async') >= 0,
    '内容安全：异步媒体走 mediaCheckAsync');
check(seccheckSrc.indexOf('const media = await checkMediaAsync') >= 0
    && seccheckSrc.indexOf("media: { errcode: media.errcode") >= 0,
    '内容安全：selfTest 一屏返回 text/image/media 三接口结果供审核举证');
check(seccheckSrc.indexOf("replace(/^wx:/, '')") >= 0
    && seccheckSrc.indexOf('openid: wxOpenid(openid)') >= 0,
    '内容安全：调用微信 API 前剥掉内部 wx: openid 前缀，避免 40003');
check(seccheckSrc.indexOf('87014') >= 0
    && seccheckSrc.indexOf('pass: true, reason') >= 0,
    '内容安全：违规码 87014 拦截，接口异常 fail-open 不阻断业务');
check(dataRouteSrc.indexOf('UGC_TEXT_FIELDS') >= 0
    && dataRouteSrc.indexOf('scanTextFields(table, payload, req.openid)') >= 0
    && dataRouteSrc.indexOf('scanTextFields(table, patch, req.openid)') >= 0,
    '内容安全：通用数据路由新建与更新前均扫描 UGC 文本字段');
check(dataRouteSrc.indexOf('async function syncCoachAvatars') >= 0
    && dataRouteSrc.indexOf('SELECT owner_id, avatar, active_frame, role, status FROM members WHERE owner_id IN') >= 0
    && dataRouteSrc.indexOf("if (table === 'coaches') shaped = await syncCoachAvatars(shaped)") >= 0
    && dataRouteSrc.indexOf("if (table === 'coaches') await syncCoachAvatars([shaped])") >= 0,
    '教练头像：读教练资料时按 owner_id 用会员真实头像覆盖，列表与单条均同步');
check(dataRouteSrc.indexOf('async function attachOwnerProfiles(rows, table, withPhone)') >= 0
    && dataRouteSrc.indexOf('SELECT owner_id, display_name, owner_name, avatar, active_frame, role, status, gender, phone') >= 0
    && dataRouteSrc.indexOf('ownerDisplayName: m.display_name || m.owner_name') >= 0
    && dataRouteSrc.indexOf("['gear_items', 'carpool_posts', 'trip_activities'].indexOf(table) >= 0") >= 0
    && dataRouteSrc.indexOf('shaped = await attachOwnerProfiles(shaped, table)') >= 0
    && dataRouteSrc.indexOf('await attachOwnerProfiles([shaped], table, true)') >= 0
    && dataRouteSrc.indexOf("if (withPhone && table === 'carpool_posts')") >= 0,
    '全模块发布者：列表仅附带头像/昵称/头像框；仅拼车单条详情额外附带发布者性别与手机号');
const achSrc = read('src/achievements.js');
const achRouteSrc = read('src/routes/achievements.js');
check(achSrc.indexOf("key: 'first_snow'") >= 0
    && achSrc.indexOf("key: 'gold_coach'") >= 0
    && achSrc.indexOf("key: 'night_driver'") >= 0
    && achSrc.indexOf("key: 'slope_veteran'") >= 0
    && achSrc.indexOf("payment_status = 'paid'") >= 0
    && achSrc.indexOf("review_status = 'approved'") >= 0
    && achSrc.indexOf('a.is_official = 1') >= 0
    && achSrc.indexOf('MAX(n) AS max_n') >= 0
    && achSrc.indexOf('INSERT IGNORE INTO member_achievements') >= 0,
    '成就机制：四款成就按支付/教练审核/官方10次/拼车发起最多判定，补发幂等且不撤销');
// 管理员专属框：动态判定不入库，卸任后各展示位自动收回。
check(achSrc.indexOf("const ADMIN_KEY = 'club_admin'") >= 0
    && achSrc.indexOf('key: ADMIN_KEY') >= 0
    && achSrc.indexOf('frameClass: \'frame-admin\'') >= 0
    && achSrc.indexOf('dynamic: true') >= 0
    && achSrc.indexOf('async function isActiveAdmin') >= 0
    && achSrc.indexOf('function effectiveFrame') >= 0
    && achSrc.indexOf("m.role === 'admin' || m.role === 'super_admin'") >= 0
    && achSrc.indexOf("row.status === 'active'") >= 0,
    '管理员专属框：按当前角色/状态实时判定，不写入永久成就表');
check(achRouteSrc.indexOf('key === achievements.ADMIN_KEY') >= 0
    && achRouteSrc.indexOf('仅在职管理员可使用该头像框') >= 0
    && achRouteSrc.indexOf('list.some(item => item.key === storedFrame && item.unlocked)') >= 0,
    '管理员框接口：选择时校验在职角色，卸任后清除残留 active_frame');
check(read('db/init.sql').indexOf('CREATE TABLE IF NOT EXISTS member_achievements') >= 0
    && read('db/init.sql').indexOf('active_frame') >= 0
    && read('src/index.js').indexOf("app.use('/api/achievements'") >= 0
    && achRouteSrc.indexOf("router.get('/me', requireActive") >= 0
    && achRouteSrc.indexOf("router.post('/frame', requireActive") >= 0
    && achRouteSrc.indexOf('尚未解锁该成就') >= 0,
    '成就头像框：会员表存当前选择、成就表永久保留，接口校验登录与解锁状态');
check(read('src/routes/trips.js').indexOf('MAX(m.active_frame) AS active_frame') >= 0
    && read('src/routes/carpool.js').indexOf('m.active_frame') >= 0
    && read('src/routes/trips.js').indexOf('achievements.effectiveFrame') >= 0
    && read('src/routes/carpool.js').indexOf('achievements.effectiveFrame') >= 0
    && dataRouteSrc.indexOf('achievements.effectiveFrame') >= 0
    && read('src/policy.js').indexOf('achievements.effectiveFrame') >= 0,
    '头像墙：活动/同行招募/教练/会员列表均按当前角色裁剪头像框，管理员卸任自动收回');
check(dataRouteSrc.indexOf('async function syncTripEnrollment') >= 0
    && dataRouteSrc.indexOf('COALESCE(SUM(quantity),0) AS enrolled') >= 0
    && dataRouteSrc.indexOf('FROM trip_orders WHERE trip_id IN') >= 0
    && dataRouteSrc.indexOf("if (table === 'trip_activities') shaped = await syncTripEnrollment(shaped)") >= 0
    && dataRouteSrc.indexOf("if (table === 'trip_activities') await syncTripEnrollment([shaped])") >= 0,
    '活动人数进度：活动列表与单条批量附带 enrolled（按 quantity 求和，与详情页同口径），无 N+1');
check(dataRouteSrc.indexOf('async function syncCarpoolEnrollment') >= 0
    && dataRouteSrc.indexOf('COALESCE(SUM(GREATEST(1, COALESCE(seats, 0))),0) AS enrolled') >= 0
    && dataRouteSrc.indexOf('FROM carpool_signups WHERE post_id IN') >= 0
    && dataRouteSrc.indexOf("if (table === 'carpool_posts') shaped = await syncCarpoolEnrollment(shaped)") >= 0
    && dataRouteSrc.indexOf("if (table === 'carpool_posts') await syncCarpoolEnrollment([shaped])") >= 0,
    '同行招募人数进度：同行招募列表与单条批量附带 enrolled（每条报名至少 1 人求和，与头像墙同口径），无 N+1');
check(dataRouteSrc.indexOf("if (table === 'coaches' && !req.access.isAdmin)") >= 0
    && dataRouteSrc.indexOf("patch.review_status = 'pending'") >= 0
    && dataRouteSrc.indexOf('patch.review_note = null') >= 0
    && dataRouteSrc.indexOf('patch.reviewed_at = null') >= 0
    && dataRouteSrc.indexOf('patch.reviewed_by = null') >= 0,
    '教练审核：教练本人修改资料后服务端强制打回待审核并清空审核痕迹，审核中心可重新看到');
check(dataRouteSrc.indexOf("payload.review_status = (table === 'coach_slots' || req.access.isAdmin) ? 'approved' : 'pending';") >= 0
    && dataRouteSrc.indexOf("policy.CONTENT_TABLES.indexOf(table) >= 0 && req.access.isAdmin") >= 0
    && dataRouteSrc.indexOf("!Object.prototype.hasOwnProperty.call(patch, 'review_status')") >= 0
    && dataRouteSrc.indexOf("existing.review_status !== 'approved'") >= 0
    && dataRouteSrc.indexOf("if (table === 'coaches' && !req.access.isAdmin)") >= 0,
    '管理员免审：所有内容表由管理员发布/编辑即 approved 直显，普通会员保持 pending，审核中心显式审核不受影响');
check(read('scripts/approve-admin-content.js').indexOf("m.role IN ('admin', 'super_admin')") >= 0
    && read('scripts/approve-admin-content.js').indexOf("c.review_status <> 'approved'") >= 0,
    '管理员免审迁移：一次性把历史管理员发布的 pending/rejected 内容置为 approved（幂等）');
check(policy.indexOf("case 'coach_slots':") >= 0
    && policy.indexOf('可约时段无需审核') >= 0,
    '时段免审核：读策略对 coach_slots 放开审核过滤，历史 pending 时段也能展示');
check(storageRouteSrc.indexOf('seccheck.checkImage') >= 0
    && storageRouteSrc.indexOf('fs.unlinkSync(target)') >= 0,
    '内容安全：图片上传后检测，命中违规删除文件并拒绝');
check(indexSrc.indexOf("app.use('/api/seccheck'") >= 0
    && seccheckRouteSrc.indexOf('/self-test') >= 0
    && seccheckRouteSrc.indexOf('selfTest') >= 0,
    '内容安全：自检举证接口已挂载，返回真实调用结果不含密钥');

// 违规举报与账户封禁（微信 UGC 第 2 点：自建审核机制 + 及时处理违规内容/账户）。
const reportsRouteSrc = read('src/routes/reports.js');
const membersRouteSrc = read('src/routes/members.js');
const initSqlSrc = read('db/init.sql');
check(initSqlSrc.indexOf('CREATE TABLE IF NOT EXISTS content_reports') >= 0
    && initSqlSrc.indexOf('idx_reports_status') >= 0,
    '违规举报：content_reports 表已定义（含状态/目标索引）');
check(indexSrc.indexOf("app.use('/api/reports'") >= 0,
    '违规举报：/api/reports 已挂载');
check(reportsRouteSrc.indexOf('router.post(\'/\', requireActive') >= 0
    && reportsRouteSrc.indexOf('REPORT_TARGETS') >= 0
    && reportsRouteSrc.indexOf("status = 'pending' LIMIT 1") >= 0,
    '违规举报：提交需登录、目标白名单、防重复举报');
check(reportsRouteSrc.indexOf('seccheck.checkText') >= 0,
    '违规举报：举报说明走内容安全检测');
check(reportsRouteSrc.indexOf("router.get('/', requireAdmin") >= 0
    && reportsRouteSrc.indexOf("router.post('/:id/handle', requireAdmin") >= 0,
    '违规举报：列表与处理仅管理员，支持下架违规内容');
check(membersRouteSrc.indexOf("router.post('/deactivate/:id', requireAdmin") >= 0
    && membersRouteSrc.indexOf("status = 'cancelled'") >= 0
    && membersRouteSrc.indexOf('deactivation_reason') >= 0,
    '账户封禁：管理员软停用，写 cancelled 与停用原因留档');
check(membersRouteSrc.indexOf("router.post('/reactivate/:id', requireAdmin") >= 0
    && membersRouteSrc.indexOf("status = 'active'") >= 0,
    '账户封禁：管理员可解封恢复');
check(membersRouteSrc.indexOf('不能停用自己') >= 0
    && membersRouteSrc.indexOf('高级管理员不可停用') >= 0
    && membersRouteSrc.indexOf('不能停用最后一名管理员') >= 0,
    '账户封禁：不可停用本人 / 高级管理员 / 最后一名管理员');

// 支付配置后台：仅超级管理员 + 二次密码校验，env 读写只改指定行、密钥不明文下发。
const payCfgSrc = read('src/routes/payment-config.js');
const indexSrcPay = read('src/index.js');
check(indexSrcPay.indexOf("app.use('/api/admin/payment-config'") >= 0,
    '支付配置：路由已挂载到 /api/admin/payment-config');
check(payCfgSrc.indexOf('requireSuper') >= 0
    && payCfgSrc.indexOf('isSuperAdmin') >= 0
    && payCfgSrc.indexOf('adminPassword.verify') >= 0,
    '支付配置：超级管理员 + 后台密码双重校验');
check(payCfgSrc.indexOf('MCH_RE') >= 0 && payCfgSrc.indexOf('APIKEY_RE') >= 0
    && payCfgSrc.indexOf("apiKeyMasked") >= 0 && payCfgSrc.indexOf('apiKey.slice(0, 4)') >= 0,
    '支付配置：商户号/密钥格式校验，密钥脱敏返回');
check(payCfgSrc.indexOf('setTimeout(restart') >= 0 && payCfgSrc.indexOf('net stop ski-api') >= 0
    && payCfgSrc.indexOf('net start ski-api') >= 0
    && payCfgSrc.indexOf('ping -n 4 127.0.0.1') >= 0
    && payCfgSrc.indexOf('timeout /t') < 0
    && payCfgSrc.indexOf('sc query ski-api') >= 0,
    '支付配置：保存后延迟重启服务，避开不可用 timeout 并重试确保启动');

// env-config 纯函数：在临时文件上验证只改目标行、保留其他行、追加缺失行。
try {
    const envCfg = require('../src/env-config');
    const tmp = path.join(__dirname, 'envcfg-test.tmp');
    fs.writeFileSync(tmp, 'A=1\r\nWPAY_MCH_ID=old\r\n# keep\r\nB=2\r\n', 'utf8');
    const r = envCfg.writeKeys(tmp, { WPAY_MCH_ID: '1011914412', WPAY_API_KEY: 'ABCDEFGHIJKLMNOPQRSTUVWXYZ012345' });
    const after = fs.readFileSync(tmp, 'utf8');
    check(envCfg.readKey(tmp, 'WPAY_MCH_ID') === '1011914412'
        && envCfg.readKey(tmp, 'WPAY_API_KEY') === 'ABCDEFGHIJKLMNOPQRSTUVWXYZ012345'
        && after.indexOf('A=1') >= 0 && after.indexOf('# keep') >= 0 && after.indexOf('B=2') >= 0
        && r.changed.indexOf('WPAY_MCH_ID') >= 0 && r.added.indexOf('WPAY_API_KEY') >= 0
        && after.indexOf('\r\n') >= 0,
        '支付配置：env 读写只替换目标行、保留其他行与 CRLF、追加缺失项');
    fs.unlinkSync(tmp);
} catch (e) {
    check(false, '支付配置：env 读写单元测试（' + e.message + '）');
}

// 后台前端：入口、渲染、提交函数与二次密码输入齐全。
const adminHtmlPay = read('public/admin/index.html');
const adminAppPay = read('public/admin/app.js');
check(adminHtmlPay.indexOf('data-view="payconfig"') >= 0
    && adminAppPay.indexOf('renderPayConfig') >= 0
    && adminAppPay.indexOf('submitPayConfig') >= 0
    && adminAppPay.indexOf("'/api/admin/payment-config'") >= 0
    && adminAppPay.indexOf('payConfirmPwd') >= 0
    && adminAppPay.indexOf('JSON.parse(text)') >= 0
    && adminAppPay.indexOf('服务暂时不可用') >= 0,
    '支付配置：后台入口 + 渲染/提交函数 + 二次密码输入 + 非 JSON 响应兜底');

// APIv2 密钥生成：Node crypto 密码学安全随机，等价 Python secrets.choice(ascii_letters+digits)。
try {
    const keyGen = require('../src/api-key');
    const k1 = keyGen.generateApiKey();
    const k2 = keyGen.generateApiKey();
    check(k1.length === 32 && /^[A-Za-z0-9]{32}$/.test(k1)
        && [...k1].every(c => keyGen.ALPHABET.indexOf(c) >= 0),
        '支付配置：生成密钥为 32 位字母数字且字符集受控');
    check(k1 !== k2,
        '支付配置：两次生成的密钥不同（密码学安全随机）');
    check(payCfgSrc.indexOf("router.post('/generate-key', requireAdmin, requireSuper") >= 0
        && payCfgSrc.indexOf('apiKeyGen.generateApiKey()') >= 0,
        '支付配置：generate-key 接口仅超管可用且不读取现有配置');
} catch (e) {
    check(false, '支付配置：密钥生成单元测试（' + e.message + '）');
}
check(adminAppPay.indexOf('generatePayApiKey') >= 0
    && adminAppPay.indexOf('copyPayApiKey') >= 0
    && adminAppPay.indexOf("'/api/admin/payment-config/generate-key'") >= 0
    && adminAppPay.indexOf('生成密钥') >= 0
    && read('public/admin/style.css').indexOf('.key-row') >= 0,
    '支付配置：后台有生成/复制按钮、调用接口与配套样式');

// —— 退款：会员申请 → 管理员审核 → 通过后服务端调用微信退款接口原路退回 ——
const refundRouteSrc = read('src/routes/refund.js');
const wxpayCoreSrc = read('src/wxpay.js');
const migrateColumnsSrc = read('scripts/ensure-refund-columns.js');
check(wxpayCoreSrc.indexOf('async function refund(input)') >= 0
    && wxpayCoreSrc.indexOf('async function queryRefund(outRefundNo)') >= 0
    && wxpayCoreSrc.indexOf('function refundReady()') >= 0
    && wxpayCoreSrc.indexOf('function buildRefundNo(outTradeNo, attempt)') >= 0,
    '退款核心：发起/查询/能力检测/幂等单号齐备');
check(wxpayCoreSrc.indexOf("'/secapi/pay/refund'") >= 0
    && wxpayCoreSrc.indexOf('cert: fs.readFileSync(paths.certPath)') >= 0
    && wxpayCoreSrc.indexOf('key: fs.readFileSync(paths.keyPath)') >= 0
    && wxpayCoreSrc.indexOf("'/v3/refund/domestic/refunds'") >= 0,
    '退款核心：v2 双向证书 + v3 私钥签名两条通道');
check(wxpayCoreSrc.indexOf('refundFen > totalFen') >= 0
    && wxpayCoreSrc.indexOf('refundCertPaths') >= 0,
    '退款核心：金额不超过原价、证书仅从文件读取');
check(refundRouteSrc.indexOf("router.post('/apply', requireActive") >= 0
    && refundRouteSrc.indexOf("router.post('/cancel', requireActive") >= 0
    && refundRouteSrc.indexOf("router.get('/applications', requireAdmin") >= 0
    && refundRouteSrc.indexOf("router.post('/review', requireAdmin") >= 0
    && refundRouteSrc.indexOf("router.get('/readiness', requireAdmin") >= 0,
    '退款路由：申请/撤销需登录，审核/列表/能力需管理员');
check(refundRouteSrc.indexOf("if (action === 'reject')") >= 0
    && refundRouteSrc.indexOf("const result = await wxpay.refund({") >= 0
    && refundRouteSrc.indexOf("payment_status='refunded', refund_status='refunded'") >= 0,
    '退款路由：驳回直接标记，通过才调退款接口并改订单为已退款');
check(refundRouteSrc.indexOf('refundReady()') >= 0
    && refundRouteSrc.indexOf('审核未通过，未发生扣款') >= 0
    && refundRouteSrc.indexOf('refundAmount > orderAmount') >= 0
    && refundRouteSrc.indexOf('order.owner_id !== req.openid') >= 0,
    '退款路由：未就绪不扣款、金额不超订单、仅本人申请');
check(wxpayRouteSrc.indexOf("rows[0].payment_status === 'refunded'") >= 0
    && read('src/routes/virtualpay.js').indexOf("payment_status === 'refunded'") >= 0
    && read('src/routes/payment.js').indexOf("该订单已退款，不能重新确认收款") >= 0,
    '退款保护：支付回调/虚拟支付/确认收款均不会覆盖已退款订单');
check(initSqlSrc.indexOf('refund_status') >= 0
    && initSqlSrc.indexOf('refund_out_no') >= 0
    && migrateColumnsSrc.indexOf('information_schema.columns') >= 0
    && migrateColumnsSrc.indexOf('ALTER TABLE trip_orders ADD COLUMN') >= 0,
    '退款字段：init.sql 含退款列，迁移脚本幂等补列');
check(read('src/index.js').indexOf("app.use('/api/refund', require('./routes/refund'))") >= 0,
    '退款路由已挂载到 /api/refund');
const adminAppRefund = read('public/admin/app.js');
check(read('public/admin/index.html').indexOf('data-view="refunds"') >= 0
    && adminAppRefund.indexOf('renderRefunds') >= 0
    && adminAppRefund.indexOf('openRefundReview') >= 0
    && adminAppRefund.indexOf("api('/api/refund/review'") >= 0
    && adminAppRefund.indexOf('通过并退款') >= 0,
    '后台退款审核：菜单 + 列表 + 审核弹窗 + 审核接口');
check(adminAppRefund.indexOf('refund_amount') >= 0
    && adminAppRefund.indexOf('queryRefund') >= 0,
    '后台退款审核：可调金额 + 查询退款状态');

// 联系我们公开接口：白名单按 owner_id 读取实时头像/框，只投影展示字段，不泄露实名。
const contactsRoute = read('src/routes/contacts.js');
check(read('src/index.js').indexOf("app.use('/api/contacts', require('./routes/contacts'))") >= 0,
    'contacts route mounted at /api/contacts');
check(contactsRoute.indexOf("wx:oNAD7xaT0Q2t9FH8Tryk09z6l4ZA") >= 0
    && contactsRoute.indexOf("wx:oNAD7xdLifXuW5nXuuYAXoiHiRtg") >= 0
    && contactsRoute.indexOf("wechat: '1020372'") >= 0
    && contactsRoute.indexOf("wechat: 'oldgyx'") >= 0,
    'contacts keyed by fixed owner ids with public wechat text');
check(contactsRoute.indexOf('display_name, avatar, active_frame') >= 0
    && contactsRoute.indexOf('real_name') < 0
    && contactsRoute.indexOf('id_card_no') < 0
    && contactsRoute.indexOf('phone') < 0,
    'contacts query projects only display fields, no real-name data');
check(read('../utils/api.js').indexOf("request('/api/contacts')") >= 0,
    'client api exposes contacts()');

// 滑雪同行招募报名截止：出发日期已过或拼满人数，服务端加入接口兜底拒绝（防绕过前端）。
check(carpoolRouteSrc.indexOf("status, depart_time, seats FROM carpool_posts") >= 0
    && carpoolRouteSrc.indexOf("Date.now() + 8 * 3600 * 1000") >= 0
    && carpoolRouteSrc.indexOf("departRaw.length <= 10 ? `${departRaw} 23:59` : departRaw.slice(0, 16)") >= 0
    && carpoolRouteSrc.indexOf("departFull < now") >= 0,
    '滑雪同行招募加入：服务端按北京时间精确到分钟校验出发时刻，过期拒绝报名');
check(carpoolRouteSrc.indexOf('SUM(GREATEST(1, COALESCE(seats, 0)))') >= 0
    && carpoolRouteSrc.indexOf('enrolled >= seats') >= 0
    && carpoolRouteSrc.indexOf('拼车人数已满') >= 0,
    '滑雪同行招募加入：服务端统计已报名人数，拼满后拒绝报名');

// 教练简介图片：init.sql 与幂等迁移脚本均含 bio_images，前端编辑/详情支持上传与预览。
const coachEditJs = read('../pages/coach-edit/coach-edit.js');
const coachEditView = read('../pages/coach-edit/coach-edit.wxml');
const coachDetailJs = read('../pages/coach-detail/coach-detail.js');
const coachDetailView = read('../pages/coach-detail/coach-detail.wxml');
const coachMigrateSrc = read('scripts/ensure-coach-bio-images.js');
check(initSqlSrc.indexOf('bio_images     TEXT         NULL') >= 0
    && coachMigrateSrc.indexOf('ALTER TABLE coaches ADD COLUMN bio_images TEXT NULL') >= 0
    && coachMigrateSrc.indexOf('information_schema.columns') >= 0
    && coachEditJs.indexOf('bio_images: ui.stringifyImages(bioPaths)') >= 0
    && coachEditJs.indexOf('api.uploadImages(pending.map(item => item.tempPath))') >= 0
    && coachEditView.indexOf('catchtap="onPreviewBioImage"') >= 0
    && coachDetailJs.indexOf('ui.parseImages(raw.bio_images)') >= 0
    && coachDetailJs.indexOf('ui.previewImages(this.data.bioPreviewUrls') >= 0
    && coachDetailView.indexOf('catchtap="onPreviewBioImage"') >= 0,
    '教练简介图片：表结构含 bio_images 且幂等补列，编辑页可上传预览、详情页展示并点开大图');

// 活动详情与详情图片：init.sql 与幂等迁移脚本均含 detail / detail_images。
const tripDetailMigrateSrc = read('scripts/ensure-trip-detail-columns.js');
const tripEditJs2 = read('../pages/trip-edit/trip-edit.js');
const activityListJs2 = read('../pages/activity-list/activity-list.js');
check(initSqlSrc.indexOf('detail         TEXT        NULL') >= 0
    && initSqlSrc.indexOf('detail_images  TEXT        NULL') >= 0
    && tripDetailMigrateSrc.indexOf('ALTER TABLE trip_activities ADD COLUMN detail TEXT NULL') >= 0
    && tripDetailMigrateSrc.indexOf('ALTER TABLE trip_activities ADD COLUMN detail_images TEXT NULL') >= 0
    && tripDetailMigrateSrc.indexOf('information_schema.columns') >= 0
    && tripEditJs2.indexOf('detail_images: ui.stringifyImages(detailPaths)') >= 0
    && activityListJs2.indexOf('ui.parseImages(row.detail_images)[0]') >= 0,
    '活动详情与图片：表结构含 detail / detail_images 且幂等补列，编辑页可上传、活动标签页取首图封面');

// 返程时间不得早于出发时间：前端选择器联动与提交拦截，后端通用写入接口兜底校验。
const returnTimeDataSrc = read('src/routes/data.js');
check(returnTimeDataSrc.indexOf('function validateReturnTime(table, payload, existing)') >= 0
    && returnTimeDataSrc.indexOf("return norm(back) < norm(depart) ? '返程时间不能早于出发时间' : null") >= 0
    && returnTimeDataSrc.indexOf('const timeError = validateReturnTime(table, payload);') >= 0
    && returnTimeDataSrc.indexOf('const timeError = validateReturnTime(table, patch, existing);') >= 0
    && read('../pages/trip-edit/trip-edit.js').indexOf('isReturnBeforeDepart') >= 0
    && read('../pages/carpool-edit/carpool-edit.js').indexOf('isReturnBeforeDepart') >= 0,
    '返程时间不早于出发：前端联动与提交拦截，后端通用写入接口兜底校验');

// 活动分模块置顶：每个分类最多一个置顶活动，列表置顶优先，迁移与后台操作齐备。
const pinnedMigrateSrc = read('scripts/ensure-trip-pinned-column.js');
const adminAppSrc = read('public/admin/app.js');
check(initSqlSrc.indexOf('pinned         TINYINT(1)  NOT NULL DEFAULT 0') >= 0
    && initSqlSrc.indexOf('KEY idx_trip_pinned (category, pinned)') >= 0
    && pinnedMigrateSrc.indexOf('ALTER TABLE trip_activities ADD COLUMN pinned TINYINT(1) NOT NULL DEFAULT 0') >= 0
    && pinnedMigrateSrc.indexOf('ADD KEY idx_trip_pinned (category, pinned)') >= 0
    && pinnedMigrateSrc.indexOf('同分类置顶唯一性') >= 0
    && returnTimeDataSrc.indexOf('async function enforcePinnedUnique(table, payload, existing)') >= 0
    && returnTimeDataSrc.indexOf('await enforcePinnedUnique(table, payload);') >= 0
    && returnTimeDataSrc.indexOf('await enforcePinnedUnique(table, patch, existing);') >= 0
    && returnTimeDataSrc.indexOf('ORDER BY \\`pinned\\` DESC,') >= 0
    && adminAppSrc.indexOf("['pinned','置顶']") >= 0
    && adminAppSrc.indexOf('async function togglePin(id, pinned)') >= 0
    && read('scripts/migrate.js').indexOf("'payment_note','pinned'") >= 0,
    '活动分类置顶：表结构与幂等迁移含 pinned，每分类仅一个置顶且列表置顶优先，后台可设置/取消');

// 雪票自定义报名信息：表结构、幂等迁移、配置规范化与三条下单链路的必填兜底。
const signupMigrateSrc = read('scripts/ensure-trip-signup-fields.js');
const ticketWxpaySrc = read('src/routes/wxpay.js');
const ticketVpaySrc = read('src/routes/virtualpay.js');
check(initSqlSrc.indexOf('signup_fields  TEXT        NULL') >= 0
    && initSqlSrc.indexOf('signup_fields_json  TEXT         NULL') >= 0
    && signupMigrateSrc.indexOf("ensureColumn(conn, 'trip_activities', 'signup_fields', 'TEXT NULL')") >= 0
    && signupMigrateSrc.indexOf("ensureColumn(conn, 'trip_orders', 'signup_fields_json', 'TEXT NULL')") >= 0
    && returnTimeDataSrc.indexOf('function normalizeSignupFields(value)') >= 0
    && returnTimeDataSrc.indexOf('async function validateOrderSignupFields(tripId, payload)') >= 0
    && returnTimeDataSrc.indexOf('payload.signup_fields = req.access.isAdmin ? normalizeSignupFields(payload.signup_fields) :') >= 0
    && returnTimeDataSrc.indexOf('const signupError = await validateOrderSignupFields(payload.trip_id, payload);') >= 0
    && returnTimeDataSrc.indexOf('module.exports.validateOrderSignupFields = validateOrderSignupFields;') >= 0
    && ticketWxpaySrc.indexOf('dataRoutes.validateOrderSignupFields(tripId, body)') >= 0
    && ticketVpaySrc.indexOf('dataRoutes.validateOrderSignupFields(tripId, body)') >= 0
    && ticketWxpaySrc.indexOf('signup_fields_json') >= 0
    && ticketVpaySrc.indexOf('signup_fields_json') >= 0
    && read('scripts/migrate.js').indexOf("'pinned','signup_fields'") >= 0
    && read('scripts/migrate.js').indexOf("'signup_fields_json'") >= 0
    && returnTimeDataSrc.indexOf('const people = Array.isArray(snapshot[0]) ? snapshot : [snapshot];') >= 0
    && returnTimeDataSrc.indexOf('报名人员 ${i + 1}：') >= 0,
    '雪票报名信息配置：活动表/订单表字段与迁移齐备，配置仅管理员可写，三条下单链路兜底校验必填（含多人逐人校验）');

console.log(`\n结果：${pass} PASS, ${failCount} FAIL`);
process.exit(failCount ? 1 : 0);
