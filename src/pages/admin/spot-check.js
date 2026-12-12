// 评论 AI 抽检（审查员 / 开发者）。
// 平台没有能调大模型的服务端 worker，抽检必须在这里手动触发。
// AI 只给结论，是否删除由人决定；抽过的评论会打上标记，不会重复送审。
const { comment, ai, config } = require('../../utils/data');
const { formatDateTime } = require('../../utils/format');

const BATCH_SIZE = 20;

function pendingView(row) {
    return {
        id: row.id,
        commentId: row.comment_id,
        postId: row.post_id,
        ownerName: row.comment_owner_name || '已注销用户',
        excerpt: row.comment_excerpt || '',
        reason: row.ai_reason || '',
        confidence: row.ai_confidence || '',
        createdAtText: formatDateTime(row.created_at),
    };
}

Page({
    data: {
        loading: true,
        allowed: false,
        aiEnabled: true,
        // 本轮抽检进度
        running: false,
        progress: '',
        // 本轮抽检结果：AI 判违规的当场列出来让人决定
        hits: [],
        // 历次抽检留下的待处理记录
        pending: [],
        error: '',
        acting: false,
    },

    onShow() {
        this.sync();
    },

    async sync() {
        const app = getApp();
        const session = await app.ensureSession();
        if (!session) {
            this.setData({ loading: false, error: '请先登录' });
            return;
        }
        await app.ensureProfile();
        if (!app.isReviewer()) {
            this.setData({ loading: false, allowed: false });
            return;
        }
        const aiEnabled = await config.getBoolean('ai_review_enabled', true);
        this.setData({ allowed: true, aiEnabled });
        await this.loadPending();
    },

    async loadPending() {
        const result = await comment.listPendingSpotChecks();
        if (result.error) {
            this.setData({ loading: false, error: result.error.message });
            return;
        }
        this.setData({
            loading: false,
            pending: (result.data || []).map(pendingView),
            error: '',
        });
    },

    // —— 抽检 ——
    // 一次取 20 条未抽检评论逐条送 AI。AI 判违规的进 pending 列表，
    // 判正常的数据库直接结案，不占用人力。
    async onRunSpotCheck() {
        if (this.data.running) {
            return;
        }
        if (!this.data.aiEnabled) {
            wx.showToast({ title: 'AI 审核已在配置里关闭', icon: 'none' });
            return;
        }
        this.setData({ running: true, progress: '正在取待抽检评论…', hits: [], error: '' });
        const picked = await comment.pickForSpotCheck(BATCH_SIZE);
        if (picked.error) {
            this.setData({ running: false, progress: '', error: picked.error.message });
            return;
        }
        const list = picked.data || [];
        if (list.length === 0) {
            this.setData({ running: false, progress: '' });
            wx.showToast({ title: '没有待抽检的评论', icon: 'none' });
            return;
        }

        const hits = [];
        let failed = '';
        for (let index = 0; index < list.length; index += 1) {
            const item = list[index];
            this.setData({ progress: `正在抽检 ${index + 1} / ${list.length}` });
            const verdict = await ai.reviewComment({
                content: item.content,
                postTitle: item.post_title,
                replyToName: item.reply_to_name,
            });
            if (verdict.error) {
                // AI 挂了就不继续了：已抽的已落库，没抽的保持未标记，下次可以接着抽
                failed = verdict.error.message;
                break;
            }
            const result = verdict.data || {};
            const saved = await comment.saveSpotCheck({
                commentId: item.comment_id,
                violation: !!result.violation,
                reason: result.violation_reason || result.summary || '',
                confidence: result.confidence || '',
                verdict: result,
            });
            if (saved.error) {
                failed = saved.error.message;
                break;
            }
            if (result.violation) {
                hits.push({
                    commentId: item.comment_id,
                    ownerName: item.owner_name || '微信用户',
                    content: item.content || '',
                    reason: result.violation_reason || result.summary || '',
                    confidence: result.confidence || '',
                    postTitle: item.post_title || '',
                    needsReview: !!item.needs_review,
                });
            }
        }

        this.setData({ running: false, progress: '', error: failed });
        wx.showToast({
            title: failed ? '抽检中断' : `抽检完成，发现 ${hits.length} 条可疑`,
            icon: 'none',
        });
        await this.loadPending();
    },

    onOpenTarget(event) {
        const dataset = event.currentTarget.dataset || {};
        const postId = Number(dataset.post);
        const commentId = Number(dataset.comment) || 0;
        if (!postId) {
            return;
        }
        wx.navigateTo({
            url: `/pages/post/detail?id=${postId}${commentId ? `&commentId=${commentId}` : ''}`,
        });
    },

    // 删除违规评论。
    onRemove(event) {
        const id = Number(event.currentTarget.dataset.id);
        if (!id || this.data.acting) {
            return;
        }
        wx.showModal({
            title: '删除评论',
            content: '删除后无法恢复，这条评论下的全部回复也会一并删除。',
            success: (res) => {
                if (res.confirm) {
                    this.run(id, 'remove', '');
                }
            },
        });
    },

    // 放过：评论保留，只把这条抽检记录结案。
    onPass(event) {
        const id = Number(event.currentTarget.dataset.id);
        if (!id || this.data.acting) {
            return;
        }
        wx.showModal({
            title: '放过这条评论',
            editable: true,
            placeholderText: '可填写放过理由（选填）',
            success: (res) => {
                if (res.confirm) {
                    this.run(id, 'pass', (res.content || '').trim());
                }
            },
        });
    },

    async run(id, action, note) {
        this.setData({ acting: true });
        const result = await comment.handleSpotCheck({ id, action, note });
        this.setData({ acting: false });
        if (result.error) {
            wx.showToast({ title: result.error.message, icon: 'none' });
            this.loadPending();
            return;
        }
        wx.showToast({ title: action === 'remove' ? '已删除' : '已放过', icon: 'none' });
        this.loadPending();
    },
});
