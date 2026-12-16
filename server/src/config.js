const path = require('path');

module.exports = {
    port: Number(process.env.PORT || 3001),
    jwtSecret: process.env.JWT_SECRET || 'ski-club-dev-secret-change-me',
    jwtExpiresIn: process.env.JWT_EXPIRES_IN || '30d',
    db: {
        host: process.env.DB_HOST || '127.0.0.1',
        port: Number(process.env.DB_PORT || 3306),
        user: process.env.DB_USER || 'ski',
        password: process.env.DB_PASSWORD || 'ski_secret_change_me',
        database: process.env.DB_NAME || 'ski_club',
        waitForConnections: true,
        connectionLimit: 10,
        queueLimit: 0,
        charset: 'utf8mb4',
    },
    // 公开基础地址：用于生成图片访问 URL。小程序与网页在同一域下由 Nginx 反代。
    publicBaseUrl: process.env.PUBLIC_BASE_URL || '',
    uploadDir: process.env.UPLOAD_DIR || path.join(__dirname, '..', 'uploads'),
    maxUploadBytes: Number(process.env.MAX_UPLOAD_BYTES || 5 * 1024 * 1024),
    // 微信小程序虚拟支付（道具直购）。全部来自环境变量，敏感值不入库、不写死在代码里。
    // 道具价格单位「分」，需与 MP 后台道具价格一致；未配置时支付能力视为不可用。
    virtualPay: {
        offerId: process.env.VPAY_OFFER_ID || '',
        appKey: process.env.VPAY_APP_KEY || '',
        productId: process.env.VPAY_PRODUCT_ID || '',
        goodsPrice: Number(process.env.VPAY_GOODS_PRICE || 0),
        env: process.env.VPAY_ENV === 'sandbox' ? 1 : 0,
        // 消息推送验签 Token（MP 后台「开发管理 → 消息推送」里自填，与发货回调 URL 配套）。
        pushToken: process.env.VPAY_PUSH_TOKEN || '',
        // 发货回调对外地址（仅用于返回给前端展示/日志，不参与签名）。
        notifyUrl: process.env.VPAY_NOTIFY_URL || '',
    },
};
