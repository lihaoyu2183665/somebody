#!/usr/bin/env bash
# 正式版 HTTPS 一键配置：申请 Let's Encrypt 证书并按域名生成 nginx 配置。
# 用法：在 server/ 目录执行  ./scripts/setup-https.sh api.example.com you@example.com
# 前置条件：域名 A 记录已解析到本机、80/443 端口已放行、证书申请时 nginx(HTTP) 正在运行。
set -euo pipefail

DOMAIN="${1:-}"
EMAIL="${2:-}"

if [ -z "$DOMAIN" ]; then
  echo "用法: ./scripts/setup-https.sh <域名> <邮箱>"
  echo "示例: ./scripts/setup-https.sh api.example.com admin@example.com"
  exit 1
fi
if [ -z "$EMAIL" ]; then
  echo "请提供邮箱用于 Let's Encrypt 证书到期提醒。"
  exit 1
fi

cd "$(dirname "$0")/.."

echo "==> 1/3 申请证书（webroot 校验，需域名已解析且 80 可访问）"
docker compose run --rm --entrypoint certbot certbot certonly \
  --webroot -w /var/www/certbot \
  -d "$DOMAIN" \
  --email "$EMAIL" \
  --agree-tos --no-eff-email \
  --rsa-key-size 2048

echo "==> 2/3 按域名 $DOMAIN 生成 nginx HTTPS 配置"
sed "s/__DOMAIN__/${DOMAIN}/g" nginx/https.conf.template > nginx/default.conf
echo "已生成 nginx/default.conf"

echo "==> 3/3 改用 HTTPS 配置并重载 nginx"
# compose 默认挂载 nginx.conf；改为挂载生成的 default.conf 后重载。
cp nginx/nginx.conf nginx/nginx.http.conf.bak
cp nginx/default.conf nginx/nginx.conf
docker compose exec nginx nginx -s reload

echo "完成：https://${DOMAIN} 已启用。请把小程序 utils/config.js 的 API_BASE_URL 改为 https://${DOMAIN}。"
