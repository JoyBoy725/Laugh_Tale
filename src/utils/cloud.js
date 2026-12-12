// 全工程唯一的云服务客户端实例。数据库 / 认证 / 存储 / 模型调用都复用它。
const { createMiniProgramWorkBuddyCloud } = require('@tencent-ai/workbuddy-cloud-sdk/miniprogram');
const { createDiagnosticWx } = require('./workbuddy-cloud-diagnostics');
const { installBinaryUpload } = require('./cloud-binary-upload');
const publicConfig = require('./public-config');

const diagnosticWx = createDiagnosticWx(wx);

const cloud = createMiniProgramWorkBuddyCloud({
    endpoint: publicConfig.endpoint,
    publishableKey: publicConfig.publishableKey,
    workBuddyOAuthClientId: publicConfig.workBuddyOAuthClientId,
    wx: diagnosticWx,
});

// SDK 的小程序适配层不接受二进制 body，这里只给存储客户端补一条直传通道。
// 装不上时保持原样：上传会继续失败，但数据库、认证、模型调用不受影响。
if (!installBinaryUpload(cloud, diagnosticWx)) {
    console.error('[云服务] 二进制上传补丁未安装，头像和图片将无法上传');
}

module.exports = { cloud };
