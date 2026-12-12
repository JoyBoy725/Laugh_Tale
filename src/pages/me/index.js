// 我的：资料 + 菜单。菜单由配置驱动，之后要加新功能只需往下面数组里加一条。
const { auth, school, building, upload, notification, report, comment, detail } = require('../../utils/data');
const { ROLE_NAMES } = require('../../utils/constants');

const BASE_MENU = [
    { key: 'message', name: '消息提醒', desc: '谁赞了我、评论了我的帖子或回复了我的评论', url: '/pages/me/message' },
    { key: 'posts', name: '我的发帖', desc: '本校与外校的全部发帖', url: '/pages/me/posts' },
    { key: 'collect', name: '我的收藏', desc: '收藏过的帖子', url: '/pages/me/collect' },
    { key: 'follow', name: '关注', desc: '我关注的与关注我的', url: '/pages/me/follow' },
    { key: 'verify', name: '身份认证', desc: '用校园邮箱验证码认证或修改', url: '/pages/me/verify' },
    { key: 'feedback', name: '信息反馈', desc: '提交问题或建议，查看处理进度', url: '/pages/me/feedback' },
    { key: 'achievement', name: '成就', desc: '徽章与完成进度', url: '/pages/me/achievement' },
];

const REVIEW_MENU = [
    { key: 'review', name: '审查台', desc: '待审帖子、AI 批量审核与人工判定', url: '/pages/review/index' },
    { key: 'spotCheck', name: '评论抽检', desc: '用 AI 抽查已发布的评论', url: '/pages/admin/spot-check' },
    { key: 'reports', name: '举报处理', desc: '处理被举报的帖子和评论', url: '/pages/admin/reports' },
];

const DEV_MENU = [
    { key: 'buildings', name: '建筑管理', desc: '建筑、板块、轮廓与学校信息', url: '/pages/admin/buildings' },
    { key: 'buildingDetail', name: '建筑详情维护', desc: '详情板块的侧边分类与条目内容', url: '/pages/admin/building-detail' },
    { key: 'detailSuggestions', name: '详情申请审核', desc: '处理用户对条目内容的补充与修改', url: '/pages/admin/detail-suggestions' },
    { key: 'users', name: '用户与权限', desc: '设置审查员与开发者', url: '/pages/admin/users' },
    { key: 'sensitive', name: '敏感词维护', desc: '评论发布时的实时拦截词表', url: '/pages/admin/sensitive-words' },
    { key: 'devFeedback', name: '反馈处理', desc: '流转状态并回复', url: '/pages/admin/feedback' },
];

Page({
    data: {
        authState: 'checking',
        profile: null,
        roleName: '',
        schoolName: '',
        avatarText: '',
        uid: '',
        groups: [],
        showBootstrap: false,
        error: '',
    },

    onShow() {
        this.sync();
    },

    async sync() {
        const app = getApp();
        const session = await app.ensureSession();
        if (!session) {
            this.setData({ authState: 'signed-out' });
            return;
        }
        const profile = await app.ensureProfile();
        if (!profile) {
            this.setData({ authState: 'signed-out', error: '读取资料失败' });
            return;
        }

        const schools = await school.listSchools();
        const schoolName = ((schools.data || []).find((item) => item.id === profile.school_id) || {}).name || '';

        // 未读消息数挂在菜单项上；查失败就不显示角标，不影响其余功能。
        const unreadResult = await notification.countUnread();
        const unread = unreadResult.error ? 0 : (unreadResult.data || 0);

        const baseMenu = BASE_MENU.map((item) => (item.key === 'message' && unread > 0
            ? Object.assign({}, item, { badge: unread > 99 ? '99+' : String(unread) })
            : item));
        const groups = [{ title: '我的内容', items: baseMenu }];
        if (app.isReviewer()) {
            // 待处理举报数、待处理抽检数各自挂在菜单项上；查失败就不显示角标。
            const [pendingResult, spotResult] = await Promise.all([
                report.countPending(),
                comment.countPendingSpotChecks(),
            ]);
            const pending = pendingResult.error ? 0 : (pendingResult.data || 0);
            const spot = spotResult.error ? 0 : (spotResult.data || 0);
            const badgeOf = (count) => (count > 99 ? '99+' : String(count));
            const reviewMenu = REVIEW_MENU.map((item) => {
                if (item.key === 'reports' && pending > 0) {
                    return Object.assign({}, item, { badge: badgeOf(pending) });
                }
                if (item.key === 'spotCheck' && spot > 0) {
                    return Object.assign({}, item, { badge: badgeOf(spot) });
                }
                return item;
            });
            groups.push({ title: '审查', items: reviewMenu });
        }
        if (app.isDeveloper()) {
            // 待处理的详情申请数挂在菜单项上；查失败就不显示角标。
            const suggestionResult = await detail.countPendingSuggestions();
            const pending = suggestionResult.error ? 0 : (suggestionResult.data || 0);
            const devMenu = DEV_MENU.map((item) => (item.key === 'detailSuggestions' && pending > 0
                ? Object.assign({}, item, { badge: pending > 99 ? '99+' : String(pending) })
                : item));
            groups.push({ title: '管理', items: devMenu });
        }

        let showBootstrap = false;
        if (!app.isDeveloper()) {
            const dev = await building.hasDeveloper();
            showBootstrap = !dev.error && dev.data === false;
        }

        // 头像存的是存储路径，这里换成短期签名地址才能显示。
        const avatarUrl = await this.resolveAvatar(profile.avatar_url);
        const name = profile.owner_name || '未命名';
        this.setData({
            authState: 'signed-in',
            profile: Object.assign({}, profile, { avatar_url: avatarUrl }),
            roleName: ROLE_NAMES[profile.role] || profile.role,
            schoolName,
            avatarText: name.slice(0, 1),
            uid: profile.owner_id,
            groups,
            showBootstrap,
            error: '',
        });
    },

    // 头像存的是存储路径，这里换成短期签名地址才能显示。
    async resolveAvatar(value) {
        const result = await upload.resolveAvatar(value);
        return result.data || '';
    },

    onMenu(event) {
        const url = event.currentTarget.dataset.url;
        if (url) {
            wx.navigateTo({ url });
        }
    },

    // 编辑资料是独立页面：头像、昵称、签名、自我介绍都在那里改。
    onEditProfile() {
        wx.navigateTo({ url: '/pages/me/profile' });
    },

    // 演示阶段：系统里还没有开发者时，第一个点击的人成为开发者。
    async onBootstrap() {
        const result = await auth.bootstrapDeveloper();
        if (result.error) {
            wx.showToast({ title: result.error.message, icon: 'none' });
            return;
        }
        wx.showToast({ title: '已获得开发者权限', icon: 'none' });
        await getApp().refreshProfile();
        this.sync();
    },

    async onSignOut() {
        await auth.signOut();
        getApp().resetSession();
        this.setData({ authState: 'signed-out', profile: null });
    },

    onSignedIn() {
        this.setData({ authState: 'checking' });
        this.sync();
    },
});
