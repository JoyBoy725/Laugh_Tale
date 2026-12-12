const { auth } = require('./utils/data');
const { REGULAR, BOLD } = require('./utils/font-data');

try {
    require('@tencent-ai/workbuddy-analytics').init({ applicationId: '__WORKBUDDY_APPLICATION_ID__' });
} catch (_) {}

const SCHOOL_STORAGE_KEY = 'current_school_id';
const LATIN_FONT = 'Libre Caslon Text';

// 加载 Libre Caslon Text（英文 + 数字用的衬线字体）。
//
// 【为什么这里也要加载】app.wxss 里已经写了 @font-face 指向本地 ttf，但那个写法在真机上
// 是否生效社区说法不一（有人反馈模拟器正常、真机静默回退）。wx.loadFontFace 是官方
// 明确支持的通道（基础库 3.7.9 起 source 接受 Data URL），这里用它兜底：
// 两条路哪条先成就用哪条，都不成也只是回退到系统字体，不影响功能。
//
// 【为什么用 Data URL 而不是网络地址】网络地址要求 HTTPS + CORS + 域名备案，
// 小程序还在本地演示阶段没有域名。Data URL 不依赖任何外部资源。
// 代价是体积：两个子集各 24.7KB，base64 后合计 64KB。
//
// global: true 让字体在所有页面生效（基础库 2.10.0 起支持），不必每页调用。
function loadLatinFont() {
    if (typeof wx.loadFontFace !== 'function') {
        return;
    }
    const sources = [
        { weight: '400', data: REGULAR },
        { weight: '700', data: BOLD },
    ];
    for (const item of sources) {
        wx.loadFontFace({
            global: true,
            family: LATIN_FONT,
            source: `url("data:font/ttf;base64,${item.data}")`,
            desc: { style: 'normal', weight: item.weight },
            // 失败不弹提示：字体只是视觉风格，回退到系统字体不影响任何功能。
            // 开发者工具里报错可以直接忽略（官方文档 Tips 第 6 条）。
            fail() {},
        });
    }
}

App({
    globalData: {
        session: null,
        profile: null,
        authState: 'checking', // checking / signed-out / signed-in
        schoolId: null, // 当前正在查看的学校
        mySchoolId: null, // 认证绑定的学校
        pendingBuildingId: null, // 其他页面请求地图定位到某栋建筑
        pendingSection: null, // 其他页面请求地图打开某栋建筑后直接停在哪个板块（如 'detail'）
    },

    onLaunch() {
        loadLatinFont();
        const stored = wx.getStorageSync(SCHOOL_STORAGE_KEY);
        if (stored) {
            this.globalData.schoolId = Number(stored) || null;
        }
    },

    // 会话缓存：同一次启动内只向云端查一次。
    ensureSession() {
        if (!this.sessionPromise) {
            this.sessionPromise = auth.getSession().then((result) => {
                if (result.error || !result.data) {
                    this.sessionPromise = null;
                    this.globalData.session = null;
                    this.globalData.profile = null;
                    this.globalData.mySchoolId = null;
                    this.globalData.authState = 'signed-out';
                    return null;
                }
                this.globalData.session = result.data;
                this.globalData.authState = 'signed-in';
                return result.data;
            });
        }
        return this.sessionPromise;
    },

    // 读取（或首次创建）本人资料。
    async ensureProfile() {
        const session = await this.ensureSession();
        if (!session) {
            return null;
        }
        if (this.globalData.profile) {
            return this.globalData.profile;
        }
        const result = await auth.ensureProfile();
        if (result.error || !result.data) {
            return null;
        }
        this.globalData.profile = result.data;
        this.globalData.mySchoolId = result.data.school_id || null;
        if (!this.globalData.schoolId) {
            this.setSchoolId(this.globalData.mySchoolId);
        }
        return result.data;
    },

    resetSession() {
        this.sessionPromise = null;
        this.globalData.session = null;
        this.globalData.profile = null;
        this.globalData.mySchoolId = null;
        this.globalData.authState = 'checking';
    },

    setSchoolId(schoolId) {
        const value = schoolId ? Number(schoolId) : null;
        this.globalData.schoolId = value;
        if (value) {
            wx.setStorageSync(SCHOOL_STORAGE_KEY, value);
        } else {
            wx.removeStorageSync(SCHOOL_STORAGE_KEY);
        }
    },

    // 登录或认证变更后刷新资料缓存。
    async refreshProfile() {
        this.globalData.profile = null;
        return this.ensureProfile();
    },

    isReviewer() {
        const profile = this.globalData.profile;
        return !!profile && (profile.role === 'reviewer' || profile.role === 'developer');
    },

    isDeveloper() {
        const profile = this.globalData.profile;
        return !!profile && profile.role === 'developer';
    },
});
