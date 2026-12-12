// 身份认证：校园邮箱验证码。
// 两步走（数据库层强制）：
//   1) 在「邮箱验证码会话」下调用 record_edu_verification，证明这个邮箱确实通过了校验；
//   2) 退出邮箱会话、重新微信登录后调用 claim_edu_verification，把凭证绑定到本人资料。
// 认证不是登录方式，登录始终是微信账号。
const { auth, school } = require('../../utils/data');
const { formatDateTime } = require('../../utils/format');

const RESEND_SECONDS = 60;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function matchSchool(item, keyword) {
    if (!keyword) {
        return true;
    }
    const key = keyword.toLowerCase();
    return (item.name || '').toLowerCase().indexOf(key) >= 0
        || (item.short_name || '').toLowerCase().indexOf(key) >= 0
        || (item.city || '').toLowerCase().indexOf(key) >= 0;
}

Page({
    data: {
        loading: true,
        profile: null,
        verified: false,
        eduEmail: '',
        verifiedAtText: '',
        schoolName: '',
        schools: [],
        schoolId: null,
        email: '',
        code: '',
        step: 'input', // input | code
        sending: false,
        submitting: false,
        countdown: 0,
        error: '',
        // 学校选择弹层
        schoolOpen: false,
        schoolKeyword: '',
        schoolOptions: [],
    },

    onShow() {
        this.load();
    },

    onUnload() {
        this.clearTimer();
    },

    clearTimer() {
        if (this.timer) {
            clearInterval(this.timer);
            this.timer = null;
        }
    },

    startCountdown() {
        this.clearTimer();
        this.setData({ countdown: RESEND_SECONDS });
        this.timer = setInterval(() => {
            const next = this.data.countdown - 1;
            if (next <= 0) {
                this.clearTimer();
                this.setData({ countdown: 0 });
                return;
            }
            this.setData({ countdown: next });
        }, 1000);
    },

    async load() {
        const app = getApp();
        const profile = await app.ensureProfile();
        if (!profile) {
            this.setData({ loading: false, error: '请先登录' });
            return;
        }
        const listResult = await school.listSchools();
        const schools = listResult.data || [];
        // 优先用已绑定的学校，其次是当前正在查看的学校
        const preferred = profile.school_id || app.globalData.schoolId;
        const current = schools.find((item) => item.id === Number(preferred)) || schools[0] || null;
        this.setData({
            loading: false,
            profile,
            verified: !!profile.edu_verified,
            eduEmail: profile.edu_email || '',
            verifiedAtText: formatDateTime(profile.edu_verified_at),
            schools,
            schoolId: current ? current.id : null,
            schoolName: current ? current.name : '',
            schoolOptions: schools,
            email: profile.edu_email || this.data.email,
            error: '',
        });
    },

    onEmail(event) {
        const value = event.detail.value;
        const patch = { email: value };
        if (this.data.step === 'code' && value.trim().toLowerCase() !== this.data.email) {
            // 邮箱变了，之前的验证码作废
            this.clearTimer();
            patch.step = 'input';
            patch.code = '';
            patch.countdown = 0;
        }
        this.setData(patch);
    },

    // ---------- 学校选择弹层 ----------
    onOpenSchool() {
        this.setData({
            schoolOpen: true,
            schoolKeyword: '',
            schoolOptions: this.data.schools,
        });
    },

    onCloseSchool() {
        this.setData({ schoolOpen: false, schoolKeyword: '' });
    },

    noop() {},

    onSchoolKeyword(event) {
        const keyword = (event.detail.value || '').trim();
        this.setData({
            schoolKeyword: keyword,
            schoolOptions: this.data.schools.filter((item) => matchSchool(item, keyword)),
        });
    },

    onPickSchool(event) {
        const id = Number(event.currentTarget.dataset.id);
        const picked = this.data.schools.find((item) => item.id === id);
        if (!picked) {
            return;
        }
        this.setData({ schoolId: picked.id, schoolName: picked.name, schoolOpen: false, schoolKeyword: '' });
    },

    onCode(event) {
        this.setData({ code: event.detail.value });
    },

    onChangeEmail() {
        this.clearTimer();
        this.setData({ step: 'input', code: '', countdown: 0, error: '' });
    },

    async onSend() {
        const email = (this.data.email || '').trim().toLowerCase();
        if (!EMAIL_RE.test(email)) {
            this.setData({ error: '邮箱格式不正确' });
            return;
        }
        if (this.data.sending) {
            return;
        }
        this.setData({ sending: true, error: '' });
        const result = await auth.sendEmailCode(email);
        this.setData({ sending: false });
        if (result.error) {
            this.setData({ error: result.error.message });
            return;
        }
        this.verificationId = result.data ? result.data.verificationId : '';
        this.isExistingUser = !!(result.data && result.data.isExistingUser);
        this.setData({ step: 'code', email, code: '' });
        this.startCountdown();
    },

    onResend() {
        if (this.data.countdown > 0 || this.data.sending) {
            return;
        }
        this.onSend();
    },

    async onSubmit() {
        const code = (this.data.code || '').trim();
        if (!code) {
            this.setData({ error: '请输入邮箱里收到的验证码' });
            return;
        }
        if (!this.verificationId) {
            this.setData({ error: '请先发送验证码', step: 'input', countdown: 0 });
            return;
        }
        if (this.data.submitting) {
            return;
        }
        this.setData({ submitting: true, error: '' });

        const email = this.data.email;
        const schoolId = this.data.schoolId;

        // 第 1 步：校验验证码。注意校验通过后会话会切到邮箱账号。
        const verified = await auth.verifyEmailCode({
            email,
            verificationId: this.verificationId,
            isExistingUser: this.isExistingUser,
            token: code,
        });
        if (verified.error) {
            this.setData({ submitting: false, error: verified.error.message });
            return;
        }

        const recorded = await auth.recordEduVerification(email, schoolId);
        if (recorded.error) {
            this.setData({ submitting: false, error: recorded.error.message });
            return;
        }

        // 第 2 步：退出邮箱会话，重新用微信登录，再把凭证认领到本人资料。
        // 这一步可能因为微信登录态失效而失败，凭证已经落库，重登后重进本页再点一次即可。
        const app = getApp();
        await auth.signOut();
        app.resetSession();
        const login = await auth.signInWithWechat();
        if (login.error) {
            this.verificationId = '';
            this.clearTimer();
            this.setData({
                submitting: false,
                step: 'input',
                code: '',
                countdown: 0,
                error: '邮箱已通过校验，但没能回到微信账号。请重新登录后再进本页，用同一个邮箱再发一次验证码并绑定。',
            });
            return;
        }

        const claimed = await auth.claimEduVerification(email);
        if (claimed.error) {
            this.setData({ submitting: false, error: claimed.error.message });
            return;
        }

        await app.refreshProfile();
        this.verificationId = '';
        this.clearTimer();
        this.setData({ submitting: false, step: 'input', code: '', countdown: 0 });
        wx.showModal({
            title: '认证完成',
            content: '已绑定校园邮箱与所属学校。',
            showCancel: false,
            success: () => this.load(),
        });
    },
});
