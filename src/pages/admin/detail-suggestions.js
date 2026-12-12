// 详情申请审核（仅开发者）：处理用户对条目内容提交的补充或修改。
//
// 采纳只改申请状态，条目内容不会自动改 —— 采纳之后要开发者自己去维护页改条目。
// 列表里展示的是提交当时的条目快照：条目后来被改过甚至删掉，这里的证据仍然完整。
const { detail } = require('../../utils/data');
const { formatDateTime, formatPrice } = require('../../utils/format');

const FILTERS = [
    { key: 'pending', name: '待处理' },
    { key: 'accepted', name: '已采纳' },
    { key: 'dismissed', name: '已驳回' },
    { key: 'all', name: '全部' },
];

const KIND_NAMES = {
    add: '补充',
    fix: '指出有误',
};

const STATUS_NAMES = {
    pending: '待处理',
    accepted: '已采纳',
    dismissed: '已驳回',
};

// 快照里的属性表：[{ label, value }]，过滤掉空行。
// label 可能重复，不能拿来当 wx:key，所以补一个下标。
function snapshotAttrs(snapshot) {
    const attrs = snapshot && Array.isArray(snapshot.attrs) ? snapshot.attrs : [];
    return attrs
        .filter((attr) => attr && (attr.label || attr.value))
        .map((attr, index) => ({
            key: `s${index}`,
            label: String(attr.label || ''),
            value: String(attr.value || ''),
        }));
}

function baseView(row) {
    const snapshot = row.item_snapshot || {};
    return {
        id: row.id,
        itemId: row.item_id,
        buildingId: row.building_id,
        buildingName: '',
        kind: row.kind,
        kindName: KIND_NAMES[row.kind] || row.kind,
        content: row.content,
        authorName: row.author_name || '微信用户',
        status: row.status,
        statusName: STATUS_NAMES[row.status] || row.status,
        isPending: row.status === 'pending',
        itemExists: false,
        itemName: row.item_name || snapshot.name || '（条目已删除）',
        snapshotName: snapshot.name || '',
        snapshotSummary: snapshot.summary || '',
        snapshotContent: snapshot.content || '',
        snapshotAttrs: snapshotAttrs(snapshot),
        snapshotPrice: formatPrice(snapshot.price),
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
        // 快照默认收起：正文可能很长，审核时先看申请本身，需要核对再展开
        expanded: {},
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
        if (!app.isDeveloper()) {
            this.setData({ loading: false, allowed: false });
            return;
        }
        this.setData({ allowed: true });
        const result = await detail.listAllSuggestions(this.data.filter);
        if (result.error) {
            this.setData({ loading: false, error: result.error.message });
            return;
        }
        const list = (result.data || []).map(baseView);

        // 建筑名和「条目还在不在」是两次批量查询，查不到就留默认值，不影响审核
        const buildingIds = list.map((row) => row.buildingId);
        const itemIds = list.map((row) => row.itemId);
        const [nameResult, itemResult] = await Promise.all([
            detail.listBuildingNames(buildingIds),
            detail.listExistingItems(itemIds),
        ]);
        const nameMap = {};
        if (!nameResult.error) {
            for (const row of nameResult.data || []) {
                nameMap[row.building_id] = row.name;
            }
        }
        const alive = {};
        if (!itemResult.error) {
            for (const row of itemResult.data || []) {
                alive[row.id] = true;
            }
        }
        for (const row of list) {
            row.buildingName = nameMap[row.buildingId] || '';
            row.itemExists = !!alive[row.itemId];
        }

        this.setData({ loading: false, list, error: '' });
    },

    onFilter(event) {
        const key = event.currentTarget.dataset.key;
        if (!key || key === this.data.filter) {
            return;
        }
        this.setData({ filter: key, list: [], expanded: {} });
        this.load();
    },

    // 展开 / 收起提交当时的条目快照。
    // 整体替换而不是走 'expanded.<id>' 路径：id 是数字，路径里的数字段会被当成数组下标。
    onToggleSnapshot(event) {
        const id = Number(event.currentTarget.dataset.id);
        if (!id) {
            return;
        }
        const expanded = Object.assign({}, this.data.expanded);
        if (expanded[id]) {
            delete expanded[id];
        } else {
            expanded[id] = true;
        }
        this.setData({ expanded });
    },

    // 以用户视角打开这个条目
    onOpenItem(event) {
        const id = Number(event.currentTarget.dataset.id);
        if (!id) {
            return;
        }
        wx.navigateTo({ url: `/pages/building/item?id=${id}` });
    },

    // 去维护页改这个条目：采纳之后真正动手的地方
    onEditItem(event) {
        const dataset = event.currentTarget.dataset || {};
        const buildingId = Number(dataset.building);
        const itemId = Number(dataset.item);
        if (!buildingId || !itemId) {
            return;
        }
        wx.navigateTo({
            url: `/pages/admin/building-detail?buildingId=${buildingId}&itemId=${itemId}`,
        });
    },

    // 采纳：只把申请结案，条目内容由开发者自己去改。
    onAccept(event) {
        const id = Number(event.currentTarget.dataset.id);
        const item = this.data.list.find((row) => row.id === id);
        if (!item || this.data.acting) {
            return;
        }
        wx.showModal({
            title: '采纳这条申请',
            content: item.itemExists
                ? '采纳后申请会标记为「已采纳」，条目内容不会自动改，需要你接着去编辑。'
                : '条目已经被删除了，采纳后申请会标记为「已采纳」，但没有条目可以编辑。',
            confirmText: '采纳',
            success: (res) => {
                if (res.confirm) {
                    this.run(id, 'accept', '');
                }
            },
        });
    },

    // 驳回：可填理由，理由会显示在条目详情页的申请列表里。
    onDismiss(event) {
        const id = Number(event.currentTarget.dataset.id);
        if (!id || this.data.acting) {
            return;
        }
        wx.showModal({
            title: '驳回这条申请',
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
        const result = await detail.handleSuggestion({ id, action, note });
        this.setData({ acting: false });
        if (result.error) {
            wx.showToast({ title: result.error.message, icon: 'none' });
            // 状态可能已被别处改过，重新拉一次
            this.load();
            return;
        }
        wx.showToast({ title: action === 'accept' ? '已采纳' : '已驳回', icon: 'none' });
        this.load();
    },
});
