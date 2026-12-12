// 敏感词维护（仅开发者）：加词、删词、切换拦截档位。
// 词表只对开发者开放，普通用户读不到（RLS 拦住了），但评论触发器照样能调用检查函数。
const { sensitive } = require('../../utils/data');

const LEVEL_NAMES = {
    block: '直接拒发',
    flag: '放行待抽检',
};

function view(row) {
    return {
        id: row.id,
        word: row.word,
        level: row.level,
        levelName: LEVEL_NAMES[row.level] || row.level,
        isBlock: row.level === 'block',
    };
}

Page({
    data: {
        loading: true,
        allowed: false,
        levels: sensitive.LEVELS,
        level: 'flag',
        words: [],
        draft: '',
        error: '',
        saving: false,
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
        const result = await sensitive.listWords();
        if (result.error) {
            this.setData({ loading: false, error: result.error.message });
            return;
        }
        this.setData({
            loading: false,
            words: (result.data || []).map(view),
            error: '',
        });
    },

    onDraft(event) {
        this.setData({ draft: event.detail.value || '' });
    },

    onLevel(event) {
        const key = event.currentTarget.dataset.key;
        if (key) {
            this.setData({ level: key });
        }
    },

    async onAdd() {
        const word = (this.data.draft || '').trim();
        if (!word) {
            wx.showToast({ title: '先填一个词', icon: 'none' });
            return;
        }
        if (this.data.saving) {
            return;
        }
        this.setData({ saving: true });
        const result = await sensitive.addWord({ word, level: this.data.level });
        this.setData({ saving: false });
        if (result.error) {
            wx.showToast({ title: result.error.message, icon: 'none' });
            return;
        }
        this.setData({ draft: '' });
        wx.showToast({ title: '已添加', icon: 'none' });
        this.load();
    },

    // 切换档位：block ⇄ flag
    async onToggleLevel(event) {
        const id = Number(event.currentTarget.dataset.id);
        const item = this.data.words.find((row) => row.id === id);
        if (!item || this.data.saving) {
            return;
        }
        const next = item.isBlock ? 'flag' : 'block';
        this.setData({ saving: true });
        const result = await sensitive.setLevel({ id, level: next });
        this.setData({ saving: false });
        if (result.error) {
            wx.showToast({ title: result.error.message, icon: 'none' });
            return;
        }
        wx.showToast({ title: `已改为${LEVEL_NAMES[next]}`, icon: 'none' });
        this.load();
    },

    onRemove(event) {
        const id = Number(event.currentTarget.dataset.id);
        const item = this.data.words.find((row) => row.id === id);
        if (!item || this.data.saving) {
            return;
        }
        wx.showModal({
            title: '删除敏感词',
            content: `删除「${item.word}」后，含这个词的评论不再被拦截或标记。`,
            success: async (res) => {
                if (!res.confirm) {
                    return;
                }
                this.setData({ saving: true });
                const result = await sensitive.removeWord(id);
                this.setData({ saving: false });
                if (result.error) {
                    wx.showToast({ title: result.error.message, icon: 'none' });
                    return;
                }
                wx.showToast({ title: '已删除', icon: 'none' });
                this.load();
            },
        });
    },
});
