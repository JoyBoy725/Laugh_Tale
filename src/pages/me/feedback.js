// 信息反馈：提交问题或建议，并像论文投稿一样看到处理进度与开发者回复。
// 状态流转：开发者待接收 → 在开发者 → 开发者处理中 → 处理完成（由开发者操作）。
const { feedback } = require('../../utils/data');
const { FEEDBACK_CATEGORIES, FEEDBACK_STATUS_NAMES } = require('../../utils/constants');
const { formatDateTime } = require('../../utils/format');

const STEPS = [
    { key: 'received', name: '开发者待接收' },
    { key: 'in_developer', name: '在开发者' },
    { key: 'processing', name: '开发者处理中' },
    { key: 'done', name: '处理完成' },
];

const CATEGORY_NAMES = {};
for (const item of FEEDBACK_CATEGORIES) {
    CATEGORY_NAMES[item.key] = item.name;
}

function toView(row) {
    const stepIndex = Math.max(0, STEPS.findIndex((step) => step.key === row.status));
    return {
        id: row.id,
        categoryName: CATEGORY_NAMES[row.category] || row.category,
        title: row.title,
        content: row.content,
        status: row.status,
        statusName: FEEDBACK_STATUS_NAMES[row.status] || row.status,
        stepIndex,
        reply: row.developer_reply || '',
        repliedAtText: formatDateTime(row.replied_at),
        createdAtText: formatDateTime(row.created_at),
    };
}

Page({
    data: {
        categories: FEEDBACK_CATEGORIES,
        category: 'bug',
        title: '',
        content: '',
        submitting: false,
        showForm: false,
        steps: STEPS,
        list: [],
        loading: true,
        error: '',
    },

    onShow() {
        this.load();
    },

    async load() {
        this.setData({ loading: true });
        const result = await feedback.listMine();
        if (result.error) {
            this.setData({ loading: false, error: result.error.message });
            return;
        }
        this.setData({
            loading: false,
            list: (result.data || []).map(toView),
            error: '',
        });
    },

    onToggleForm() {
        this.setData({ showForm: !this.data.showForm, error: '' });
    },

    onCategory(event) {
        const key = event.currentTarget.dataset.key;
        if (key) {
            this.setData({ category: key });
        }
    },

    onTitle(event) {
        this.setData({ title: event.detail.value });
    },

    onContent(event) {
        this.setData({ content: event.detail.value });
    },

    async onSubmit() {
        if (this.data.submitting) {
            return;
        }
        this.setData({ submitting: true, error: '' });
        // 昵称由服务端按 owner_id 从个人资料解析，这里不传。
        const result = await feedback.create({
            category: this.data.category,
            title: this.data.title,
            content: this.data.content,
        });
        if (result.error) {
            this.setData({ submitting: false, error: result.error.message });
            return;
        }
        this.setData({
            submitting: false,
            showForm: false,
            title: '',
            content: '',
            category: 'bug',
            error: '',
        });
        wx.showToast({ title: '已提交', icon: 'none' });
        this.load();
    },
});
