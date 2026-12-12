// 关注：我关注的 / 关注我的 / 黑名单。
// 「我关注的」里可以搜索、改备注、设特别关注、取消关注。
// 备注和特别关注是关注者的私有数据：数据库层已对 anon/authenticated 收回这两列的 SELECT 权限，
// 只能通过 my_follows() / set_follow_mark() 两个函数读写。
// 「黑名单」是为了能取消拉黑：拉黑后对方的帖子和评论会被数据库策略过滤掉，
// 退出用户空间后就再也找不到入口了，所以必须在这里留一个常驻列表。
const { social } = require('../../utils/data');
const { formatTime } = require('../../utils/format');
const { ROLE_NAMES } = require('../../utils/constants');

// 左滑露出的操作区宽度（rpx）：两个按钮各占一半
const ACTIONS_WIDTH = 320;
const SWIPE_THRESHOLD = 70;
const REMARK_MAX = 20;

let windowWidth = 375;
try {
    const info = typeof wx.getWindowInfo === 'function' ? wx.getWindowInfo() : wx.getSystemInfoSync();
    windowWidth = info.windowWidth || 375;
} catch (error) {
    windowWidth = 375;
}

// 触摸坐标是 px，位移要换算成 rpx 才能和 CSS 里的 translateX 对齐
function toRpx(px) {
    return px * 750 / windowWidth;
}

function toView(list) {
    return (list || []).map((item) => {
        const name = item.ownerName || '已注销用户';
        const remark = item.remark || '';
        return {
            ownerId: item.ownerId,
            ownerName: name,
            // 有备注时优先显示备注，原昵称退到次要位置
            displayName: remark || name,
            hasRemark: !!remark,
            remark,
            isSpecial: item.isSpecial === true,
            avatarUrl: item.avatarUrl || '',
            initial: name.slice(0, 1),
            roleName: ROLE_NAMES[item.role] || '',
            signature: item.signature || '',
            timeText: formatTime(item.createdAt),
            offsetX: 0,
            dragging: false,
        };
    });
}
// 按昵称或备注过滤，不区分大小写
function match(item, keyword) {
    if (!keyword) {
        return true;
    }
    const key = keyword.toLowerCase();
    return (item.ownerName || '').toLowerCase().indexOf(key) >= 0
        || (item.remark || '').toLowerCase().indexOf(key) >= 0;
}

Page({
    data: {
        tab: 'following',
        followingAll: [],
        followersAll: [],
        blocksAll: [],
        following: [],
        followers: [],
        blocks: [],
        keyword: '',
        loading: true,
        error: '',
        // 备注编辑弹层
        remarkOpen: false,
        remarkOwnerId: '',
        remarkName: '',
        remarkValue: '',
        remarkSaving: false,
        remarkError: '',
    },

    onShow() {
        this.load();
    },

    onTab(event) {
        const tab = event.currentTarget.dataset.tab;
        if (tab && tab !== this.data.tab) {
            this.closeAllSwipes();
            this.setData({ tab });
        }
    },

    async load() {
        this.setData({ loading: true, error: '' });
        const [following, followers, blocks] = await Promise.all([
            social.listMyFollows(),
            social.listMyFollowers(),
            social.listMyBlocks(),
        ]);
        if (following.error || followers.error || blocks.error) {
            this.setData({
                loading: false,
                error: (following.error || followers.error || blocks.error).message,
            });
            return;
        }
        this.setData({
            loading: false,
            followingAll: toView(following.data),
            followersAll: toView(followers.data),
            blocksAll: toView(blocks.data),
        });
        this.applyFilter();
    },

    applyFilter() {
        const keyword = (this.data.keyword || '').trim();
        this.setData({
            following: this.data.followingAll.filter((item) => match(item, keyword)),
            followers: this.data.followersAll.filter((item) => match(item, keyword)),
            blocks: this.data.blocksAll.filter((item) => match(item, keyword)),
        });
    },

    onKeyword(event) {
        this.setData({ keyword: event.detail.value || '' });
        this.applyFilter();
    },

    onClearKeyword() {
        this.setData({ keyword: '' });
        this.applyFilter();
    },

    // ---------- 左滑 ----------
    // 同一时间只允许一行展开
    closeAllSwipes(exceptOwnerId) {
        const following = this.data.following;
        let changed = false;
        const next = following.map((item) => {
            if (item.ownerId !== exceptOwnerId && (item.offsetX !== 0 || item.dragging)) {
                changed = true;
                return Object.assign({}, item, { offsetX: 0, dragging: false });
            }
            return item;
        });
        if (changed) {
            this.setData({ following: next });
        }
    },

    onSwipeStart(event) {
        const index = Number(event.currentTarget.dataset.index);
        this.swipe = {
            index,
            startX: event.touches[0].clientX,
            startY: event.touches[0].clientY,
            base: (this.data.following[index] || {}).offsetX || 0,
            moved: false,
        };
        // 拖动时关掉过渡动画，松手后再打开，否则跟手会有延迟
        this.setData({ [`following[${index}].dragging`]: true });
        this.closeAllSwipes((this.data.following[index] || {}).ownerId);
    },

    onSwipeMove(event) {
        const swipe = this.swipe;
        if (!swipe) {
            return;
        }
        const dx = toRpx(event.touches[0].clientX - swipe.startX);
        const dy = toRpx(event.touches[0].clientY - swipe.startY);
        // 竖向滑动优先交给页面滚动，避免和列表滚动抢手势
        if (!swipe.moved && Math.abs(dy) > Math.abs(dx)) {
            this.swipe = null;
            this.setData({ [`following[${swipe.index}].dragging`]: false });
            return;
        }
        if (Math.abs(dx) < 8) {
            return;
        }
        swipe.moved = true;
        const offset = Math.max(-ACTIONS_WIDTH, Math.min(0, swipe.base + dx));
        if (offset !== (this.data.following[swipe.index] || {}).offsetX) {
            this.setData({ [`following[${swipe.index}].offsetX`]: offset });
        }
    },

    onSwipeEnd() {
        const swipe = this.swipe;
        this.swipe = null;
        if (!swipe) {
            return;
        }
        if (!swipe.moved) {
            this.setData({ [`following[${swipe.index}].dragging`]: false });
            return;
        }
        const item = this.data.following[swipe.index] || {};
        const offset = item.offsetX || 0;
        // 滑过三分之一就展开，否则收起
        const open = offset < -ACTIONS_WIDTH / 3;
        this.setData({
            [`following[${swipe.index}].offsetX`]: open ? -ACTIONS_WIDTH : 0,
            [`following[${swipe.index}].dragging`]: false,
        });
    },

    // 已展开的行再点一下就收起（拖动后不会触发 tap，所以不会误收）
    onRowTap(event) {
        const index = Number(event.currentTarget.dataset.index);
        const item = this.data.following[index];
        if (item && item.offsetX !== 0) {
            this.setData({ [`following[${index}].offsetX`]: 0 });
        }
    },

    // 点头像或昵称进用户空间。catchtap 拦住冒泡，不会顺带触发行点击。
    onOpenUser(event) {
        const ownerId = (event.currentTarget.dataset || {}).id;
        if (ownerId) {
            wx.navigateTo({ url: `/pages/user/index?id=${ownerId}` });
        }
    },

    // ---------- 备注 ----------
    onOpenRemark(event) {
        const index = Number(event.currentTarget.dataset.index);
        const item = this.data.following[index];
        if (!item) {
            return;
        }
        this.closeAllSwipes();
        this.setData({
            remarkOpen: true,
            remarkOwnerId: item.ownerId,
            remarkName: item.ownerName,
            remarkValue: item.remark || '',
            remarkSaving: false,
            remarkError: '',
        });
    },

    onRemarkInput(event) {
        this.setData({ remarkValue: event.detail.value || '', remarkError: '' });
    },

    onCloseRemark() {
        if (this.data.remarkSaving) {
            return;
        }
        this.setData({ remarkOpen: false, remarkError: '' });
    },

    noop() {},

    async onSaveRemark() {
        if (this.data.remarkSaving) {
            return;
        }
        const value = (this.data.remarkValue || '').trim();
        if (value.length > REMARK_MAX) {
            this.setData({ remarkError: `备注不能超过 ${REMARK_MAX} 个字` });
            return;
        }
        this.setData({ remarkSaving: true, remarkError: '' });
        // 传空串表示清空备注
        const result = await social.setFollowMark(this.data.remarkOwnerId, { remark: value });
        if (result.error) {
            this.setData({ remarkSaving: false, remarkError: result.error.message });
            return;
        }
        this.setData({ remarkSaving: false, remarkOpen: false });
        wx.showToast({ title: value ? '备注已保存' : '备注已清除', icon: 'none' });
        this.load();
    },

    // ---------- 特别关注 / 取消关注 ----------
    async onToggleSpecial(event) {
        const index = Number(event.currentTarget.dataset.index);
        const item = this.data.following[index];
        if (!item) {
            return;
        }
        const next = !item.isSpecial;
        const result = await social.setFollowMark(item.ownerId, { isSpecial: next });
        if (result.error) {
            wx.showToast({ title: result.error.message, icon: 'none' });
            return;
        }
        wx.showToast({ title: next ? '已设为特别关注' : '已取消特别关注', icon: 'none' });
        this.load();
    },

    onUnfollow(event) {
        const index = Number(event.currentTarget.dataset.index);
        const item = this.data.following[index];
        if (!item) {
            return;
        }
        wx.showModal({
            title: '取消关注',
            content: `不再关注「${item.displayName}」？备注会一起删除。`,
            confirmText: '取消关注',
            confirmColor: '#c2371f',
            success: async (res) => {
                if (!res.confirm) {
                    return;
                }
                const result = await social.toggleFollow(item.ownerId, true);
                if (result.error) {
                    wx.showToast({ title: result.error.message, icon: 'none' });
                    return;
                }
                wx.showToast({ title: '已取消关注', icon: 'none' });
                this.load();
            },
        });
    },

    // ---------- 黑名单 ----------
    // 取消拉黑后对方重新可见，但不会恢复关注（数据库 set_block 的既定语义）。
    async onUnblock(event) {
        const ownerId = (event.currentTarget.dataset || {}).id;
        if (!ownerId || this.unblocking) {
            return;
        }
        const item = this.data.blocks.find((row) => row.ownerId === ownerId) || {};
        const name = item.displayName || '该用户';
        wx.showModal({
            title: '取消拉黑',
            content: `把「${name}」移出黑名单？移出后你能重新看到 TA 的帖子和评论，但之前的关注不会恢复。`,
            confirmText: '取消拉黑',
            success: async (res) => {
                if (!res.confirm) {
                    return;
                }
                this.unblocking = true;
                const result = await social.setBlock(ownerId, false);
                this.unblocking = false;
                if (result.error) {
                    wx.showToast({ title: result.error.message, icon: 'none' });
                    return;
                }
                wx.showToast({ title: '已移出黑名单', icon: 'none' });
                this.load();
            },
        });
    },
});
