// 建筑详情维护（仅开发者）：管理某栋楼的侧边分类与条目。
// 「常见问题」分类由系统自动建，不可删改；其余分类（楼层 / 窗口）自由增删。
// 条目统一格式：名称 + 简要介绍 + 价格（可选）+ 正文 + 属性表（自由键值）。
//
// 申请审核在 pages/admin/detail-suggestions；审核页「去编辑这个条目」会深链到本页，
// 带上 buildingId / itemId，进来直接定位到那栋楼并打开条目的编辑表单。
//
// 「到地图上按用户看到的样子打开」跳地图页并把抽屉停在「详情」板块 ——
// 预览走的就是用户那条路径，不另做一套预览界面，免得两边样式走样。
const { detail, school } = require('../../utils/data');
const { DETAIL_TAB } = require('../../utils/constants');

const MAX_ATTRS = 20;

// 属性行需要一个稳定的 key 给 wx:key 用；label 会重复，不能拿来做 key。
let attrSeq = 0;

function attrRow(label, value) {
    attrSeq += 1;
    return { key: `a${attrSeq}`, label: label || '', value: value || '' };
}

function emptyItem() {
    return {
        id: 0,
        groupId: 0,
        name: '',
        summary: '',
        content: '',
        attrs: [],
        sortOrder: 0,
        price: '',
    };
}

// 数据库里是 numeric(10,2)，读出来是字符串；整数去掉尾巴上的 .00
function priceText(value) {
    if (value === null || value === undefined || value === '') {
        return '';
    }
    const number = Number(value);
    if (!Number.isFinite(number)) {
        return '';
    }
    return String(number);
}

function itemView(row) {
    const attrs = (Array.isArray(row.attrs) ? row.attrs : [])
        .filter((attr) => attr && (attr.label || attr.value))
        .map((attr) => attrRow(String(attr.label || ''), String(attr.value || '')));
    return {
        id: row.id,
        groupId: row.group_id,
        name: row.name,
        summary: row.summary || '',
        content: row.content || '',
        attrs,
        attrCount: attrs.length,
        contentLength: (row.content || '').length,
        sortOrder: row.sort_order || 0,
        price: priceText(row.price),
    };
}

Page({
    data: {
        loading: true,
        allowed: false,
        schools: [],
        schoolIndex: 0,
        schoolNames: [],
        buildings: [],
        buildingIndex: 0,
        buildingNames: [],
        groups: [],
        items: [],
        activeGroupId: 0,
        activeGroup: null,
        visibleItems: [],
        // 分类表单
        showGroupForm: false,
        groupForm: { id: 0, name: '', sortOrder: 0, note: '' },
        // 条目表单
        showItemForm: false,
        itemForm: emptyItem(),
        groupNames: [],
        itemGroupIndex: 0,
        maxAttrs: MAX_ATTRS,
        saving: false,
        error: '',
    },

    onLoad(options) {
        // 审核页深链过来：先记住目标，等身份和学校列表都就绪后再定位
        this.deepLink = {
            buildingId: Number(options.buildingId) || 0,
            itemId: Number(options.itemId) || 0,
        };
    },

    onShow() {
        // 已经就绪时只刷新当前这栋楼的数据：从条目详情页返回不该把选中的学校和建筑重置掉
        if (this.data.allowed) {
            const building = this.currentBuilding();
            if (building) {
                this.loadDetail(building.buildingId);
            }
            return;
        }
        // 首次进入的 init 还没跑完就被再次 onShow：不要重复初始化
        if (this.booting) {
            return;
        }
        this.booting = true;
        this.init().finally(() => {
            this.booting = false;
        });
    },

    async init() {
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
        const result = await school.listSchools();
        if (result.error) {
            this.setData({ loading: false, error: result.error.message });
            return;
        }
        const schools = result.data || [];

        // 深链：先查出这栋楼属于哪个学校，再定位过去
        const deep = this.deepLink || {};
        this.deepLink = null;
        let schoolId = schools.length ? schools[0].id : 0;
        let targetBuildingId = 0;
        if (deep.buildingId) {
            const owner = await detail.getBuildingSchool(deep.buildingId);
            if (!owner.error && owner.data) {
                schoolId = owner.data.school_id;
                targetBuildingId = deep.buildingId;
            }
        }
        const schoolIndex = schools.findIndex((row) => row.id === schoolId);

        this.setData({
            loading: false,
            schools,
            schoolIndex: schoolIndex >= 0 ? schoolIndex : 0,
            schoolNames: schools.map((row) => row.name),
            error: '',
        });
        if (!schoolId) {
            return;
        }
        await this.loadBuildings(schoolId, targetBuildingId, deep.itemId);
    },

    async loadBuildings(schoolId, preferredBuildingId, openItemId) {
        const result = await school.getSchoolMap(schoolId);
        if (result.error) {
            this.setData({ error: result.error.message });
            return;
        }
        const buildings = result.data.buildings || [];
        const index = preferredBuildingId
            ? buildings.findIndex((row) => row.buildingId === preferredBuildingId)
            : 0;
        const buildingIndex = index >= 0 ? index : 0;
        this.setData({
            buildings,
            buildingIndex,
            buildingNames: buildings.map((row) => row.name),
        });
        this.applyView({
            groups: [], items: [], activeGroupId: 0,
            showGroupForm: false, showItemForm: false,
        });
        if (preferredBuildingId && index < 0) {
            wx.showToast({ title: '这栋楼不在当前学校', icon: 'none' });
            return;
        }
        if (buildings.length) {
            await this.loadDetail(buildings[buildingIndex].buildingId, openItemId);
        }
    },

    async loadDetail(buildingId, openItemId) {
        // 「常见问题」分类由系统自动建：每栋楼都该有，缺失就补上
        const [groupResult, itemResult] = await Promise.all([
            detail.listGroups(buildingId),
            detail.listItems(buildingId),
        ]);
        if (groupResult.error) {
            this.setData({ error: groupResult.error.message });
            return;
        }
        let groups = groupResult.data || [];
        if (!groups.some((group) => group.kind === 'faq')) {
            const created = await detail.initFaq(buildingId);
            if (!created.error && created.data) {
                groups = [created.data].concat(groups);
            }
        }
        const items = (itemResult.data || []).map(itemView);

        // 保持当前选中的分类；分类被删了就退回第一个
        let activeGroupId = this.data.activeGroupId;
        if (!groups.some((group) => group.id === activeGroupId)) {
            activeGroupId = groups.length ? groups[0].id : 0;
        }
        this.applyView({
            groups,
            items,
            activeGroupId,
            showGroupForm: false,
            showItemForm: false,
            error: '',
        });

        // 深链带 itemId：直接把那个条目的编辑表单打开
        if (openItemId) {
            const target = items.find((row) => row.id === openItemId);
            if (target) {
                this.applyView({ activeGroupId: target.groupId });
                this.openItemForm(target);
            } else {
                wx.showToast({ title: '这个条目已经不存在了', icon: 'none' });
            }
        }
    },

    // 分类 / 条目 / 选中分类变了之后，统一重算「当前分类」和它下面的条目。
    // 列表在 WXML 里不再做筛选，页面渲染更快，也不容易和 JS 的状态对不上。
    applyView(patch) {
        const next = Object.assign({
            groups: this.data.groups,
            items: this.data.items,
            activeGroupId: this.data.activeGroupId,
        }, patch || {});
        const activeGroup = next.groups.find((row) => row.id === next.activeGroupId) || null;
        const visibleItems = next.items.filter((row) => row.groupId === next.activeGroupId);
        this.setData(Object.assign({}, next, { activeGroup, visibleItems }));
    },

    currentBuilding() {
        return this.data.buildings[this.data.buildingIndex] || null;
    },

    async onSchoolChange(event) {
        const index = Number(event.detail.value) || 0;
        const target = this.data.schools[index];
        if (!target) {
            return;
        }
        this.setData({ schoolIndex: index });
        await this.loadBuildings(target.id, 0);
    },

    async onBuildingChange(event) {
        const index = Number(event.detail.value) || 0;
        const target = this.data.buildings[index];
        if (!target) {
            return;
        }
        this.setData({ buildingIndex: index });
        await this.loadDetail(target.buildingId);
    },

    onGroup(event) {
        const id = Number(event.currentTarget.dataset.id);
        if (id && id !== this.data.activeGroupId) {
            this.applyView({ activeGroupId: id, showItemForm: false });
        }
    },

    // —— 分类 ——
    onNewGroup() {
        this.setData({
            showGroupForm: true,
            showItemForm: false,
            groupForm: { id: 0, name: '', sortOrder: this.data.groups.length, note: '' },
        });
    },

    onEditGroup() {
        const group = this.data.activeGroup;
        if (!group) {
            return;
        }
        if (group.kind === 'faq') {
            wx.showToast({ title: '常见问题分类不能修改', icon: 'none' });
            return;
        }
        this.setData({
            showGroupForm: true,
            showItemForm: false,
            groupForm: {
                id: group.id,
                name: group.name,
                sortOrder: group.sort_order,
                note: group.note || '',
            },
        });
    },

    onGroupField(event) {
        const field = event.currentTarget.dataset.field;
        this.setData({ [`groupForm.${field}`]: event.detail.value });
    },

    async onSaveGroup() {
        const building = this.currentBuilding();
        const form = this.data.groupForm;
        if (!building) {
            return;
        }
        if (!form.name.trim()) {
            wx.showToast({ title: '先填分类名称', icon: 'none' });
            return;
        }
        if (this.data.saving) {
            return;
        }
        this.setData({ saving: true });
        const result = await detail.saveGroup({
            buildingId: building.buildingId,
            groupId: form.id || null,
            name: form.name,
            sortOrder: form.sortOrder,
            note: form.note,
        });
        this.setData({ saving: false });
        if (result.error) {
            wx.showToast({ title: result.error.message, icon: 'none' });
            return;
        }
        wx.showToast({ title: '已保存', icon: 'none' });
        await this.loadDetail(building.buildingId);
    },

    onDeleteGroup() {
        const group = this.data.activeGroup;
        if (!group) {
            return;
        }
        if (group.kind === 'faq') {
            wx.showToast({ title: '常见问题分类不能删除', icon: 'none' });
            return;
        }
        const count = this.data.items.filter((item) => item.groupId === group.id).length;
        wx.showModal({
            title: '删除分类',
            content: `删除「${group.name}」会连同它下面的 ${count} 条内容一起删除，无法恢复。用户提交过的补充记录会保留。`,
            success: async (res) => {
                if (!res.confirm) {
                    return;
                }
                const result = await detail.deleteGroup(group.id);
                if (result.error) {
                    wx.showToast({ title: result.error.message, icon: 'none' });
                    return;
                }
                wx.showToast({ title: '已删除', icon: 'none' });
                const building = this.currentBuilding();
                if (building) {
                    await this.loadDetail(building.buildingId);
                }
            },
        });
    },

    // —— 条目 ——
    openItemForm(form) {
        const groupNames = this.data.groups.map((row) => row.name);
        const index = this.data.groups.findIndex((row) => row.id === form.groupId);
        this.setData({
            showItemForm: true,
            showGroupForm: false,
            itemForm: form,
            groupNames,
            itemGroupIndex: index >= 0 ? index : 0,
        });
    },

    onNewItem() {
        if (!this.data.activeGroupId) {
            wx.showToast({ title: '先选一个分类', icon: 'none' });
            return;
        }
        const count = this.data.visibleItems.length;
        this.openItemForm(Object.assign(emptyItem(), {
            groupId: this.data.activeGroupId,
            sortOrder: count,
        }));
    },

    onEditItem(event) {
        const id = Number(event.currentTarget.dataset.id);
        const item = this.data.items.find((row) => row.id === id);
        if (!item) {
            return;
        }
        // 属性数组要深拷贝：否则改表单会连列表里的那一行一起改
        this.openItemForm(Object.assign({}, item, {
            attrs: item.attrs.map((attr) => attrRow(attr.label, attr.value)),
        }));
    },

    onItemGroupChange(event) {
        const index = Number(event.detail.value) || 0;
        const group = this.data.groups[index];
        if (!group) {
            return;
        }
        this.setData({ itemGroupIndex: index, 'itemForm.groupId': group.id });
    },

    onItemField(event) {
        const field = event.currentTarget.dataset.field;
        this.setData({ [`itemForm.${field}`]: event.detail.value });
    },

    onAttrLabel(event) {
        const index = Number(event.currentTarget.dataset.index);
        this.setData({ [`itemForm.attrs[${index}].label`]: event.detail.value });
    },

    onAttrValue(event) {
        const index = Number(event.currentTarget.dataset.index);
        this.setData({ [`itemForm.attrs[${index}].value`]: event.detail.value });
    },

    onAddAttr() {
        if (this.data.itemForm.attrs.length >= MAX_ATTRS) {
            wx.showToast({ title: `属性最多 ${MAX_ATTRS} 项`, icon: 'none' });
            return;
        }
        this.setData({ 'itemForm.attrs': this.data.itemForm.attrs.concat(attrRow('', '')) });
    },

    onRemoveAttr(event) {
        const index = Number(event.currentTarget.dataset.index);
        const attrs = this.data.itemForm.attrs.filter((row, position) => position !== index);
        this.setData({ 'itemForm.attrs': attrs });
    },

    async onSaveItem() {
        const building = this.currentBuilding();
        const form = this.data.itemForm;
        if (!building || this.data.saving) {
            return;
        }
        if (!form.name.trim()) {
            wx.showToast({ title: '先填条目名称', icon: 'none' });
            return;
        }
        this.setData({ saving: true });
        // 只把 label / value 交给数据库；key 是前端给 wx:key 用的，不入库
        const attrs = form.attrs
            .filter((attr) => attr.label.trim() || attr.value.trim())
            .map((attr) => ({ label: attr.label.trim(), value: attr.value.trim() }));
        const result = await detail.saveItem({
            groupId: form.groupId || this.data.activeGroupId,
            itemId: form.id || null,
            name: form.name,
            summary: form.summary,
            content: form.content,
            attrs,
            sortOrder: form.sortOrder,
            price: form.price,
        });
        this.setData({ saving: false });
        if (result.error) {
            wx.showToast({ title: result.error.message, icon: 'none' });
            return;
        }
        wx.showToast({ title: '已保存', icon: 'none' });
        await this.loadDetail(building.buildingId);
    },

    // 表单里的删除按钮
    onDeleteCurrentItem() {
        const id = this.data.itemForm.id;
        if (id) {
            this.confirmDeleteItem(id);
        }
    },

    confirmDeleteItem(id) {
        const item = this.data.items.find((row) => row.id === id);
        if (!item) {
            return;
        }
        wx.showModal({
            title: '删除内容',
            content: `删除「${item.name}」后无法恢复。用户提交过的补充记录会保留。`,
            success: async (res) => {
                if (!res.confirm) {
                    return;
                }
                const result = await detail.deleteItem(id);
                if (result.error) {
                    wx.showToast({ title: result.error.message, icon: 'none' });
                    return;
                }
                wx.showToast({ title: '已删除', icon: 'none' });
                const building = this.currentBuilding();
                if (building) {
                    await this.loadDetail(building.buildingId);
                }
            },
        });
    },

    onCancelForm() {
        this.setData({ showGroupForm: false, showItemForm: false });
    },

    // 预览：跳到地图页，打开这栋楼的抽屉并直接停在「详情」板块 ——
    // 开发者看到的就是用户看到的，不再另做一套预览界面。
    onPreview() {
        const building = this.currentBuilding();
        if (!building) {
            return;
        }
        const app = getApp();
        const schoolRow = this.data.schools[this.data.schoolIndex];
        if (schoolRow) {
            app.setSchoolId(schoolRow.id);
        }
        app.globalData.pendingBuildingId = building.buildingId;
        app.globalData.pendingSection = DETAIL_TAB;
        wx.switchTab({ url: '/pages/map/index' });
    },
});
