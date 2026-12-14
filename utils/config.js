// 后端服务地址集中配置。
// 三端（小程序 / 一体化服务 / 网页后台）共用同一个服务，地址只在这里维护一处。
//
// ● 正式部署（当前）：已备案 HTTPS 域名 www.xueliski.top。
//   - 该域名已在微信公众平台登记为 request 合法域名，urlCheck 改回 true。
//   - 鉴权走标准 Authorization: Bearer，无需 sharecode / 自定义令牌头。
//
// ● 本地联调：把 USE_CLOUD 改为 false，指向本机一体化服务，手机与电脑需在同一局域网。
//   - 一键启动：server/ 目录执行 `npm run demo`
//   - 换电脑/网络时，把下面的 IP 改成新的本机 IPv4。

// 设为 true 走线上正式域名；改回 false 恢复本地局域网联调。
const USE_CLOUD = true;

const LOCAL_API_BASE_URL = 'http://192.168.1.38:3001';
const CLOUD_API_BASE_URL = 'https://www.xueliski.top';

// 正式域名无需访问凭证，留空。
const CLOUD_SHARE_CODE = '';

const API_BASE_URL = USE_CLOUD ? CLOUD_API_BASE_URL : LOCAL_API_BASE_URL;

module.exports = { API_BASE_URL, USE_CLOUD, CLOUD_SHARE_CODE };
