// ⚠️【已脱敏】公开仓库版本不包含真实凭据，替换成自己的云服务凭据才能连上数据库。
//
// 这三个值由云服务开通后自动返回，是唯一可信来源。
// 不要手写、猜测或从别处推导；重新开通云服务后需要整体替换本文件。
//
//   endpoint                —— 云服务分配的 API 域名，形如 https://xxx.app.workbuddy.host
//   publishableKey          —— 发布密钥，形如 wbpk_xxx
//   workBuddyOAuthClientId  —— OAuth 客户端 ID，形如 cb_xxx
//
// 不替换的后果：数据库 / 认证 / 存储 / 模型调用全部失败（小程序启动后会一直停在登录页）。
module.exports = {
    endpoint: 'https://<你的云服务域名>',
    publishableKey: '<YOUR_PUBLISHABLE_KEY>',
    workBuddyOAuthClientId: '<YOUR_OAUTH_CLIENT_ID>',
};
