// 赏金热榜：付费热榜帖（热榜）与全部赏金任务（全部赏金）。
// 演示阶段不收款，是否上榜由开发者在这一页手动设置。
const { post, school, building } = require('../../utils/data');
const { decoratePosts } = require('../../utils/decorate');

const TABS = [
    { key: 'hot', name: '热榜' },
    { key: 'all', name: '全部赏金' },
];

Page({
    data: {
        tabs: TABS,
        tab: 'hot',
        schoolId: 0,
        schoolName: '',
        posts: [],
        loading: true,
        hasMore: false,
        isDeveloper: false,
        error: '',
    },

    onShow() {
        this.sync();
    },

    onReachBottom() {
        if (this.data.loading || !this.data.hasMore) {
            return;
        }
        this.load((this.page || 1) + 1);
    },

    async sync() {
        const app = getApp();
        const profile = await app.ensureProfile();
        const listResult = await school.listSchools();
        if (listResult.error) {
            this.setData({ loading: false, error: listResult.error.message });
            return;
        }
        const list = listResult.data || [];
        let schoolId = app.globalData.schoolId;
        if (!schoolId || !list.some((item) => item.id === schoolId)) {
            schoolId = (profile && profile.school_id) || (list[0] && list[0].id) || 0;
            app.setSchoolId(schoolId);
        }
        const current = list.find((item) => item.id === schoolId) || {};
        this.setData({
            schoolId,
            schoolName: current.name || '',
            isDeveloper: app.isDeveloper(),
            error: '',
        });
        await this.load(1);
    },

    async load(page) {
        const { schoolId, tab } = this.data;
        if (!schoolId) {
            this.setData({ loading: false });
            return;
        }
        this.setData({ loading: true });
        const result = await post.listPosts({
            schoolId,
            status: 'approved',
            sort: 'bounty',
            // 「热榜」页签按付费排名排；「全部赏金」按最新
            hotRankSort: tab === 'hot',
            hotOnly: tab === 'hot',
            bountyOnly: tab === 'all',
            page,
        });
        if (result.error) {
            this.setData({ loading: false, error: result.error.message });
            return;
        }
        const rows = result.data || [];
        const list = await decoratePosts(rows, { schoolName: this.data.schoolName });
        this.page = page;
        this.setData({
            posts: page === 1 ? list : this.data.posts.concat(list),
            loading: false,
            hasMore: rows.length >= post.PAGE_SIZE,
        });
    },

    onTab(event) {
        const tab = event.currentTarget.dataset.tab;
        if (!tab || tab === this.data.tab) {
            return;
        }
        this.setData({ tab, posts: [] });
        this.load(1);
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

    // —— 开发者：手动上/下热榜 ——
    async setHot(postId, hotPaid, hotRank) {
        const result = await building.setHot(postId, hotPaid, hotRank);
        if (result.error) {
            wx.showToast({ title: result.error.message, icon: 'none' });
            return;
        }
        wx.showToast({ title: '已更新', icon: 'none' });
        this.load(1);
    },

    onToggleHot(event) {
        const dataset = event.currentTarget.dataset || {};
        const postId = Number(dataset.id);
        if (!postId) {
            return;
        }
        const hotPaid = dataset.hot === true || dataset.hot === 'true';
        this.setHot(postId, !hotPaid, hotPaid ? null : 1);
    },

    onSetRank(event) {
        const dataset = event.currentTarget.dataset || {};
        const postId = Number(dataset.id);
        if (!postId) {
            return;
        }
        wx.showModal({
            title: '热榜排名',
            editable: true,
            placeholderText: '数字越小越靠前',
            content: dataset.rank ? `当前第 ${dataset.rank} 位` : '',
            success: (res) => {
                if (!res.confirm) {
                    return;
                }
                const rank = Math.max(1, Math.round(Number((res.content || '').trim()) || 1));
                this.setHot(postId, true, rank);
            },
        });
    },
});
