// 我的发帖：本校与外校、全部审核状态。
const { post, school } = require('../../utils/data');
const { decoratePosts } = require('../../utils/decorate');

Page({
    data: {
        posts: [],
        loading: true,
        hasMore: false,
        schoolNames: {},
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
        if (Object.keys(this.data.schoolNames).length === 0) {
            const schools = await school.listSchools();
            const map = {};
            for (const item of (schools.data || [])) {
                map[item.id] = item.name;
            }
            this.setData({ schoolNames: map });
        }
        const result = await post.listMyPosts(page);
        if (result.error) {
            this.setData({ loading: false });
            wx.showToast({ title: result.error.message, icon: 'none' });
            return;
        }
        const rows = result.data || [];
        const names = this.data.schoolNames;
        const list = await decoratePosts(rows, (row) => ({
            schoolName: names[row.school_id] || '',
            isMine: true,
        }));
        const posts = page === 1 ? list : this.data.posts.concat(list);
        this.page = page;
        this.setData({
            posts,
            loading: false,
            hasMore: rows.length >= post.PAGE_SIZE,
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
});
