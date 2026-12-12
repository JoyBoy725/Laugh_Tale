// 图片上传与访问地址解析。
// 存储只对已登录用户开放；帖子图片放在 shared/ 下，所有登录用户可读。
// 二进制直传通道由 utils/cloud-binary-upload.js 提供（SDK 小程序适配层不接受非字符串 body）。
const { cloud } = require('../cloud');
const { ok, fail, report } = require('./core');
const { currentUserId } = require('./auth');

const MAX_SIZE = 5 * 1024 * 1024;
const SIGNED_TTL = 3600;

function extensionOf(path) {
    const match = /\.([a-zA-Z0-9]+)$/.exec(path || '');
    return match ? match[1].toLowerCase() : 'jpg';
}

function contentTypeOf(ext) {
    if (ext === 'png') return 'image/png';
    if (ext === 'webp') return 'image/webp';
    if (ext === 'gif') return 'image/gif';
    return 'image/jpeg';
}

function randomName(ext) {
    const stamp = Date.now().toString(36);
    const rand = Math.random().toString(36).slice(2, 10);
    return `${stamp}${rand}.${ext}`;
}

// 选择图片（相册或拍照），返回临时文件列表。
function chooseImages(count) {
    return new Promise((resolve) => {
        wx.chooseImage({
            count: Math.max(1, Math.min(9, count || 9)),
            sizeType: ['compressed'],
            sourceType: ['album', 'camera'],
            success(result) {
                resolve(ok(result.tempFiles || []));
            },
            fail(result) {
                if (result && result.errMsg && result.errMsg.indexOf('cancel') >= 0) {
                    resolve(ok([]));
                    return;
                }
                resolve(fail('选择图片失败，请重试'));
            },
        });
    });
}

function readFile(path) {
    return new Promise((resolve, reject) => {
        wx.getFileSystemManager().readFile({
            filePath: path,
            success(result) {
                resolve(result.data);
            },
            fail(error) {
                reject(error);
            },
        });
    });
}

// 统一走一遍上传。失败时只给用户一句能懂的话，原始错误进控制台。
async function putObject(path, tempFilePath, ext, purpose) {
    let body;
    try {
        body = await readFile(tempFilePath);
    } catch (error) {
        report('读取本地图片失败', error);
        return fail('图片已失效，请重新选择');
    }
    if (!body || !body.byteLength) {
        return fail('图片是空的，请重新选择');
    }
    try {
        const result = await cloud.storage.upload(path, body, {
            contentType: contentTypeOf(ext),
            upsert: false,
            metadata: { purpose },
        });
        if (result && result.error) {
            report('上传失败', result.error);
            // 401/403 是登录态问题，其余按网络或服务异常处理。
            const status = result.error.status || result.error.statusCode;
            if (status === 401 || status === 403) {
                return fail('登录已过期，请重新登录后再试');
            }
            return fail('上传失败，请稍后重试');
        }
        return ok(path);
    } catch (error) {
        report('上传异常', error);
        return fail('上传失败，请检查网络后重试');
    }
}

// 上传一张临时图片，返回存储路径（不是 URL）。
async function uploadImage(tempFile) {
    const uid = currentUserId();
    if (!uid) {
        return fail('请先登录');
    }
    const tempFilePath = tempFile && tempFile.tempFilePath;
    if (!tempFilePath) {
        return fail('没有选择图片');
    }
    const size = tempFile.size || 0;
    if (size > MAX_SIZE) {
        return fail('单张图片不能超过 5MB');
    }
    const ext = extensionOf(tempFilePath);
    return putObject(cloud.storage.sharedPath(uid, `posts/${randomName(ext)}`), tempFilePath, ext, 'post-image');
}

// 上传头像临时文件，返回存储路径（不是 URL）。
// 临时文件由页面上的 <button open-type="chooseAvatar"> 提供，微信只在那里返回可用头像。
async function uploadAvatar(tempFilePath) {
    const uid = currentUserId();
    if (!uid) {
        return fail('请先登录');
    }
    if (!tempFilePath) {
        return fail('没有选择头像');
    }
    const ext = extensionOf(tempFilePath);
    return putObject(cloud.storage.sharedPath(uid, `avatars/${randomName(ext)}`), tempFilePath, ext, 'avatar');
}

// 把存储路径数组换成可访问的签名地址。失败时保留空串，由页面显示占位。
async function resolveImages(paths) {
    if (!Array.isArray(paths) || paths.length === 0) {
        return ok([]);
    }
    try {
        const result = await cloud.storage.createSignedUrls(paths, SIGNED_TTL);
        if (result && result.error) {
            return ok(paths.map(() => ''));
        }
        const items = (result && result.data) || [];
        return ok(paths.map((path, index) => {
            const item = items[index];
            if (!item) return '';
            return item.signedUrl || item.url || '';
        }));
    } catch (error) {
        return ok(paths.map(() => ''));
    }
}

// 单个头像路径 -> 签名地址。已是 http 地址或为空时原样返回。
async function resolveAvatar(value) {
    if (!value || /^https?:\/\//.test(value)) {
        return ok(value || '');
    }
    const result = await resolveImages([value]);
    if (result.error) {
        return ok('');
    }
    return ok((result.data && result.data[0]) || '');
}

module.exports = { chooseImages, uploadImage, uploadAvatar, resolveImages, resolveAvatar, MAX_SIZE };
