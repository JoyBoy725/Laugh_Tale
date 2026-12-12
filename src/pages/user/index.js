// 用户空间：头像 + 关注/拉黑、粉丝/关注/发帖数、公开资料、该用户的帖子。
//
// 按钮规则（按需求）：
//   没关注也没拉黑 → 「关注」「拉黑」两个按钮
//   已关注         → 两个按钮合二为一，只剩「取消关注」
//   已拉黑         → 两个按钮合二为一，只剩「取消拉黑」
// 关注与拉黑互斥：拉黑会自动解除双向关注，拉黑期间谁也不能关注对方（数据库策略保证）。
const { social, post, school, upload, auth } = require('../../utils/data');
const { decoratePosts } = require('../../utils/decorate');
const { formatDateTime } = require('../../utils/format');
const { ROLE_NAMES } = require('../../utils/constants');

Page({
    data: {
        ownerId: '',
        loading: true,
        error: '',
        profile: null,
        stats: { followers: 0, following: 0, posts: 0 },
        signedIn: false,
        isMine: false,
        following: false,
        blocked: false,
        acting: false,
        posts: [],
        loadingPosts: false,
        hasMore: false,
    },

    onLoad(options) {
        const ownerId = (options && options.id) || '';
        if (!ownerId) {
            this.setData({ loading: false, error: '缺少用户编号' });
            return;
        }
        const myId = auth.currentUserId();
        this.setData({ ownerId, signedIn: !!myId, isMine: !!myId && ownerId === myId });
        this.load();
    },

    onReachBottom() {
        if (this.data.loadingPosts || !this.data.hasMore) {
            return;
        }
        this.loadPosts((this.page || 1) + 1);
    },

    async load() {
        const ownerId = this.data.ownerId;
        // 未登录或看自己时都不查关系：anon 查 user_block 只会得到空，
        // 按钮显示「关注/拉黑」但点了会失败，不如一开始就不显示。
        const canAct = this.data.signedIn && !this.data.isMine;
        this.setData({ loading: true, error: '' });

        const [profileResult, followers, following, postCount] = await Promise.all([
            social.getProfileById(ownerId),
            social.countFollowers(ownerId),
            social.countFollowing(ownerId),
            social.countPosts(ownerId),
        ]);
        if (profileResult.error) {
            this.setData({ loading: false, error: profileResult.error.message });
            return;
        }
        const row = profileResult.data;
        if (!row) {
            this.setData({ loading: false, error: '用户不存在' });
            return;
        }

        const [avatarResult, schoolsResult, followingResult, blockedResult] = await Promise.all([
            upload.resolveAvatar(row.avatar_url || ''),
            row.school_id ? school.listSchools() : Promise.resolve({ data: [] }),
            canAct ? social.isFollowing(ownerId) : Promise.resolve({ data: null }),
            canAct ? social.isBlocked(ownerId) : Promise.resolve({ data: null }),
        ]);

        const name = row.owner_name || '微信用户';
        const schoolName = ((schoolsResult.data || []).find((item) => item.id === row.school_id) || {}).name || '';
        this.setData({
            loading: false,
            profile: {
                ownerId: row.owner_id,
                ownerName: name,
                initial: name.slice(0, 1),
                avatarUrl: avatarResult.data || '',
                signature: row.signature || '',
                bio: row.bio || '',
                roleName: ROLE_NAMES[row.role] || '',
                schoolName,
                eduVerified: !!row.edu_verified,
                createdAtText: formatDateTime(row.created_at),
            },
            stats: {
                followers: followers.data || 0,
                following: following.data || 0,
                posts: postCount.data || 0,
            },
            following: !!followingResult.data,
            blocked: !!blockedResult.data,
        });
        this.loadPosts(1);
    },

    // 只拉本人（或对方）已通过审核的帖子；被拉黑时数据库策略会把对方帖子过滤掉，列表为空。
    async loadPosts(page) {
        this.setData({ loadingPosts: true });
        if (!this.schoolNames) {
            const schools = await school.listSchools();
            const map = {};
            for (const item of (schools.data || [])) {
                map[item.id] = item.name;
            }
            this.schoolNames = map;
        }
        const result = await post.listPosts({
            ownerId: this.data.ownerId,
            status: 'approved',
            sort: 'latest',
            page,
        });
        if (result.error) {
            this.setData({ loadingPosts: false });
            wx.showToast({ title: result.error.message, icon: 'none' });
            return;
        }
        const rows = result.data || [];
        const names = this.schoolNames;
        const list = await decoratePosts(rows, (row) => ({ schoolName: names[row.school_id] || '' }));
        this.page = page;
        this.setData({
            posts: page === 1 ? list : this.data.posts.concat(list),
            loadingPosts: false,
            hasMore: rows.length >= post.PAGE_SIZE,
        });
    },

    // 关注 / 取消关注：只动关系与粉丝数，帖子列表不用重拉。
    async onFollow() {
        if (this.data.acting) {
            return;
        }
        const wasFollowing = this.data.following;
        this.setData({ acting: true });
        const result = await social.toggleFollow(this.data.ownerId, wasFollowing);
        this.setData({ acting: false });
        if (result.error) {
            wx.showToast({ title: result.error.message, icon: 'none' });
            return;
        }
        wx.showToast({ title: wasFollowing ? '已取消关注' : '已关注', icon: 'none' });
        this.refreshRelations();
    },

    onBlock() {
        const name = (this.data.profile && this.data.profile.ownerName) || '该用户';
        wx.showModal({
            title: '拉黑',
            content: `拉黑「${name}」后，你不会再看到 TA 的帖子和评论，双方的关注关系也会一并解除。`,
            confirmText: '拉黑',
            confirmColor: '#c2371f',
            success: (res) => {
                if (res.confirm) {
                    this.applyBlock(true);
                }
            },
        });
    },

    onUnblock() {
        this.applyBlock(false);
    },

    // 拉黑会连带解除关注并让对方帖子从列表里消失，所以整体重载。
    async applyBlock(block) {
        if (this.data.acting) {
            return;
        }
        this.setData({ acting: true });
        const result = await social.setBlock(this.data.ownerId, block);
        this.setData({ acting: false });
        if (result.error) {
            wx.showToast({ title: result.error.message, icon: 'none' });
            return;
        }
        wx.showToast({ title: block ? '已拉黑' : '已取消拉黑', icon: 'none' });
        this.load();
    },

    async refreshRelations() {
        const ownerId = this.data.ownerId;
        const [followingResult, blockedResult, followers] = await Promise.all([
            social.isFollowing(ownerId),
            social.isBlocked(ownerId),
            social.countFollowers(ownerId),
        ]);
        this.setData({
            following: !!followingResult.data,
            blocked: !!blockedResult.data,
            'stats.followers': followers.data || 0,
        });
    },

    onTapPost(event) {
        const id = event.detail && event.detail.id;
        if (id) {
            wx.navigateTo({ url: `/pages/post/detail?id=${id}` });
        }
    },

    // 点自己帖子卡片上的昵称也是进本页：直接刷新即可，不必再压一层。
    onTapOwner() {
        if (this.data.isMine) {
            this.load();
            return;
        }
        wx.showToast({ title: '你正在这个用户的空间里', icon: 'none' });
    },
});
