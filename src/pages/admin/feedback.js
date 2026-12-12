// 反馈处理（仅开发者）：查看全部反馈、流转状态、回复。
// 状态：开发者待接收 → 在开发者 → 开发者处理中 → 处理完成。
const { feedback } = require('../../utils/data');
const { FEEDBACK_STATUS_NAMES, FEEDBACK_CATEGORIES } = require('../../utils/constants');
const { formatDateTime } = require('../../utils/format');

const STATUSES = [
    { key: 'received', name: FEEDBACK_STATUS_NAMES.received },
    { key: 'in_developer', name: FEEDBACK_STATUS_NAMES.in_developer },
    { key: 'processing', name: FEEDBACK_STATUS_NAMES.processing },
    { key: 'done', name: FEEDBACK_STATUS_NAMES.done },
];

const FILTERS = [{ key: 'all', name: '全部' }].concat(STATUSES);

const CATEGORY_NAMES = {};
for (const item of FEEDBACK_CATEGORIES) {
    CATEGORY_NAMES[item.key] = item.name;
}

Page({
    data: {
        loading: true,
        allowed: false,
        filters: FILTERS,
        filter: 'all',
        statuses: STATUSES,
        list: [],
        error: '',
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
        if (!app.isDeveloper()) {
            this.setData({ loading: false, allowed: false });
            return;
        }
        this.setData({ allowed: true });
        const result = await feedback.listAll(this.data.filter);
        if (result.error) {
            this.setData({ loading: false, error: result.error.message });
            return;
        }
        this.setData({
            loading: false,
            list: (result.data || []).map((row) => ({
                id: row.id,
                categoryName: CATEGORY_NAMES[row.category] || row.category,
                title: row.title,
                content: row.content,
                ownerName: row.owner_name || '微信用户',
                status: row.status,
                statusName: FEEDBACK_STATUS_NAMES[row.status] || row.status,
                reply: row.developer_reply || '',
                repliedAtText: formatDateTime(row.replied_at),
                createdAtText: formatDateTime(row.created_at),
            })),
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

    async onSetStatus(event) {
        const dataset = event.currentTarget.dataset || {};
        const id = Number(dataset.id);
        const status = dataset.status;
        if (!id || !status || status === dataset.current) {
            return;
        }
        const result = await feedback.reply({ feedbackId: id, status, replyText: null });
        if (result.error) {
            wx.showToast({ title: result.error.message, icon: 'none' });
            return;
        }
        wx.showToast({ title: '状态已更新', icon: 'none' });
        this.load();
    },

    onReply(event) {
        const dataset = event.currentTarget.dataset || {};
        const id = Number(dataset.id);
        if (!id) {
            return;
        }
        wx.showModal({
            title: '回复反馈',
            editable: true,
            placeholderText: '回复内容会显示给提交者',
            success: async (res) => {
                if (!res.confirm) {
                    return;
                }
                const text = (res.content || '').trim();
                if (!text) {
                    wx.showToast({ title: '回复不能为空', icon: 'none' });
                    return;
                }
                const result = await feedback.reply({
                    feedbackId: id,
                    status: dataset.current,
                    replyText: text,
                });
                if (result.error) {
                    wx.showToast({ title: result.error.message, icon: 'none' });
                    return;
                }
                wx.showToast({ title: '已回复', icon: 'none' });
                this.load();
            },
        });
    },
});
