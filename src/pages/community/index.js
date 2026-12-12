// 社区页：当前学校的帖子流。顶部板块切换条 + 排序，另有赏金热榜轮播。
const { post, school, config } = require('../../utils/data');
const { decoratePosts } = require('../../utils/decorate');
const { SECTIONS, SORTS } = require('../../utils/constants');

Page({
    data: {
        authState: 'checking',
        schoolId: 0,
        schoolName: '',
        mySchoolId: 0,
        crossSchool: false,
        sections: SECTIONS,
        sorts: SORTS,
        section: 'all',
        sort: 'latest',
        posts: [],
        loading: false,
        hasMore: false,
        hotPosts: [],
        error: '',
    },

    onShow() {
        this.leaving = false;
        this.syncAuth();
    },

    // 切到别的 tab 时收起 AI 对话框；从本页跳新页面时保留，回来还能接着聊。
    onHide() {
        const leaving = this.leaving;
        this.leaving = false;
        if (leaving) {
            return;
        }
        const ai = this.selectComponent('#aiAsk');
        if (ai && ai.collapse) {
            ai.collapse();
        }
    },

    // 从本页跳转新页面：标记一下，让 onHide 知道这次不是切 tab
    leave(url) {
        this.leaving = true;
        wx.navigateTo({ url });
    },

    // 列表改成了独立 scroll-view，页面级 onReachBottom 不再触发，改用 scrolltolower。
    onLoadMore() {
        if (this.data.loading || !this.data.hasMore) {
            return;
        }
        this.loadPosts((this.page || 1) + 1);
    },

    async syncAuth() {
        const app = getApp();
        const session = await app.ensureSession();
        if (!session) {
            this.setData({ authState: 'signed-out' });
            return;
        }
        const profile = await app.ensureProfile();
        this.setData({
            authState: 'signed-in',
            mySchoolId: (profile && profile.school_id) || 0,
        });

        const listResult = await school.listSchools();
        if (listResult.error) {
            this.setData({ error: listResult.error.message });
            return;
        }
        const list = listResult.data || [];
        let schoolId = app.globalData.schoolId;
        if (!schoolId || !list.some((item) => item.id === schoolId)) {
            schoolId = app.globalData.mySchoolId || (list[0] && list[0].id) || 0;
            app.setSchoolId(schoolId);
        }
        const current = list.find((item) => item.id === schoolId) || {};
        const mySchoolId = (profile && profile.school_id) || 0;
        const changed = schoolId !== this.data.schoolId;
        this.setData({
            schoolId,
            schoolName: current.name || '',
            crossSchool: !!mySchoolId && mySchoolId !== schoolId,
            error: '',
        });
        if (changed) {
            this.setData({ posts: [], hotPosts: [] });
            this.page = 1;
            await Promise.all([this.loadPosts(1), this.loadHot()]);
        } else {
            await this.loadPosts(1);
        }
    },

    async loadPosts(page) {
        const { schoolId, section, sort } = this.data;
        if (!schoolId) {
            return;
        }
        this.setData({ loading: true });
        const result = await post.listPosts({
            schoolId,
            section,
            sort,
            feed: true,
            status: 'approved',
            page,
        });
        if (result.error) {
            this.setData({ loading: false, error: result.error.message });
            return;
        }
        const rows = result.data || [];
        const list = await decoratePosts(rows);
        const posts = page === 1 ? list : this.data.posts.concat(list);
        this.page = page;
        this.setData({
            posts,
            loading: false,
            hasMore: rows.length >= post.PAGE_SIZE,
        });
    },

    // 热榜轮播：只展示缴费靠前的几个帖子，数量由配置 bounty_hot_slots 决定。
    async loadHot() {
        const { schoolId } = this.data;
        if (!schoolId) {
            return;
        }
        const slots = await config.getNumber('bounty_hot_slots', 7);
        const result = await post.listPosts({
            schoolId,
            hotOnly: true,
            sort: 'bounty',
            hotRankSort: true,
            status: 'approved',
            pageSize: Math.max(1, Math.min(20, slots)),
        });
        if (result.error) {
            return;
        }
        const list = await decoratePosts(result.data || []);
        this.setData({ hotPosts: list });
    },

    onSection(event) {
        const key = event.currentTarget.dataset.key;
        if (!key || key === this.data.section) {
            return;
        }
        this.setData({ section: key, posts: [] });
        this.loadPosts(1);
    },

    onSort(event) {
        const key = event.currentTarget.dataset.key;
        if (!key || key === this.data.sort) {
            return;
        }
        this.setData({ sort: key, posts: [] });
        this.loadPosts(1);
    },

    onTapPost(event) {
        const id = event.detail && event.detail.id;
        if (id) {
            this.leave(`/pages/post/detail?id=${id}`);
        }
    },

    onTapHot(event) {
        const id = event.currentTarget.dataset.id;
        if (id) {
            this.leave(`/pages/post/detail?id=${id}`);
        }
    },

    // 点卡片上的昵称进用户空间
    onTapOwner(event) {
        const ownerId = event.detail && event.detail.ownerId;
        if (ownerId) {
            this.leave(`/pages/user/index?id=${ownerId}`);
        }
    },

    onHotMore() {
        this.leave('/pages/bounty/hot');
    },

    // 帖子上的建筑标签：回到地图并打开那栋建筑。
    onTapBuilding(event) {
        const detail = event.detail || {};
        if (!detail.buildingId) {
            return;
        }
        if (detail.schoolId && detail.schoolId !== this.data.schoolId) {
            getApp().setSchoolId(detail.schoolId);
            this.setData({ schoolId: detail.schoolId });
        }
        getApp().globalData.pendingBuildingId = detail.buildingId;
        wx.switchTab({ url: '/pages/map/index' });
    },

    onTapCite(event) {
        const cite = event.detail || {};
        if (cite.type === 'detail') {
            const query = [`id=${cite.id}`];
            if (cite.buildingName) {
                query.push(`buildingName=${encodeURIComponent(cite.buildingName)}`);
            }
            this.leave(`/pages/building/item?${query.join('&')}`);
            return;
        }
        if (cite.type === 'post') {
            this.leave(`/pages/post/detail?id=${cite.id}`);
            return;
        }
        if (cite.type === 'building') {
            getApp().globalData.pendingBuildingId = cite.id;
            wx.switchTab({ url: '/pages/map/index' });
        }
    },

    onCreatePost() {
        const section = this.data.crossSchool ? 'outside' : (this.data.section === 'all' ? '' : this.data.section);
        const params = [`schoolId=${this.data.schoolId}`];
        if (section) {
            params.push(`section=${section}`);
        }
        this.leave(`/pages/post/create?${params.join('&')}`);
    },

    onSwitchSchool() {
        this.leave('/pages/school/switch');
    },

    onSignedIn() {
        this.setData({ authState: 'checking' });
        this.syncAuth();
    },
});
