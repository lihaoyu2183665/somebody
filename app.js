const { cloud } = require('./utils/cloud');

// 体验版/开发版会自动打开调试模式：
// 微信对体验版强制校验 request 合法域名，而临时云端域名不在合法域名白名单里，
// 请求会在 wx.request 阶段直接失败并提示“网络异常”。打开调试模式可跳过该校验。
// 正式版（release）不自动开启，避免线上出现 vConsole 调试浮窗。
function autoEnableDebugForTrial() {
    try {
        const info = typeof wx.getAccountInfoSync === 'function' ? wx.getAccountInfoSync() : null;
        const env = info && info.miniProgram && info.miniProgram.envVersion;
        if ((env === 'trial' || env === 'develop') && typeof wx.setEnableDebug === 'function') {
            wx.setEnableDebug({ enableDebug: true });
        }
    } catch (e) { /* 低版本基础库不支持时静默忽略 */ }
}

App({
    globalData: {
        session: null,
        member: null,
    },

    onLaunch() {
        autoEnableDebugForTrial();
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
