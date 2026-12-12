// 我的收藏：按收藏时间倒序。帖子被删除或转为不可见时自动跳过。
const { social, school } = require('../../utils/data');
const { decoratePosts } = require('../../utils/decorate');

const PAGE_SIZE = 20;

Page({
    data: {
        posts: [],
        loading: true,
        hasMore: false,
    },

    onShow() {
        this.load(1);
    },

    onReachBottom() {
        if (this.data.loading || !this.data.hasMore) {
            return;
        }
        this.load((this.page || 1) + 1);
    },

    async load(page) {
        this.setData({ loading: true });
        if (!this.schoolNames) {
            const schools = await school.listSchools();
            const map = {};
            for (const item of (schools.data || [])) {
                map[item.id] = item.name;
            }
            this.schoolNames = map;
        }
        const result = await social.listMyCollects(page);
        if (result.error) {
            this.setData({ loading: false });
            wx.showToast({ title: result.error.message, icon: 'none' });
            return;
        }
        const rows = (result.data || []).map((row) => row.post).filter((item) => item && item.id);
        const names = this.schoolNames;
        const list = await decoratePosts(rows, (row) => ({
            schoolName: names[row.school_id] || '',
            collected: true,
        }));
        const posts = page === 1 ? list : this.data.posts.concat(list);
        this.page = page;
        this.setData({
            posts,
            loading: false,
            hasMore: (result.data || []).length >= PAGE_SIZE,
        });
    },

    onTapPost(event) {
        const id = event.detail && event.detail.id;
        if (id) {
            wx.navigateTo({ url: `/pages/post/detail?id=${id}` });
        }
    },

    onTapOwner(event) {
        const ownerId = event.detail && event.detail.ownerId;
        if (ownerId) {
            wx.navigateTo({ url: `/pages/user/index?id=${ownerId}` });
        }
    },

    onTapBuilding(event) {
        const detail = event.detail || {};
        if (!detail.buildingId) {
            return;
        }
        const app = getApp();
        if (detail.schoolId) {
            app.setSchoolId(detail.schoolId);
        }
        app.globalData.pendingBuildingId = detail.buildingId;
        wx.switchTab({ url: '/pages/map/index' });
    },

    onTapSchool(event) {
        const schoolId = event.detail && event.detail.schoolId;
        if (schoolId) {
            getApp().setSchoolId(schoolId);
            wx.switchTab({ url: '/pages/community/index' });
        }
    },
});
