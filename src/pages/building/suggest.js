// 提交补充或修改申请：用户阐述对条目内容的补充，或指出有误。
// 提交后进待处理，由开发者审查；所有人可见。
const { detail } = require('../../utils/data');

const KINDS = [
    { key: 'add', name: '补充内容' },
    { key: 'fix', name: '指出有误' },
];

const MAX_LENGTH = 1000;

Page({
    data: {
        itemId: 0,
        itemName: '',
        kinds: KINDS,
        kind: 'add',
        content: '',
        maxLength: MAX_LENGTH,
        submitting: false,
    },

    onLoad(options) {
        const itemId = Number(options.itemId) || 0;
        const itemName = options.itemName ? decodeURIComponent(options.itemName) : '';
        this.setData({ itemId, itemName });
    },

    onKind(event) {
        const key = event.currentTarget.dataset.key;
        if (key && key !== this.data.kind) {
            this.setData({ kind: key });
        }
    },

    onContent(event) {
        this.setData({ content: event.detail.value || '' });
    },

    async onSubmit() {
        const content = (this.data.content || '').trim();
        if (!content) {
            wx.showToast({ title: '先写一下补充或修改的内容', icon: 'none' });
            return;
        }
        if (content.length > MAX_LENGTH) {
            wx.showToast({ title: `内容不能超过 ${MAX_LENGTH} 个字`, icon: 'none' });
            return;
        }
        if (this.data.submitting) {
            return;
        }
        this.setData({ submitting: true });
        const result = await detail.submitSuggestion({
            itemId: this.data.itemId,
            kind: this.data.kind,
            content,
        });
        this.setData({ submitting: false });
        if (result.error) {
            wx.showToast({ title: result.error.message, icon: 'none' });
            return;
        }
        wx.showToast({ title: '已提交，等待管理员处理', icon: 'none' });
        setTimeout(() => {
            wx.navigateBack();
        }, 800);
    },
});
