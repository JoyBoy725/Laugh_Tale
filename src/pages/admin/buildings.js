// 建筑管理（仅开发者）：学校信息、建筑（新增 / 改版 / 拆除 / 合并）、建筑类型、导出备份。
// 实体与版本分离：building 永不删除，名称、类型、轮廓、板块都是 building_version，
// 所以改名、换用途、重建都不会丢历史帖子。
const { school, building } = require('../../utils/data');
const { SECTION_NAMES } = require('../../utils/constants');

const SECTION_KEYS = ['food', 'study', 'admin', 'life', 'outside'];

function emptySchoolForm() {
    return { id: 0, name: '', shortName: '', city: '', centerLat: '', centerLng: '', defaultScale: '16' };
}

function emptyTypeForm() {
    return { typeKey: '', typeName: '', defaultSections: [], sortOrder: '0' };
}

Page({
    data: {
        loading: true,
        allowed: false,
        schools: [],
        schoolNames: [],
        schoolIndex: 0,
        schoolId: 0,
        showSchoolForm: false,
        schoolForm: emptySchoolForm(),
        buildings: [],
        types: [],
        typeSectionOptions: [],
        showTypeForm: false,
        typeForm: emptyTypeForm(),
        showRoadForm: false,
        roadText: '',
        mergeSource: null,
        mergeNames: [],
        mergeTargets: [],
        mergeTargetIndex: 0,
        error: '',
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
        if (!app.isDeveloper()) {
            this.setData({ loading: false, allowed: false });
            return;
        }
        this.setData({ allowed: true });
        const listResult = await school.listSchools();
        if (listResult.error) {
            this.setData({ loading: false, error: listResult.error.message });
            return;
        }
        const schools = listResult.data || [];
        let schoolId = app.globalData.schoolId;
        if (!schoolId || !schools.some((item) => item.id === schoolId)) {
            schoolId = (schools[0] && schools[0].id) || 0;
        }
        const schoolIndex = Math.max(0, schools.findIndex((item) => item.id === schoolId));
        this.setData({
            schools,
            schoolNames: schools.map((item) => item.name),
            schoolIndex,
            schoolId,
        });
        await this.loadSchool(schoolId);
    },

    async loadSchool(schoolId) {
        if (!schoolId) {
            this.setData({ loading: false, buildings: [], types: [] });
            return;
        }
        this.setData({ loading: true });
        const result = await school.getSchoolMap(schoolId);
        if (result.error) {
            this.setData({ loading: false, error: result.error.message });
            return;
        }
        const info = result.data;
        const infoSchool = info.school || {};
        const buildings = (info.buildings || []).map((item) => ({
            buildingId: item.buildingId,
            name: item.name,
            typeName: item.typeName,
            sectionsText: (item.sections || []).map((key) => SECTION_NAMES[key] || key).join(' / ') || '未配置板块',
            vertexCount: (item.points || []).length,
            description: item.description || '',
            centerText: item.center
                ? `${item.center.latitude.toFixed(6)}, ${item.center.longitude.toFixed(6)}`
                : '',
        }));
        const types = (info.types || []).map((item) => ({
            typeKey: item.type_key,
            typeName: item.type_name,
            defaultSections: Array.isArray(item.default_sections) ? item.default_sections : [],
            sectionsText: (item.default_sections || []).map((key) => SECTION_NAMES[key] || key).join(' / ') || '无',
            sortOrder: item.sort_order || 0,
        }));
        this.setData({
            loading: false,
            schoolId,
            buildings,
            types,
            schoolForm: {
                id: infoSchool.id || 0,
                name: infoSchool.name || '',
                shortName: infoSchool.short_name || '',
                city: infoSchool.city || '',
                centerLat: infoSchool.center_lat === null || infoSchool.center_lat === undefined
                    ? '' : String(infoSchool.center_lat),
                centerLng: infoSchool.center_lng === null || infoSchool.center_lng === undefined
                    ? '' : String(infoSchool.center_lng),
                defaultScale: String(infoSchool.default_scale || 16),
            },
            mergeSource: null,
            error: '',
        });
    },

    onSchoolChange(event) {
        const schoolIndex = Number(event.detail.value) || 0;
        const schoolId = (this.data.schools[schoolIndex] || {}).id || 0;
        this.setData({ schoolIndex, schoolId });
        getApp().setSchoolId(schoolId);
        this.loadSchool(schoolId);
    },

    // —— 学校信息 ——
    onToggleSchoolForm() {
        this.setData({ showSchoolForm: !this.data.showSchoolForm });
    },

    onNewSchool() {
        this.setData({ showSchoolForm: true, schoolForm: emptySchoolForm() });
    },

    onSchoolField(event) {
        const field = event.currentTarget.dataset.field;
        this.setData({ [`schoolForm.${field}`]: event.detail.value });
    },

    async onSaveSchool() {
        const form = this.data.schoolForm;
        const name = (form.name || '').trim();
        if (!name) {
            wx.showToast({ title: '请填写学校名称', icon: 'none' });
            return;
        }
        const centerLat = Number(form.centerLat);
        const centerLng = Number(form.centerLng);
        if (!Number.isFinite(centerLat) || !Number.isFinite(centerLng)) {
            wx.showToast({ title: '中心坐标要填数字', icon: 'none' });
            return;
        }
        const result = await building.saveSchool({
            schoolId: form.id || null,
            name,
            shortName: (form.shortName || '').trim(),
            city: (form.city || '').trim(),
            centerLat,
            centerLng,
            defaultScale: Number(form.defaultScale) || 16,
        });
        if (result.error) {
            wx.showToast({ title: result.error.message, icon: 'none' });
            return;
        }
        wx.showToast({ title: '已保存', icon: 'none' });
        if (result.data && result.data.id) {
            getApp().setSchoolId(result.data.id);
        }
        this.setData({ showSchoolForm: false });
        await this.sync();
    },

    // —— 建筑 ——
    onNewBuilding() {
        wx.navigateTo({ url: `/pages/admin/building-edit?schoolId=${this.data.schoolId}` });
    },

    onEditBuilding(event) {
        const id = Number(event.currentTarget.dataset.id);
        if (!id) {
            return;
        }
        wx.navigateTo({ url: `/pages/admin/building-edit?schoolId=${this.data.schoolId}&buildingId=${id}` });
    },

    onDemolish(event) {
        const dataset = event.currentTarget.dataset || {};
        const id = Number(dataset.id);
        if (!id) {
            return;
        }
        wx.showModal({
            title: '标记拆除',
            content: `「${dataset.name}」会从地图上消失，历史帖子仍然保留在数据库里。`,
            success: async (res) => {
                if (!res.confirm) {
                    return;
                }
                const result = await building.demolish(id, '开发者在管理页标记拆除');
                if (result.error) {
                    wx.showToast({ title: result.error.message, icon: 'none' });
                    return;
                }
                wx.showToast({ title: '已标记拆除', icon: 'none' });
                this.loadSchool(this.data.schoolId);
            },
        });
    },

    onMerge(event) {
        const id = Number(event.currentTarget.dataset.id);
        const source = this.data.buildings.find((item) => item.buildingId === id);
        if (!source) {
            return;
        }
        const others = this.data.buildings.filter((item) => item.buildingId !== id);
        if (others.length === 0) {
            wx.showToast({ title: '没有可以合并的目标建筑', icon: 'none' });
            return;
        }
        this.setData({
            mergeSource: source,
            mergeNames: others.map((item) => item.name),
            mergeTargets: others.map((item) => item.buildingId),
            mergeTargetIndex: 0,
        });
    },

    onMergeTargetChange(event) {
        this.setData({ mergeTargetIndex: Number(event.detail.value) || 0 });
    },

    onCancelMerge() {
        this.setData({ mergeSource: null });
    },

    async onConfirmMerge() {
        const source = this.data.mergeSource;
        const targetId = this.data.mergeTargets[this.data.mergeTargetIndex];
        if (!source || !targetId) {
            return;
        }
        const result = await building.merge(source.buildingId, targetId, '开发者在管理页合并');
        if (result.error) {
            wx.showToast({ title: result.error.message, icon: 'none' });
            return;
        }
        wx.showToast({ title: '已合并', icon: 'none' });
        this.setData({ mergeSource: null });
        this.loadSchool(this.data.schoolId);
    },

    // —— 建筑类型 ——
    // WXML 里不能调用 indexOf，所以选中状态在这里算好再渲染。
    refreshTypeSections() {
        const selected = this.data.typeForm.defaultSections || [];
        const options = SECTION_KEYS.map((key) => ({
            key,
            name: SECTION_NAMES[key] || key,
            selected: selected.indexOf(key) >= 0,
        }));
        for (const key of selected) {
            if (SECTION_KEYS.indexOf(key) < 0) {
                options.push({ key, name: key, selected: true });
            }
        }
        this.setData({ typeSectionOptions: options });
    },

    onNewType() {
        this.setData({ showTypeForm: true, typeForm: emptyTypeForm() });
        this.refreshTypeSections();
    },

    onEditType(event) {
        const key = event.currentTarget.dataset.key;
        const type = this.data.types.find((item) => item.typeKey === key);
        if (!type) {
            return;
        }
        this.setData({
            showTypeForm: true,
            typeForm: {
                typeKey: type.typeKey,
                typeName: type.typeName,
                defaultSections: type.defaultSections.slice(),
                sortOrder: String(type.sortOrder || 0),
            },
        });
        this.refreshTypeSections();
    },

    onTypeField(event) {
        const field = event.currentTarget.dataset.field;
        this.setData({ [`typeForm.${field}`]: event.detail.value });
    },

    onToggleTypeSection(event) {
        const key = event.currentTarget.dataset.key;
        const current = (this.data.typeForm.defaultSections || []).slice();
        const index = current.indexOf(key);
        if (index >= 0) {
            current.splice(index, 1);
        } else {
            current.push(key);
        }
        this.setData({ 'typeForm.defaultSections': current });
        this.refreshTypeSections();
    },

    async onSaveType() {
        const form = this.data.typeForm;
        const typeKey = (form.typeKey || '').trim();
        const typeName = (form.typeName || '').trim();
        if (!typeKey || !typeName) {
            wx.showToast({ title: '类型标识和名称都要填', icon: 'none' });
            return;
        }
        const result = await building.saveBuildingType({
            typeKey,
            typeName,
            defaultSections: form.defaultSections || [],
            sortOrder: Number(form.sortOrder) || 0,
        });
        if (result.error) {
            wx.showToast({ title: result.error.message, icon: 'none' });
            return;
        }
        wx.showToast({ title: '已保存', icon: 'none' });
        this.setData({ showTypeForm: false });
        this.loadSchool(this.data.schoolId);
    },

    // —— 道路导入（粘贴的 roads 数组）——
    onToggleRoadForm() {
        this.setData({ showRoadForm: !this.data.showRoadForm });
    },

    onRoadText(event) {
        this.setData({ roadText: event.detail.value });
    },

    async onReplaceRoads() {
        const text = (this.data.roadText || '').trim();
        if (!text) {
            wx.showToast({ title: '请先粘贴道路 JSON', icon: 'none' });
            return;
        }
        let roads;
        try {
            roads = JSON.parse(text);
        } catch (error) {
            wx.showToast({ title: 'JSON 解析失败', icon: 'none' });
            return;
        }
        if (!Array.isArray(roads)) {
            wx.showToast({ title: '需要是一个数组', icon: 'none' });
            return;
        }
        const result = await building.replaceRoads(this.data.schoolId, roads);
        if (result.error) {
            wx.showToast({ title: result.error.message, icon: 'none' });
            return;
        }
        wx.showToast({ title: `已替换 ${result.data} 条道路`, icon: 'none' });
        this.setData({ showRoadForm: false, roadText: '' });
    },

    // —— 导出 ——
    async onExport() {        const result = await building.exportSchool(this.data.schoolId);
        if (result.error) {
            wx.showToast({ title: result.error.message, icon: 'none' });
            return;
        }
        const text = JSON.stringify(result.data || []);
        wx.setClipboardData({
            data: text,
            success: () => wx.showToast({ title: '已复制到剪贴板', icon: 'none' }),
            fail: () => wx.showToast({ title: '复制失败，数据可能太大', icon: 'none' }),
        });
    },
});
