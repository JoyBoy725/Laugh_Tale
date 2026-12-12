// 二进制上传补丁。
//
// 问题：SDK 的小程序适配层 createMiniProgramFetch 只接受字符串 body，
// 而 storage.upload / uploadToSignedUrl 传的是 ArrayBuffer（文档也这么写），
// 于是在适配层被直接拒绝：
//   createMiniProgramFetch: 暂不支持非字符串 body（ArrayBuffer/FormData 待补）
// 头像和帖子图片都走这条路径，所以二进制上传全线不可用。SDK 已是最新版本，升级解决不了。
//
// 做法：只替换「存储客户端」自己的 fetch —— 遇到二进制 body 时改用 wx.request 直传
// （wx.request 的 data 官方支持 ArrayBuffer），其余请求原样交给 SDK。
// 数据库、认证、模型调用完全不受影响；路径拼接、缓存头、metadata 编码仍由 SDK 负责。
//
// 认证头：存储客户端的 fetch 外面还包着一层负责补发布密钥和 Bearer 的包装，
// 走二进制分支时那一层不会执行，所以这里手动补上，逻辑与 SDK 保持一致。
const { MiniProgramHeaders } = require('@tencent-ai/workbuddy-cloud-sdk/miniprogram');

const ACCESS_KEY_HEADER = 'x-wb-webapp-access-key';

function plainHeaders(headers) {
    if (!headers) {
        return {};
    }
    if (typeof headers.toPlainObject === 'function') {
        return headers.toPlainObject();
    }
    if (typeof headers.forEach === 'function') {
        const result = {};
        headers.forEach((value, key) => {
            result[key] = value;
        });
        return result;
    }
    return Object.assign({}, headers);
}

function hasHeader(headers, name) {
    const target = name.toLowerCase();
    return Object.keys(headers).some((key) => key.toLowerCase() === target);
}

// 与 SDK 内部 buildResponse 的形状保持一致：_handleRequest 只用到 ok / status / json / text。
function buildResponse(status, headers, bodyText) {
    return {
        status,
        statusText: '',
        ok: status >= 200 && status < 300,
        headers: new MiniProgramHeaders(headers || {}),
        body: null,
        text: () => Promise.resolve(bodyText),
        json: () => new Promise((resolve, reject) => {
            try {
                resolve(JSON.parse(bodyText));
            } catch (error) {
                reject(error);
            }
        }),
        blob: () => Promise.reject(new Error('小程序环境不支持 blob')),
        arrayBuffer: () => Promise.reject(new Error('小程序环境不支持 arrayBuffer')),
    };
}

function requestBinary(wxInstance, url, init) {
    return new Promise((resolve, reject) => {
        const task = wxInstance.request({
            url,
            method: (init.method || 'GET').toUpperCase(),
            header: plainHeaders(init.headers),
            data: init.body,
            responseType: 'text',
            success(result) {
                const text = typeof result.data === 'string' ? result.data : JSON.stringify(result.data);
                resolve(buildResponse(result.statusCode, result.header, text));
            },
            fail(result) {
                reject(new Error(`wx.request failed: ${result && result.errMsg ? result.errMsg : 'unknown'}`));
            },
        });
        const signal = init.signal;
        if (signal && typeof signal.addEventListener === 'function') {
            signal.addEventListener('abort', () => {
                if (task && typeof task.abort === 'function') {
                    task.abort();
                }
                const error = new Error('The operation was aborted.');
                error.name = 'AbortError';
                reject(error);
            }, { once: true });
        }
    });
}

function isBinaryBody(body) {
    return body !== undefined && body !== null && typeof body !== 'string';
}

// 返回是否安装成功；失败时上传会继续报原来的错，不影响其他功能。
function installBinaryUpload(cloud, wxInstance) {
    const fileApi = cloud && cloud.storage ? cloud.storage.fileApi : null;
    if (!fileApi || typeof fileApi.fetch !== 'function' || !wxInstance || typeof wxInstance.request !== 'function') {
        return false;
    }
    const original = fileApi.fetch;
    fileApi.fetch = async function patchedStorageFetch(url, init) {
        if (!init || !isBinaryBody(init.body)) {
            return original.call(this, url, init);
        }
        const headers = plainHeaders(init.headers);
        if (!hasHeader(headers, ACCESS_KEY_HEADER) && cloud.config && cloud.config.publishableKey) {
            headers[ACCESS_KEY_HEADER] = cloud.config.publishableKey;
        }
        if (!hasHeader(headers, 'authorization') && cloud.auth && typeof cloud.auth.getAccessToken === 'function') {
            const token = await cloud.auth.getAccessToken();
            if (token) {
                headers.Authorization = `Bearer ${token}`;
            }
        }
        return requestBinary(wxInstance, url, Object.assign({}, init, { headers }));
    };
    return true;
}

module.exports = { installBinaryUpload };
