// 数据访问层：自建 Node.js 后端（Express + MySQL）。
// 对外函数签名与原云端版本完全一致，页面与组件无需改动。
// 归属字段 owner_id 由后端根据登录态注入，前端从不传递。
const { cloud, request, uploadFile } = require('./cloud');

// database 链式适配器：仅用于极少数仍使用旧链式语法的调用点。
const database = {
    from(table) {
        const base = `/api/data/${table}`;
        const encode = value => encodeURIComponent(JSON.stringify(value || {}));
        return {
            select() {
                const state = { filters: [], order: 'created_at', ascending: false, limit: 1000 };
                const exec = () => request(`${base}?options=${encode(state)}`).then(result => {
                    if (result.error) return result;
                    return { data: result.data || [], error: null };
                });
                exec.eq = (column, value) => { state.filters.push({ column, value, method: 'eq' }); return exec; };
                exec.in = (column, value) => { state.filters.push({ column, value, method: 'in' }); return exec; };
                exec.order = (column, options) => { state.order = column; state.ascending = !!(options && options.ascending); return exec; };
                exec.limit = n => { state.limit = n; return exec; };
                exec.maybeSingle = async () => {
                    state.limit = 1;
                    const result = await exec();
                    if (result.error) return result;
                    const rows = result.data || [];
                    return { data: rows.length ? rows[0] : null, error: null };
                };
                exec.then = (resolve, reject) => exec().then(resolve, reject);
                return exec;
            },
            insert(payload) {
                const exec = () => request(base, { method: 'POST', data: payload }).then(result => {
                    if (result.error) return result;
                    return { data: result.data ? [result.data] : [], error: null };
                });
                exec.select = () => exec();
                exec.then = (resolve, reject) => exec().then(resolve, reject);
                return exec;
            },
            update(patch) {
                let id = null;
                const exec = () => request(`${base}/${id}`, { method: 'PUT', data: patch }).then(result => {
                    if (result.error) return result;
                    return { data: result.data ? [result.data] : [], error: null };
                });
                exec.eq = (column, value) => { if (column === 'id') id = value; return exec; };
                exec.then = (resolve, reject) => exec().then(resolve, reject);
                return exec;
            },
            delete() {
                let id = null;
                const exec = () => request(`${base}/${id}`, { method: 'DELETE' }).then(result => {
                    if (result.error) return result;
                    return { data: [{ removed: 1 }], error: null };
                });
                exec.eq = (column, value) => { if (column === 'id') id = value; return exec; };
                exec.then = (resolve, reject) => exec().then(resolve, reject);
                return exec;
            },
        };
    },
};

function failure(message) {
    return { data: null, error: { message } };
}

// 返回裸 session 对象 { user, member, token } 或 null，与迁移前云端 SDK 契约一致。
// 所有页面（mine/coaches/coach-edit/member-edit）与 guard 都按 session.user.id 使用，
// 切勿直接返回 request 的 { data, error } 包装，否则 session.user 为 undefined 会导致页面卡在加载态。
async function getSession() {
    const result = await request('/api/auth/session');
    if (result.error || !result.data) return null;
    getApp().globalData.session = result.data;
    return result.data;
}

// 会员注册：首次登录后创建档案；每次调用都从后端重读，确保审核结果实时生效。
async function ensureMember() {
    const app = getApp();
    const session = await getSession();
    if (!session || !session.user) {
        app.globalData.member = null;
        return null;
    }
    const result = await request('/api/members/ensure', {
        method: 'POST',
        data: { name: session.user.name },
    });
    if (result.error) {
        app.globalData.member = null;
        return null;
    }
    app.globalData.member = result.data;
    return result.data;
}

async function reviewMember(id, status, note) {
    return request(`/api/members/review/${id}`, { method: 'POST', data: { status, note: note || null } });
}

async function submitForReview() {
    return updateMember({ status: 'pending' });
}

async function withdrawReview() {
    return updateMember({ status: 'draft' });
}

async function setMemberRole(id, role) {
    return request(`/api/members/role/${id}`, { method: 'POST', data: { role } });
}

async function deleteMember(id) {
    const result = await request(`/api/members/${id}`, { method: 'DELETE' });
    return result.error ? result : { data: { removed: result.data && result.data.removed }, error: null };
}

async function reviewContent(table, id, status, note) {
    return update(table, id, { review_status: status, review_note: note || null });
}

async function setOrderPaid(id, paid) {
    return request(`/api/payment/order/${id}/paid`, { method: 'POST', data: { paid } });
}

// 违规举报：提交举报 / 管理员查询与处理。
async function submitReport(payload) {
    return request('/api/reports', { method: 'POST', data: payload });
}

async function listReports(status) {
    return request(`/api/reports?status=${encodeURIComponent(status || 'pending')}`);
}

async function handleReport(id, decision, note, takeAction) {
    return request(`/api/reports/${id}/handle`, {
        method: 'POST',
        data: { decision, note: note || null, takeAction: !!takeAction },
    });
}

// 账户封禁 / 解封（管理员）。
async function deactivateMember(id, reason) {
    return request(`/api/members/deactivate/${id}`, { method: 'POST', data: { reason: reason || null } });
}

async function reactivateMember(id) {
    return request(`/api/members/reactivate/${id}`, { method: 'POST', data: {} });
}

// 虚拟支付：查询能力就绪、发起下单（返回 payData）、管理员兜底查单。
async function vpayReadiness() {
    return request('/api/virtualpay/readiness');
}

async function vpayOrder(payload) {
    return request('/api/virtualpay/order', { method: 'POST', data: payload });
}

async function vpayQuery(orderId) {
    return request('/api/virtualpay/query', { method: 'POST', data: { order_id: orderId } });
}

// 普通微信支付（JSAPI）：能力就绪、下单（返回 payParams）、兜底查单。
async function wxpayReadiness() {
    return request('/api/wxpay/readiness');
}

async function wxpayOrder(payload) {
    return request('/api/wxpay/order', { method: 'POST', data: payload });
}

async function wxpayQuery(orderId) {
    return request('/api/wxpay/query', { method: 'POST', data: { order_id: orderId } });
}

// 未付款订单重新拉起支付：服务端按订单快照重新下单，返回 payParams 供 payment 封装拉起收银台。
async function wxpayRepay(orderId) {
    return request('/api/wxpay/repay', { method: 'POST', data: { order_id: orderId } });
}

// 退款：会员申请/撤销，管理员审核通过后服务端调用微信退款接口原路退回。
async function refundApply(orderId, amount, reason) {
    return request('/api/refund/apply', { method: 'POST', data: { order_id: orderId, amount, reason } });
}

async function refundCancel(orderId) {
    return request('/api/refund/cancel', { method: 'POST', data: { order_id: orderId } });
}

async function refundMine(orderId) {
    return request(`/api/refund/mine?order_id=${orderId}`);
}

// 管理员退款审核：列表 / 审核（通过时执行退款、可调金额）/ 查询微信侧状态 / 退款能力就绪。
async function refundApplications(status) {
    const query = status ? `?status=${encodeURIComponent(status)}` : '';
    return request(`/api/refund/applications${query}`);
}

async function refundReview(orderId, action, refundAmount, note) {
    return request('/api/refund/review', {
        method: 'POST',
        data: { order_id: orderId, action, refund_amount: refundAmount, note: note || '' },
    });
}

async function refundQuery(orderId) {
    return request('/api/refund/query', { method: 'POST', data: { order_id: orderId } });
}

async function refundReadiness() {
    return request('/api/refund/readiness');
}

// 活动报名人数（公开，不含任何个人信息）：{capacity, enrolled, remaining, full, unlimited}。
async function tripEnrollment(tripId) {
    return request(`/api/trips/${tripId}/enrollment`);
}

// 报名者头像墙（公开，匿名）：{list:[{key,nickname,avatar,people}], totalPeople}。
async function tripRoster(tripId) {
    return request(`/api/trips/${tripId}/roster`);
}

// 活动页报名滚动播报（公开，匿名）：{list:[{tripId,nick,title,dateText,priceText}]}。
async function tripFeed() {
    return request('/api/trips/feed');
}

// 拼车 / 同行招募：一键加入（服务端用本人档案报名）与头像墙（仅发起人/管理员可读）。
async function carpoolJoin(postId) {
    return request(`/api/carpool/${postId}/join`, { method: 'POST' });
}

async function carpoolRoster(postId) {
    return request(`/api/carpool/${postId}/roster`);
}

async function updateMember(patch) {
    const result = await request('/api/members/me', { method: 'PATCH', data: patch });
    if (!result.error && result.data && getApp()) getApp().globalData.member = result.data;
    return result;
}

async function list(table, options) {
    const config = options || {};
    const state = {
        filters: config.filters || [],
        order: config.order || 'created_at',
        ascending: config.ascending === true,
        limit: config.limit || 100,
    };
    return request(`/api/data/${table}?options=${encodeURIComponent(JSON.stringify(state))}`);
}

async function get(table, id) {
    if (id === undefined || id === null || id === '') return failure('缺少记录 id');
    return request(`/api/data/${table}/${id}`);
}

async function create(table, payload) {
    return request(`/api/data/${table}`, { method: 'POST', data: payload });
}

async function update(table, id, patch) {
    if (id === undefined || id === null || id === '') return failure('缺少记录 id');
    return request(`/api/data/${table}/${id}`, { method: 'PUT', data: patch });
}

async function remove(table, id) {
    if (id === undefined || id === null || id === '') return failure('缺少记录 id');
    return request(`/api/data/${table}/${id}`, { method: 'DELETE' });
}

function signInWithWechat() {
    return new Promise(resolve => {
        wx.login({
            success: async ({ code }) => {
                try {
                    let appid = '';
                    try { appid = wx.getAccountInfoSync().miniProgram.appId; } catch (e) { /* ignore */ }
                    const result = await cloud.auth.signInWithWechat(code, appid);
                    if (result.error) return resolve(failure(result.error.message || '微信登录失败，请重试'));
                    getApp().setSession(result.data);
                    resolve({ data: result.data, error: null });
                } catch (error) {
                    resolve(failure('微信登录失败，请重试'));
                }
            },
            fail: error => resolve(failure((error && error.errMsg) || '微信登录不可用')),
        });
    });
}

async function signOut() {
    const result = await cloud.auth.signOut();
    getApp().resetSession();
    return result;
}

// 图片上传到自建后端，返回可持久保存的文件名。
async function uploadImages(tempPaths) {
    const saved = [];
    for (let index = 0; index < tempPaths.length; index += 1) {
        const result = await uploadFile(tempPaths[index]);
        if (result.error) return failure(result.error.message || '图片上传失败');
        saved.push(result.data);
    }
    return { data: saved, error: null };
}

async function uploadAvatar(tempPath) {
    const result = await uploadFile(tempPath);
    if (result.error) return failure(result.error.message || '头像上传失败');
    return { data: result.data, error: null };
}

async function removeImage(path) {
    if (!path) return { data: true, error: null };
    return request('/api/storage/remove', { method: 'DELETE', data: { path } });
}

async function signedUrls(paths) {
    if (!paths || paths.length === 0) return [];
    const result = await request('/api/storage/signed-urls', { method: 'POST', data: { paths } });
    if (result.error) return paths.map(() => '');
    return result.data || [];
}

// 返回 [{url, thumb, hd}]：url=原图，thumb=缩略图（列表/网格，宽度由服务端缩略图上限控制），
// hd=1920px 高清预览图（点开大图秒开）。档位缺失时为空串，调用方回退原图。
// 后端旧版若返回字符串数组或缺 hd 字段，这里统一归一，调用方无需分支。
async function signedUrlsWithThumb(paths) {
    if (!paths || paths.length === 0) return [];
    const result = await request('/api/storage/signed-urls', { method: 'POST', data: { paths, withThumb: true } });
    if (result.error) return paths.map(() => ({ url: '', thumb: '', hd: '' }));
    const data = result.data || [];
    return data.map(item => {
        if (typeof item === 'string') return { url: item, thumb: '', hd: '' };
        const v = item || {};
        return { url: v.url || '', thumb: v.thumb || '', hd: v.hd || '' };
    });
}

// 成就与头像框：进入资料页时同步并读取四款成就状态；选择框由服务端二次校验解锁。
async function achievements() {
    return request('/api/achievements/me');
}

async function setAchievementFrame(key) {
    return request('/api/achievements/frame', { method: 'POST', data: { key: key || '' } });
}

// 联系我们：公开读取俱乐部联系人的实时昵称/头像/头像框，只含展示字段。
async function contacts() {
    return request('/api/contacts');
}

module.exports = {
    cloud, database, getSession, ensureMember, updateMember,
    reviewMember, submitForReview, withdrawReview, setMemberRole, deleteMember,
    reviewContent, setOrderPaid,
    submitReport, listReports, handleReport, deactivateMember, reactivateMember,
    vpayReadiness, vpayOrder, vpayQuery, wxpayReadiness, wxpayOrder, wxpayQuery, wxpayRepay,
    refundApply, refundCancel, refundMine,
    refundApplications, refundReview, refundQuery, refundReadiness,
    tripEnrollment, tripRoster, tripFeed, carpoolJoin, carpoolRoster,
    list, get, create, update, remove,
    signInWithWechat, signOut, uploadImages, uploadAvatar, removeImage, signedUrls, signedUrlsWithThumb,
    achievements, setAchievementFrame, contacts,
};
