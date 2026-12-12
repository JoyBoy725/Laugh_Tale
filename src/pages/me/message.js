// 消息提醒：谁赞了我的帖子/评论、谁评论了我的帖子、谁回复了我的评论。
// 点一条就标记已读并跳到对应的帖子；带评论的会跳到那条评论的位置。
const { notification, post, comment } = require('../../utils/data');
const { formatTime } = require('../../utils/format');

const KIND_TEXT = {
    post_like: '赞了你的帖子',
    comment_like: '赞了你的评论',
    post_comment: '评论了你的帖子',
    comment_reply: '回复了你的评论',
};

// 摘录：评论正文太长时截断
function excerpt(text, max) {
    const value = String(text || '').trim();
    return value.length > max ? `${value.slice(0, max)}…` : value;
}

Page({
    data: {
        items: [],
        loading: true,
        error: '',
        hasMore: false,
        unread: 0,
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
        this.setData({ loading: true, error: page === 1 ? '' : this.data.error });
        const result = await notification.listMyNotifications(page);
        if (result.error) {
            this.setData({ loading: false, error: result.error.message });
            return;
        }
        const rows = result.data || [];

        // 通知里只存了 post_id / comment_id，标题和正文要另外取。
        const postIds = [];
        const commentIds = [];
        for (const row of rows) {
            if (row.post_id && postIds.indexOf(row.post_id) < 0) {
                postIds.push(row.post_id);
            }
            if (row.comment_id && commentIds.indexOf(row.comment_id) < 0) {
                commentIds.push(row.comment_id);
            }
        }
        const [postsResult, commentsResult] = await Promise.all([
            postIds.length ? post.getPostsByIds(postIds) : Promise.resolve({ data: [] }),
            commentIds.length ? comment.getCommentsByIds(commentIds) : Promise.resolve({ data: [] }),
        ]);

        const postMap = {};
        for (const item of (postsResult.data || [])) {
            postMap[item.id] = item;
        }
        const commentMap = {};
        for (const item of (commentsResult.data || [])) {
            commentMap[item.id] = item;
        }

        const list = rows.map((row) => {
            const targetPost = postMap[row.post_id] || {};
            const targetComment = row.comment_id ? (commentMap[row.comment_id] || {}) : null;
            return {
                id: row.id,
                kind: row.kind,
                kindText: KIND_TEXT[row.kind] || '互动了你的内容',
                actorId: row.actor_id,
                actorName: row.actor_name || '微信用户',
                postId: row.post_id,
                commentId: row.comment_id || 0,
                // 帖子被删时通知会被级联删除，这里只是防御
                postTitle: excerpt(targetPost.title, 24) || '（帖子已不存在）',
                commentText: targetComment ? excerpt(targetComment.content, 40) : '',
                timeText: formatTime(row.created_at),
                unread: !row.read_at,
            };
        });

        this.page = page;
        this.setData({
            loading: false,
            items: page === 1 ? list : this.data.items.concat(list),
            hasMore: rows.length >= 30,
            unread: list.filter((item) => item.unread).length,
        });
    },

    onTapItem(event) {
        const dataset = event.currentTarget.dataset || {};
        const id = Number(dataset.id);
        const postId = Number(dataset.post);
        const commentId = Number(dataset.comment) || 0;
        if (!postId) {
            return;
        }
        if (id) {
            notification.markRead(id);
            // 本地先置为已读，不必等接口返回
            const items = this.data.items.map((item) => (item.id === id
                ? Object.assign({}, item, { unread: false })
                : item));
            this.setData({ items, unread: Math.max(0, this.data.unread - 1) });
        }
        wx.navigateTo({
            url: `/pages/post/detail?id=${postId}${commentId ? `&commentId=${commentId}` : ''}`,
        });
    },

    async onMarkAllRead() {
        const result = await notification.markAllRead();
        if (result.error) {
            wx.showToast({ title: result.error.message, icon: 'none' });
            return;
        }
        const items = this.data.items.map((item) => Object.assign({}, item, { unread: false }));
        this.setData({ items, unread: 0 });
        wx.showToast({ title: '已全部标为已读', icon: 'none' });
    },
});
