// 条目详情页：名称 + 简要介绍 + 正文 + 属性表。
// 右上角按钮进申请页；下方展示所有用户提交过的补充或修改（含已采纳 / 已驳回）。
const { detail } = require('../../utils/data');
const { formatDateTime, formatPrice } = require('../../utils/format');

const KIND_NAMES = {
    add: '补充',
    fix: '指出有误',
};

const STATUS_NAMES = {
    pending: '待处理',
    accepted: '已采纳',
    dismissed: '已驳回',
};

// 属性行需要一个稳定的 key 给 wx:key 用；label 会重复（同一道菜可以有两个「辣度」），不能拿来做 key。
let attrSeq = 0;

function attrView(row) {
    attrSeq += 1;
    return { key: `a${attrSeq}`, label: String(row.label || ''), value: String(row.value || '') };
}

function suggestionView(row) {
    return {
        id: row.id,
        kindName: KIND_NAMES[row.kind] || row.kind,
        content: row.content,
        authorName: row.author_name || '微信用户',
        status: row.status,
        statusName: STATUS_NAMES[row.status] || row.status,
        isPending: row.status === 'pending',
        handledByName: row.handled_by_name || '',
        handleNote: row.handle_note || '',
        handledAtText: formatDateTime(row.handled_at),
        createdAtText: formatDateTime(row.created_at),
    };
}

Page({
    data: {
        itemId: 0,
        buildingName: '',
        item: null,
        attrs: [],
        suggestions: [],
        signedIn: false,
        loading: true,
        error: '',
    },

    onLoad(options) {
        const itemId = Number(options.id) || 0;
        const buildingName = options.buildingName ? decodeURIComponent(options.buildingName) : '';
        this.setData({ itemId, buildingName });
    },

    onShow() {
        if (this.data.itemId) {
            this.load();
        }
    },

    async load() {
        const itemId = this.data.itemId;
        if (!itemId) {
            this.setData({ loading: false, error: '缺少条目参数' });
            return;
        }
        this.setData({ loading: true });
        const app = getApp();
        const session = await app.ensureSession();

        const [itemResult, suggestionResult] = await Promise.all([
            detail.getItem(itemId),
            detail.listSuggestions(itemId),
        ]);
        if (itemResult.error) {
            this.setData({ loading: false, error: itemResult.error.message });
            return;
        }
        const item = itemResult.data;
        if (!item) {
            this.setData({ loading: false, item: null, error: '条目不存在或已被删除' });
            return;
        }
        // 属性表：[{ label, value }]，脏数据在这里过滤掉，不让界面出现空行
        const attrs = (Array.isArray(item.attrs) ? item.attrs : [])
            .filter((row) => row && (row.label || row.value))
            .map(attrView);
        this.setData({
            loading: false,
            signedIn: !!session,
            item: {
                id: item.id,
                name: item.name,
                summary: item.summary || '',
                content: item.content || '',
                priceText: formatPrice(item.price),
            },
            attrs,
            suggestions: suggestionResult.error ? [] : (suggestionResult.data || []).map(suggestionView),
            error: '',
        });
        wx.setNavigationBarTitle({ title: item.name });
    },

    // 右上角按钮：提交补充或修改
    onSuggest() {
        if (!this.data.signedIn) {
            wx.showToast({ title: '请先登录', icon: 'none' });
            return;
        }
        wx.navigateTo({
            url: `/pages/building/suggest?itemId=${this.data.itemId}`
                + `&itemName=${encodeURIComponent(this.data.item ? this.data.item.name : '')}`,
        });
    },
});
