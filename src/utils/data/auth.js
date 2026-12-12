// 登录、会话与用户资料。
// 登录方式：微信登录（wx.login -> signInWithWechat）。校园邮箱验证码只用于「身份认证」，不是登录方式。
const { cloud, from, rpc, run, ok, fail, report } = require('./core');

const PROFILE_COLUMNS = 'id, owner_id, owner_name, avatar_url, bio, signature, role, school_id, edu_email, edu_verified, edu_verified_at, created_at';

function currentAppId() {
    try {
        return wx.getAccountInfoSync().miniProgram.appId;
    } catch (error) {
        return '';
    }
}

// 读取当前会话；无会话返回 data: null（不是错误）。
async function getSession() {
    try {
        const { data, error } = await cloud.auth.getSession();
        if (error) {
            return fail(error);
        }
        return ok(data || null);
    } catch (error) {
        return fail(error);
    }
}

// 微信登录：必须由用户点击触发。
function signInWithWechat() {
    return new Promise((resolve) => {
        wx.login({
            async success({ code }) {
                try {
                    const { data, error } = await cloud.auth.signInWithWechat(code, currentAppId());
                    if (error) {
                        resolve(fail(error));
                        return;
                    }
                    resolve(ok(data));
                } catch (error) {
                    console.error('[登录] 微信登录失败', JSON.stringify({
                        stage: 'wechat-login-handler',
                        message: error && error.message ? error.message : '微信登录失败，请重试',
                    }));
                    resolve(fail('微信登录失败，请重试'));
                }
            },
            fail(result) {
                console.error('[登录] wx.login 失败', JSON.stringify({
                    stage: 'wx.login',
                    message: result && result.errMsg ? result.errMsg : 'wx.login failed',
                }));
                resolve(fail('微信登录失败，请重试'));
            },
        });
    });
}

async function signOut() {
    try {
        const { error } = await cloud.auth.signOut();
        if (error) {
            return fail(error);
        }
        return ok(true);
    } catch (error) {
        return fail(error);
    }
}

// 读取本人资料；不存在时按当前会话创建一条（只有昵称头像可由客户端写入）。
async function ensureProfile() {
    const session = await getSession();
    if (session.error) {
        return session;
    }
    if (!session.data) {
        return ok(null);
    }
    const user = session.data.user || {};
    const existing = await run(() => from('profile').select(PROFILE_COLUMNS).eq('owner_id', user.id).maybeSingle());
    if (existing.error) {
        return existing;
    }
    if (existing.data) {
        return existing;
    }
    const created = await run(() => from('profile')
        .insert({ owner_id: user.id, owner_name: user.name || null, avatar_url: user.avatarUrl || null })
        .select(PROFILE_COLUMNS));
    if (created.error) {
        return created;
    }
    return ok(created.data && created.data[0] ? created.data[0] : null);
}

function getProfile() {
    return run(() => from('profile').select(PROFILE_COLUMNS).eq('owner_id', currentUserId()).maybeSingle());
}

function currentUserId() {
    const app = getApp();
    const session = app && app.globalData ? app.globalData.session : null;
    return session && session.user ? session.user.id : '';
}

// 资料只能通过数据库函数修改：客户端不能直接 UPDATE profile，
// 否则可能自己改 role / school_id / edu_verified。
// 传 undefined 表示「不修改」，传空串表示「清空」（数据库函数里 NULL = 不修改）。
function updateProfile(patch) {
    const params = {};
    const fields = [
        ['owner_name', 'p_owner_name'],
        ['avatar_url', 'p_avatar_url'],
        ['bio', 'p_bio'],
        ['signature', 'p_signature'],
    ];
    for (const [key, param] of fields) {
        if (patch[key] !== undefined) {
            params[param] = patch[key];
        }
    }
    if (Object.keys(params).length === 0) {
        return Promise.resolve(fail('没有可修改的内容'));
    }
    return rpc('update_my_profile', params);
}

// 演示用：系统里还没有开发者时，第一个调用的人成为开发者（之后只能由现有开发者授权）。
function bootstrapDeveloper() {
    return rpc('admin_bootstrap');
}

// 身份认证：邮箱验证码校验通过后写入凭证，再回到微信账号认领。
// 第 1 步在临时邮箱会话下调用，记录「该邮箱确实通过了验证码校验」。
function recordEduVerification(email, schoolId) {
    return rpc('record_edu_verification', { p_email: email, p_school_id: schoolId || null });
}

// 第 2 步回到微信账号后调用，把凭证绑定到本人资料。
function claimEduVerification(email) {
    return rpc('claim_edu_verification', { p_email: email });
}

// 发送邮箱验证码（平台发信）。verificationId 等状态由调用方保存。
async function sendEmailCode(email) {
    try {
        const { data, error } = await cloud.auth.sendOtp({ email });
        if (error) {
            return fail(mapOtpError(error));
        }
        return ok(data);
    } catch (error) {
        return fail(mapOtpError(error));
    }
}

// 校验邮箱验证码。成功后会切换到该邮箱账号的会话，调用方必须随后重新微信登录。
//
// 实测平台的两点行为，页面必须照着处理：
//   1) /v1/verification 的响应只有 verification_id 和 expires_in，**没有 is_user**，
//      所以 SDK 读到的 isExistingUser 恒为 false，verifyOtp 固定走「注册新账号」分支。
//      邮箱已经注册过时会失败，这里把它翻译成「换个邮箱」而不是抛原始错误。
//   2) 验证码错误时平台的 error_description 是英文 + Go 格式化串（含 %!(EXTRA ...)），
//      不能直接显示。
async function verifyEmailCode({ email, verificationId, isExistingUser, token }) {
    try {
        const { data, error } = await cloud.auth.verifyOtp({ email, verificationId, isExistingUser, token });
        if (error) {
            return fail(mapOtpError(error));
        }
        return ok(data);
    } catch (error) {
        return fail(mapOtpError(error));
    }
}

// 邮箱验证码相关的错误统一翻成人话。原始错误只进控制台。
function mapOtpError(error) {
    report('邮箱验证码', error);
    const raw = String((error && (error.message || (error.error && error.error.message))) || '');
    const code = String((error && (error.code || (error.error && error.error.code))) || '').toLowerCase();
    const status = Number((error && error.status) || 0);

    if (status === 429 || code.indexOf('resource_exhausted') >= 0 || /per minute|too many/i.test(raw)) {
        return '发送太频繁了，请等一分钟再试';
    }
    if (/verification code does not match|invalid.*code|code.*expired/i.test(raw)) {
        return '验证码不正确或已过期，请重新输入';
    }
    if (/already.*exist|user.*exist|email.*registered/i.test(raw)) {
        return '这个邮箱已经注册过，请换一个校园邮箱';
    }
    if (/malformed jwt|invalid.*token|verification_id.*required/i.test(raw)) {
        return '验证码不正确或已过期，请重新输入';
    }
    if (status === 0 || /request failed|network/i.test(raw)) {
        return '网络异常，请检查网络后重试';
    }
    return '验证码校验失败，请稍后重试';
}

module.exports = {
    getSession,
    signInWithWechat,
    signOut,
    ensureProfile,
    getProfile,
    updateProfile,
    bootstrapDeveloper,
    currentUserId,
    sendEmailCode,
    verifyEmailCode,
    recordEduVerification,
    claimEduVerification,
};
