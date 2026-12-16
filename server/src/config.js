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
    // 普通微信支付（JSAPI）——线下实体服务收款，iOS 也走普通收银台，不受苹果 IAP 限制。
    // 支持 v3（RSA，需 APIv3 密钥 + 商户证书序列号 + 商户私钥文件）与 v2（MD5/HMAC，仅需 32 位 API 密钥）。
    // 两者都配置时优先 v3；敏感值只走环境变量与服务器私钥文件，不入库不进 Git。
    wxPay: {
        mchId: process.env.WPAY_MCH_ID || '',
        apiKey: process.env.WPAY_API_KEY || '',        // v2：商户平台设置的 32 位 API 密钥
        apiV3Key: process.env.WPAY_API_V3_KEY || '',   // v3：APIv3 密钥（32 位）
        certSerial: process.env.WPAY_CERT_SERIAL || '',// v3：商户证书序列号
        privateKeyPath: process.env.WPAY_PRIVATE_KEY_PATH || '', // v3：商户私钥 apiclient_key.pem 绝对路径
        notifyUrl: process.env.WPAY_NOTIFY_URL || '',
    },
};
