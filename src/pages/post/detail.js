// 帖子详情：正文、互动、评论（含楼中楼）、赏金任务流程。
const { post, comment, social, bounty, upload, school, auth } = require('../../utils/data');
const { formatPost, formatTime } = require('../../utils/format');
const { PAYMENT_STATUS_NAMES } = require('../../utils/constants');

// 评论字数上限：输入框 maxlength 与提交前校验共用同一个值
const MAX_COMMENT_LENGTH = 300;

function buildTree(rows, myId, likedIds) {
    const liked = {};
    for (const id of likedIds || []) {
        liked[id] = true;
    }
    const map = {};
    const roots = [];
    for (const row of rows) {
        map[row.id] = {
            id: row.id,
            parentId: row.parent_id,
            // 真正被回复的那条评论。一级评论为 null；二级及以后必有值。
            // 昵称由服务端解析，前端只读，用来在正文前显示「@某人」。
            replyToId: row.reply_to_id || null,
            replyToName: row.reply_to_name || '',
            ownerId: row.owner_id,
            ownerName: row.owner_name || '微信用户',
            content: row.content,
            timeText: formatTime(row.created_at),
            isMine: row.owner_id === myId,
            likeCount: row.like_count || 0,
            liked: !!liked[row.id],
            replyCount: 0,
            replies: [],
        };
    }
    for (const row of rows) {
        const node = map[row.id];
        if (row.parent_id && map[row.parent_id]) {
            map[row.parent_id].replies.push(node);
            map[row.parent_id].replyCount += 1;
        } else {
            roots.push(node);
        }
    }
    return roots;
}

Page({
    data: {
        postId: 0,
        loading: true,
        error: '',
        post: null,
        comments: [],
        order: null,
        paymentStatusName: '',
        liked: false,
        collected: false,
        isMine: false,
        signedIn: false,
        canComment: false,
        canAccept: false,
        canSubmit: false,
        canConfirm: false,
        canCancel: false,
        input: '',
        replyTo: null,
        submitting: false,
        commentFocus: false,
        // 从消息点进来时定位到的那条评论
        focusCommentId: 0,
        scrollIntoComment: '',
        // 有键盘高度 API 时自己顶起底栏；否则退回系统默认推挤，避免输入框被挡。
        adjustPosition: true,
        keyboardHeight: 0,
        barStyle: '',
    },

    onLoad(options) {
        const id = Number(options && options.id);
        if (!id) {
            this.setData({ loading: false, error: '缺少帖子编号' });
            return;
        }
        // 从消息提醒跳进来时带上 commentId，加载完要滚到那条评论
        const focusCommentId = Number(options && options.commentId) || 0;
        this.setData({ postId: id, focusCommentId });

        // 键盘弹出时不给整页加位移，改为把底部输入条顶到键盘上方，
        // 这样帖子内容不会被挤出屏幕，滚动区自动收窄。
        this.onKeyboardHeightChange = (res) => {
            const height = (res && res.height) || 0;
            if (height === this.data.keyboardHeight) {
                return;
            }
            this.setData({
                keyboardHeight: height,
                barStyle: height > 0 ? `padding-bottom: ${height}px;` : '',
            });
        };
        if (typeof wx.onKeyboardHeightChange === 'function') {
            wx.onKeyboardHeightChange(this.onKeyboardHeightChange);
            this.setData({ adjustPosition: false });
        }

        this.load();
    },

    onUnload() {
        if (this.onKeyboardHeightChange && typeof wx.offKeyboardHeightChange === 'function') {
            wx.offKeyboardHeightChange(this.onKeyboardHeightChange);
        }
    },

    onShow() {
        // 从修改页返回时刷新
        if (this.hasLoaded && this.data.postId) {
            this.load();
        }
    },

    async load() {
        this.setData({ loading: true, error: '' });
        const myId = auth.currentUserId();
        const result = await post.getPost(this.data.postId);
        if (result.error) {
            this.setData({ loading: false, error: result.error.message });
            return;
        }
        const row = result.data;
        if (!row) {
            this.setData({ loading: false, error: '帖子不存在或已被删除' });
            return;
        }

        const isMine = row.owner_id === myId;
        const [images, liked, collected, commentsResult, orderResult, schoolsResult] = await Promise.all([
            upload.resolveImages(row.images),
            social.myLikedPostIds([row.id]),
            social.myCollectedPostIds([row.id]),
            comment.listComments(row.id),
            row.bounty_type === 'none' ? Promise.resolve({ data: null }) : bounty.getOrderByPost(row.id),
            school.listSchools(),
        ]);

        const commentRows = commentsResult.data || [];
        const likedComments = await social.myLikedCommentIds(commentRows.map((item) => item.id));

        const schoolName = ((schoolsResult.data || []).find((item) => item.id === row.school_id) || {}).name || '';
        const formatted = formatPost(row, {
            imageUrls: images.data || [],
            schoolName,
            liked: (liked.data || []).length > 0,
            collected: (collected.data || []).length > 0,
            isMine,
        });

        const order = orderResult.data || null;
        const myOrder = order && order.acceptor_id === myId;
        const publisher = order && order.publisher_id === myId;
        this.setData({
            loading: false,
            post: formatted,
            comments: buildTree(commentRows, myId, (likedComments.data || []).map((item) => item.comment_id)),
            order,
            paymentStatusName: order ? (PAYMENT_STATUS_NAMES[order.payment_status] || order.payment_status) : '',
            liked: formatted.liked,
            collected: formatted.collected,
            isMine,
            signedIn: !!myId,
            canComment: row.status === 'approved',
            canAccept: row.status === 'approved'
                && row.bounty_type !== 'none'
                && row.bounty_status === 'open'
                && !isMine,
            canSubmit: !!myOrder && order.status === 'accepted',
            canConfirm: !!publisher && order.status === 'submitted',
            canCancel: !!order
                && (publisher || myOrder)
                && ['open', 'accepted', 'submitted'].indexOf(order.status) >= 0,
        });
        this.hasLoaded = true;
        this.scrollToFocusComment();
    },

    // 消息点进来时滚到目标评论。目标可能是一级评论，也可能在楼中楼里。
    // 一级评论和楼中楼都带 id="c{id}"，所以直接滚到目标本身，不用退到根评论。
    scrollToFocusComment() {
        const focusId = this.data.focusCommentId;
        if (!focusId) {
            return;
        }
        let hit = false;
        const comments = this.data.comments.map((node) => {
            const selfFocus = node.id === focusId;
            const replies = node.replies.map((reply) => (
                reply.id === focusId ? Object.assign({}, reply, { isFocus: true }) : reply
            ));
            if (selfFocus || replies.some((reply) => reply.isFocus)) {
                hit = true;
            }
            if (!selfFocus && replies.every((reply, index) => reply === node.replies[index])) {
                return node;
            }
            return Object.assign({}, node, { replies, isFocus: selfFocus });
        });
        // 目标评论已不存在（被删了）就不滚，也不起高亮
        const next = { focusCommentId: 0 };
        if (hit) {
            next.comments = comments;
        }
        // 只定位一次，之后用户自己滚动不受影响
        this.setData(next);
        if (!hit) {
            return;
        }
        // 锚点节点要等这批评论渲染完才存在，下一帧再设 scroll-into-view
        setTimeout(() => {
            this.setData({ scrollIntoComment: `c${focusId}` });
        }, 60);
    },

    onInput(event) {
        this.setData({ input: event.detail.value });
    },

    onInputBlur() {
        this.setData({ commentFocus: false });
    },

    onFocusComment() {
        if (!this.data.canComment) {
            wx.showToast({ title: '帖子通过审核后可以评论', icon: 'none' });
            return;
        }
        this.setData({ commentFocus: true });
    },

    async onLike() {
        const target = !this.data.liked;
        const result = await social.toggleLike(this.data.postId, this.data.liked);
        if (result.error) {
            wx.showToast({ title: result.error.message, icon: 'none' });
            return;
        }
        this.setData({ liked: target });
        this.refreshCounts();
    },

    async onCollect() {
        const target = !this.data.collected;
        const result = await social.toggleCollect(this.data.postId, this.data.collected);
        if (result.error) {
            wx.showToast({ title: result.error.message, icon: 'none' });
            return;
        }
        this.setData({ collected: target });
        this.refreshCounts();
    },

    // 点昵称进用户空间：关注与拉黑都收在那边，评论区不再放关注按钮。
    onTapUser(event) {
        const id = event.currentTarget.dataset.id;
        if (id) {
            wx.navigateTo({ url: `/pages/user/index?id=${id}` });
        }
    },

    // 评论点赞：先本地乐观更新，失败回滚；计数由数据库触发器维护。
    async onLikeComment(event) {
        const dataset = event.currentTarget.dataset || {};
        const id = Number(dataset.id);
        if (!id) {
            return;
        }
        // dataset 里的布尔可能被序列化成字符串，这里按 1/0 传，读取时统一转数值。
        const wasLiked = Number(dataset.liked) === 1;
        const target = !wasLiked;
        const apply = (liked, count) => {
            const next = this.data.comments.map((node) => {
                if (node.id === id) {
                    return Object.assign({}, node, { liked, likeCount: count });
                }
                const replies = node.replies.map((reply) => (reply.id === id
                    ? Object.assign({}, reply, { liked, likeCount: count })
                    : reply));
                return Object.assign({}, node, { replies });
            });
            this.setData({ comments: next });
        };
        const found = this.findComment(id);
        const baseCount = found ? found.likeCount : 0;
        apply(target, Math.max(0, baseCount + (target ? 1 : -1)));

        const result = await social.toggleCommentLike(id, wasLiked);
        if (result.error) {
            apply(wasLiked, baseCount);
            wx.showToast({ title: result.error.message, icon: 'none' });
        }
    },

    findComment(id) {
        for (const node of this.data.comments) {
            if (node.id === id) {
                return node;
            }
            for (const reply of node.replies) {
                if (reply.id === id) {
                    return reply;
                }
            }
        }
        return null;
    },

    // 计数由数据库触发器维护，这里只重新读一次。
    async refreshCounts() {
        const result = await post.getPost(this.data.postId);
        if (result.error || !result.data) {
            return;
        }
        const row = result.data;
        const current = this.data.post;
        this.setData({
            'post.likeCount': row.like_count || 0,
            'post.collectCount': row.collect_count || 0,
            'post.commentCount': row.comment_count || 0,
            'post.status': row.status,
            'post.statusName': current ? current.statusName : '',
        });
    },

    // 点某条评论的「评论」按钮。
    // rootId 决定这条回复挂在哪条一级评论下（缩进层级），replyToId 决定 @ 谁。
    // 对二级评论点回复时两者不同：rootId 是它所属的一级评论，replyToId 是它自己。
    onReply(event) {
        const dataset = event.currentTarget.dataset || {};
        const replyToId = Number(dataset.id) || 0;
        if (!replyToId) {
            return;
        }
        const rootId = Number(dataset.root) || replyToId;
        this.setData({
            replyTo: {
                id: replyToId,
                rootId,
                ownerName: dataset.name || '',
            },
            commentFocus: true,
        });
    },

    onCancelReply() {
        this.setData({ replyTo: null });
    },

    async onSubmitComment() {
        const content = (this.data.input || '').trim();
        if (!content || this.data.submitting) {
            return;
        }
        if (content.length > MAX_COMMENT_LENGTH) {
            wx.showToast({ title: `评论最多 ${MAX_COMMENT_LENGTH} 字`, icon: 'none' });
            return;
        }
        this.setData({ submitting: true });
        const replyTo = this.data.replyTo;
        // 昵称由服务端按 owner_id 从个人资料解析，这里不传。
        const result = await comment.createComment({
            postId: this.data.postId,
            parentId: replyTo ? replyTo.rootId : null,
            replyToId: replyTo ? replyTo.id : null,
            content,
        });
        this.setData({ submitting: false, commentFocus: false });
        if (result.error) {
            wx.showToast({ title: result.error.message, icon: 'none' });
            return;
        }
        this.setData({ input: '', replyTo: null });
        await this.load();
    },

    onDeleteComment(event) {
        const id = event.currentTarget.dataset.id;
        if (!id) {
            return;
        }
        wx.showModal({
            title: '删除评论',
            content: '删除后无法恢复',
            success: async (res) => {
                if (!res.confirm) {
                    return;
                }
                const result = await comment.deleteComment(id);
                if (result.error) {
                    wx.showToast({ title: result.error.message, icon: 'none' });
                    return;
                }
                await this.load();
            },
        });
    },

    onEdit() {
        wx.navigateTo({ url: `/pages/post/create?postId=${this.data.postId}` });
    },

    // —— 举报 ——
    // 自己的内容不显示举报按钮（服务端也会拦），这里只是省一次必然失败的请求。
    onReportPost() {
        const post = this.data.post;
        if (!post) {
            return;
        }
        this.openReport({
            targetType: 'post',
            postId: this.data.postId,
            targetLabel: post.title || '',
        });
    },

    onReportComment(event) {
        const id = Number(event.currentTarget.dataset.id);
        const found = this.findComment(id);
        if (!found) {
            return;
        }
        this.openReport({
            targetType: 'comment',
            postId: this.data.postId,
            commentId: id,
            targetLabel: `${found.ownerName}：${found.content}`,
        });
    },

    openReport(options) {
        const sheet = this.selectComponent('#reportSheet');
        if (!sheet) {
            return;
        }
        // 弹层里展示一行摘要，太长会撑破布局
        const label = (options.targetLabel || '').replace(/\s+/g, ' ').trim();
        sheet.open(Object.assign({}, options, { targetLabel: label.slice(0, 40) }));
    },

    onReportSuccess() {
        wx.showToast({ title: '已提交，等待管理员处理', icon: 'none' });
    },

    onDeletePost() {
        wx.showModal({
            title: '删除帖子',
            content: '删除后无法恢复，评论与互动会一并删除',
            success: async (res) => {
                if (!res.confirm) {
                    return;
                }
                const result = await post.deletePost(this.data.postId);
                if (result.error) {
                    wx.showToast({ title: result.error.message, icon: 'none' });
                    return;
                }
                wx.showToast({ title: '已删除', icon: 'none' });
                setTimeout(() => wx.navigateBack(), 600);
            },
        });
    },

    onPreviewImage(event) {
        const src = event.currentTarget.dataset.src;
        const urls = (this.data.post && this.data.post.images) || [];
        if (src && urls.length) {
            wx.previewImage({ current: src, urls });
        }
    },

    onTapBuilding() {
        const post = this.data.post;
        if (!post || !post.buildingId) {
            return;
        }
        const app = getApp();
        if (post.schoolId && post.schoolId !== app.globalData.schoolId) {
            app.setSchoolId(post.schoolId);
        }
        app.globalData.pendingBuildingId = post.buildingId;
        wx.switchTab({ url: '/pages/map/index' });
    },

    async runBounty(action, confirmText) {
        const run = async () => {
            const result = await action();
            if (result.error) {
                wx.showToast({ title: result.error.message, icon: 'none' });
                return;
            }
            wx.showToast({ title: '已更新', icon: 'none' });
            await this.load();
        };
        if (!confirmText) {
            await run();
            return;
        }
        wx.showModal({
            title: '确认操作',
            content: confirmText,
            success: (res) => {
                if (res.confirm) {
                    run();
                }
            },
        });
    },

    onAccept() {
        this.runBounty(() => bounty.accept(this.data.postId), '接单后需要按时完成任务并提交');
    },

    onSubmitBounty() {
        this.runBounty(() => bounty.submit(this.data.postId, '由接单人在小程序内提交'), '提交后等待发布者确认');
    },

    onConfirmBounty() {
        this.runBounty(() => bounty.confirm(this.data.postId), '确认完成后赏金流程结束（演示阶段不发生真实付款）');
    },

    onCancelBounty() {
        this.runBounty(() => bounty.cancel(this.data.postId), '取消后该赏金任务不再进行');
    },
});
