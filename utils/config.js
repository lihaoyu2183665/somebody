// 后端服务地址集中配置。
// 三端（小程序 / 一体化服务 / 网页后台）共用同一个服务，地址只在这里维护一处。
//
// ● 本地联调：指向本机一体化服务，手机与电脑需在同一局域网。
//   - 一键启动：server/ 目录执行 `npm run demo`
//   - 换电脑/网络时，把下面的 IP 改成新的本机 IPv4。
//
// ● 云端临时（当前）：发布到公网 HTTPS 地址，外网用户也能登录。
//   - 发布平台的链接需要带 sharecode 访问凭证，云端的 request 会自动带上该请求头。
//   - 微信开发者工具需勾选「不校验合法域名」（project.config.json 已设 urlCheck:false）。
//
// ● 正式部署：改成已备案的 HTTPS 域名，urlCheck 改回 true，
//   并在微信公众平台配置 request 合法域名，届时把 CLOUD_SHARE_CODE 置空即可。

// 设为 true 走云端临时地址；改回 false 恢复本地局域网联调。
const USE_CLOUD = true;

const LOCAL_API_BASE_URL = 'http://192.168.1.38:3001';
const CLOUD_API_BASE_URL = 'https://ski-club-api.app.workbuddy.host';
// 云端链接的访问凭证，作为 X-Share-Code 请求头随每次请求发送。
const CLOUD_SHARE_CODE = 'UJHA7PK27E';

const API_BASE_URL = USE_CLOUD ? CLOUD_API_BASE_URL : LOCAL_API_BASE_URL;

module.exports = { API_BASE_URL, USE_CLOUD, CLOUD_SHARE_CODE };
