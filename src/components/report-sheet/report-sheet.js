// 举报弹层：选理由 + 补充说明。帖子和评论共用，靠 targetType 区分。
// 组件只负责收集输入和提交，提交结果通过 bind:success / bind:fail 抛给页面。
const { report, auth } = require('../../utils/data');
const { REPORT_REASONS } = require('../../utils/constants');

const MAX_DETAIL_LENGTH = 200;

Component({
    options: { addGlobalClass: true },

    data: {
        open: false,
        targetType: 'post',
        postId: 0,
        commentId: 0,
        targetLabel: '',
        reasons: REPORT_REASONS,
        reason: '',
        detail: '',
        submitting: false,
        error: '',
    },

    methods: {
        // targetType: 'post' | 'comment'
        // targetLabel: 被举报内容的简短描述，显示在弹层顶部让用户确认没点错
        open({ targetType, postId, commentId, targetLabel }) {
            this.setData({
                open: true,
                targetType: targetType === 'comment' ? 'comment' : 'post',
                postId: Number(postId) || 0,
                commentId: Number(commentId) || 0,
                targetLabel: targetLabel || '',
                reason: '',
                detail: '',
                submitting: false,
                error: '',
            });
        },

        close() {
            if (this.data.submitting) {
                return;
            }
            this.setData({ open: false });
        },

        noop() {},

        onPickReason(event) {
            const key = event.currentTarget.dataset.key;
            if (key) {
                this.setData({ reason: key, error: '' });
            }
        },

        onDetail(event) {
            this.setData({ detail: event.detail.value });
        },

        async onSubmit() {
            if (this.data.submitting) {
                return;
            }
            if (!this.data.reason) {
                this.setData({ error: '请先选择举报理由' });
                return;
            }
            if (!auth.currentUserId()) {
                this.setData({ error: '请先登录后再举报' });
                return;
            }
            this.setData({ submitting: true, error: '' });
            const payload = {
                postId: this.data.postId,
                commentId: this.data.commentId,
                reason: this.data.reason,
                detail: this.data.detail,
            };
            const result = this.data.targetType === 'comment'
                ? await report.reportComment(payload)
                : await report.reportPost(payload);
            this.setData({ submitting: false });
            if (result.error) {
                this.setData({ error: result.error.message });
                this.triggerEvent('fail', { message: result.error.message });
                return;
            }
            this.setData({ open: false });
            this.triggerEvent('success', {});
        },
    },
});
