const express = require('express');
const path = require('path');
// 生产入口同样自动读取 server/.env，确保 WX_APPID / WX_SECRET 等配置生效。
require('dotenv').config({ path: path.join(__dirname, '..', '.env') });
const config = require('./config');
const { attachAccess } = require('./auth');

const app = express();

// 支付回调需用原始报文体验签：在 json 解析前先以纯文本捕获（v2 XML / v3 JSON 通吃）。
app.use('/api/wxpay/notify', express.text({ type: '*/*', limit: '1mb' }), (req, res, next) => {
    req.rawBody = typeof req.body === 'string' ? req.body : '';
    next();
});
app.use(express.json({ limit: '2mb', verify: (req, res, buf) => { req.rawBody = buf.toString('utf8'); } }));
app.use(express.urlencoded({ extended: true }));

// 所有 /api 请求都先解析登录态与会员档案（替代 RLS 的身份上下文）。
app.use('/api', attachAccess);

app.use('/api/auth', require('./routes/auth'));
app.use('/api/members', require('./routes/members'));
app.use('/api/data', require('./routes/data'));
app.use('/api/payment', require('./routes/payment'));
app.use('/api/virtualpay', require('./routes/virtualpay'));
app.use('/api/wxpay', require('./routes/wxpay'));
app.use('/api/refund', require('./routes/refund'));
app.use('/api/trips', require('./routes/trips'));
app.use('/api/carpool', require('./routes/carpool'));
app.use('/api/storage', require('./routes/storage'));
app.use('/api/stats', require('./routes/stats'));
app.use('/api/seccheck', require('./routes/seccheck'));
app.use('/api/reports', require('./routes/reports'));
app.use('/api/achievements', require('./routes/achievements'));
app.use('/api/contacts', require('./routes/contacts'));
app.use('/api/admin/payment-config', require('./routes/payment-config'));

app.get('/api/health', (req, res) => res.json({ ok: true, time: new Date().toISOString() }));

// 上传的静态图片。
app.use('/uploads', express.static(config.uploadDir));

// 网页：根路径为公开首页「雪狸小站」；维护后台整体在 public/admin/ 下，通过 /admin/ 访问。
const publicDir = path.join(__dirname, '..', 'public');
app.use(express.static(publicDir));
app.get('/admin', (req, res) => res.redirect(301, '/admin/'));
app.get('/admin/', (req, res) => res.sendFile(path.join(publicDir, 'admin', 'index.html')));

// 统一错误处理。
app.use((err, req, res, next) => {
    console.error('[server error]', err && err.message);
    if (res.headersSent) return next(err);
    res.status(500).json({ data: null, error: { message: (err && err.message) || '服务器错误' } });
});

if (require.main === module) {
    app.listen(config.port, () => {
        console.log(`滑雪俱乐部后端已启动：http://localhost:${config.port}`);
        console.log('  微信登录    : ' + (process.env.WX_APPID && process.env.WX_SECRET
            ? '官方 code2session（已配置 AppID/Secret）'
            : '兼容模式（未配置密钥）'));
    });
}

module.exports = app;
