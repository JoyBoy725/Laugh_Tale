// 举报处理（审查员 / 开发者）：查看举报、删除违规内容或驳回。
// 删除与驳回都只能走 handle_report()，前端隐藏入口不构成安全边界。
const { report } = require('../../utils/data');
const { REPORT_REASONS, REPORT_STATUS_NAMES } = require('../../utils/constants');
const { formatDateTime } = require('../../utils/format');

const FILTERS = [
    { key: 'pending', name: '待处理' },
    { key: 'removed', name: '已删除内容' },
    { key: 'dismissed', name: '已驳回' },
    { key: 'all', name: '全部' },
];

const REASON_NAMES = {};
for (const item of REPORT_REASONS) {
    REASON_NAMES[item.key] = item.name;
}

function view(row) {
    return {
        id: row.id,
        targetType: row.target_type,
        isComment: row.target_type === 'comment',
        postId: row.post_id,
        commentId: row.comment_id || 0,
        reasonName: REASON_NAMES[row.reason] || row.reason,
        detail: row.detail || '',
        reporterName: row.reporter_name || '微信用户',
        targetOwnerName: row.target_owner_name || '已注销用户',
        excerpt: row.target_excerpt || '',
        status: row.status,
        statusName: REPORT_STATUS_NAMES[row.status] || row.status,
        isPending: row.status === 'pending',
        handledByName: row.handled_by_name || '',
        handleNote: row.handle_note || '',
        handledAtText: formatDateTime(row.handled_at),
        createdAtText: formatDateTime(row.created_at),
    };
}

Page({
    data: {
        loading: true,
        allowed: false,
        filters: FILTERS,
        filter: 'pending',
        list: [],
        error: '',
        acting: false,
    },

    onShow() {
        this.load();
    },

    async load() {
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
        this.setData({ allowed: true });
        const result = await report.listAll(this.data.filter);
        if (result.error) {
            this.setData({ loading: false, error: result.error.message });
            return;
        }
        this.setData({
            loading: false,
            list: (result.data || []).map(view),
            error: '',
        });
    },

    onFilter(event) {
        const key = event.currentTarget.dataset.key;
        if (!key || key === this.data.filter) {
            return;
        }
        this.setData({ filter: key, list: [] });
        this.load();
    },

    // 点进被举报的内容。删除后内容已不存在，详情页会显示「已被删除」。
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

    // 删除被举报内容。同一个目标被多人举报时，数据库会把这些举报一起结案。
    onRemove(event) {
        const id = Number(event.currentTarget.dataset.id);
        const item = this.data.list.find((row) => row.id === id);
        if (!item || this.data.acting) {
            return;
        }
        const target = item.isComment ? '这条评论' : '这个帖子';
        wx.showModal({
            title: '删除内容',
            content: `删除后${target}无法恢复，它的全部回复也会一并删除。同一目标的其他举报会同时结案。`,
            success: (res) => {
                if (res.confirm) {
                    this.run(id, 'remove', '');
                }
            },
        });
    },

    // 驳回：内容保留，只把举报结案。
    onDismiss(event) {
        const id = Number(event.currentTarget.dataset.id);
        if (!id || this.data.acting) {
            return;
        }
        wx.showModal({
            title: '驳回举报',
            editable: true,
            placeholderText: '可填写驳回理由（选填）',
            success: (res) => {
                if (res.confirm) {
                    this.run(id, 'dismiss', (res.content || '').trim());
                }
            },
        });
    },

    async run(id, action, note) {
        this.setData({ acting: true });
        const result = await report.handle({ reportId: id, action, note });
        this.setData({ acting: false });
        if (result.error) {
            wx.showToast({ title: result.error.message, icon: 'none' });
            // 状态可能已被其他审查员改过，重新拉一次
            this.load();
            return;
        }
        wx.showToast({ title: action === 'remove' ? '已删除' : '已驳回', icon: 'none' });
        this.load();
    },
});
