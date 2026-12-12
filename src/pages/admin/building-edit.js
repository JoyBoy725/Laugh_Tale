// 建筑新增 / 改版（仅开发者）。
// 每次保存都会写入一个新的 building_version，旧版本自动截止，
// 所以改名、换用途、换轮廓都不会影响已经发出去的帖子。
const { school, building } = require('../../utils/data');
const { SECTION_NAMES } = require('../../utils/constants');
const { polygonArea } = require('../../utils/geo');

const SECTION_KEYS = ['food', 'study', 'admin', 'life', 'outside'];

// 轮廓支持三种写法：JSON [[lng,lat],...]、JSON [{lat,lng},...]、每行一个「经度,纬度」。
function parseOutline(text) {
    const raw = (text || '').trim();
    if (!raw) {
        return { error: '请先填写轮廓坐标' };
    }
    let list = null;
    if (raw.charAt(0) === '[') {
        try {
            list = JSON.parse(raw);
        } catch (error) {
            return { error: 'JSON 解析失败，请检查括号和逗号' };
        }
    } else {
        list = raw.split(/\r?\n/)
            .map((line) => line.trim())
            .filter((line) => line.length > 0)
            .map((line) => line.split(/[\s,，]+/));
    }
    if (!Array.isArray(list)) {
        return { error: '轮廓格式不对' };
    }
    const points = [];
    for (const item of list) {
        let lng;
        let lat;
        if (Array.isArray(item)) {
            lng = Number(item[0]);
            lat = Number(item[1]);
        } else if (item && typeof item === 'object') {
            if (item.lng !== undefined) {
                lng = Number(item.lng);
                lat = Number(item.lat);
            } else if (item.longitude !== undefined) {
                lng = Number(item.longitude);
                lat = Number(item.latitude);
            }
        }
        if (!Number.isFinite(lng) || !Number.isFinite(lat)) {
            return { error: '有坐标不是数字，注意顺序是「经度, 纬度」' };
        }
        if (lat < -90 || lat > 90 || lng < -180 || lng > 180) {
            return { error: '有坐标超出经纬度范围' };
        }
        points.push([lng, lat]);
    }
    if (points.length < 3) {
        return { error: '至少需要 3 个顶点' };
    }
    return { points };
}

Page({
    data: {
        loading: true,
        schoolId: 0,
        schoolName: '',
        buildingId: 0,
        types: [],
        typeNames: [],
        typeIndex: 0,
        sections: [],
        sectionOptions: [],
        customSection: '',
        name: '',
        code: '',
        description: '',
        changeNote: '',
        outlineText: '',
        outlineInfo: '',
        saving: false,
        error: '',
    },

    onLoad(options) {
        this.init(options || {});
    },

    async init(params) {
        const app = getApp();
        await app.ensureProfile();
        if (!app.isDeveloper()) {
            this.setData({ loading: false, error: '只有开发者可以维护建筑数据' });
            return;
        }
        const schoolId = Number(params.schoolId) || app.globalData.schoolId || 0;
        const result = await school.getSchoolMap(schoolId);
        if (result.error) {
            this.setData({ loading: false, error: result.error.message });
            return;
        }
        const info = result.data;
        const types = info.types || [];
        const buildings = info.buildings || [];
        let buildingId = Number(params.buildingId) || 0;
        const current = buildingId ? buildings.find((item) => item.buildingId === buildingId) : null;
        if (!current) {
            buildingId = 0;
        }
        const typeIndex = current
            ? Math.max(0, types.findIndex((item) => item.type_key === current.typeKey))
            : 0;
        const defaultSections = (types[typeIndex] && types[typeIndex].default_sections) || [];
        this.setData({
            loading: false,
            schoolId,
            schoolName: (info.school && info.school.name) || '',
            buildingId,
            types,
            typeNames: types.map((item) => item.type_name),
            typeIndex,
            sections: current ? (current.sections || []).slice() : defaultSections.slice(),
            name: current ? current.name : '',
            code: current ? current.code : '',
            description: current ? current.description : '',
            outlineText: current
                ? JSON.stringify(current.points.map((point) => [
                    Number(point.longitude.toFixed(7)),
                    Number(point.latitude.toFixed(7)),
                ]))
                : '',
            error: '',
        });
        this.refreshSectionOptions();
        this.refreshOutlineInfo();
    },

    // WXML 不能调用 indexOf，选中状态在这里算好。
    refreshSectionOptions() {
        const selected = this.data.sections || [];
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
        this.setData({ sectionOptions: options });
    },

    refreshOutlineInfo() {
        const parsed = parseOutline(this.data.outlineText);
        if (parsed.error) {
            this.setData({ outlineInfo: '' });
            return parsed;
        }
        const points = parsed.points;
        let sumLng = 0;
        let sumLat = 0;
        for (const point of points) {
            sumLng += point[0];
            sumLat += point[1];
        }
        const centerLng = sumLng / points.length;
        const centerLat = sumLat / points.length;
        const ring = points.map((point) => ({ longitude: point[0], latitude: point[1] }));
        const area = polygonArea(ring) * 111320 * 111320 * Math.cos((centerLat * Math.PI) / 180);
        this.setData({
            outlineInfo: `${points.length} 个顶点 · 中心 ${centerLat.toFixed(6)}, ${centerLng.toFixed(6)} · 约 ${Math.round(area)} 平方米`,
        });
        return parsed;
    },

    onTypeChange(event) {
        const typeIndex = Number(event.detail.value) || 0;
        const type = this.data.types[typeIndex];
        const patch = { typeIndex };
        if (!this.data.buildingId && type) {
            // 新建时跟随类型默认板块；改版时保留已有板块，避免误覆盖。
            patch.sections = (type.default_sections || []).slice();
        }
        this.setData(patch);
        this.refreshSectionOptions();
    },

    onToggleSection(event) {
        const key = event.currentTarget.dataset.key;
        const sections = (this.data.sections || []).slice();
        const index = sections.indexOf(key);
        if (index >= 0) {
            sections.splice(index, 1);
        } else {
            sections.push(key);
        }
        this.setData({ sections });
        this.refreshSectionOptions();
    },

    onCustomSection(event) {
        this.setData({ customSection: event.detail.value });
    },

    onAddCustomSection() {
        const key = (this.data.customSection || '').trim();
        if (!key) {
            return;
        }
        const sections = (this.data.sections || []).slice();
        if (sections.indexOf(key) < 0) {
            sections.push(key);
        }
        this.setData({ sections, customSection: '' });
        this.refreshSectionOptions();
    },

    onField(event) {
        const field = event.currentTarget.dataset.field;
        this.setData({ [field]: event.detail.value });
    },

    onOutlineInput(event) {
        this.setData({ outlineText: event.detail.value });
    },

    onPasteOutline() {
        wx.getClipboardData({
            success: (res) => {
                this.setData({ outlineText: res.data || '' });
                this.refreshOutlineInfo();
            },
            fail: () => wx.showToast({ title: '读取剪贴板失败', icon: 'none' }),
        });
    },

    onCheckOutline() {
        const parsed = this.refreshOutlineInfo();
        if (parsed.error) {
            wx.showToast({ title: parsed.error, icon: 'none' });
            return;
        }
        wx.showToast({ title: '轮廓可用', icon: 'none' });
    },

    async onSave() {
        if (this.data.saving) {
            return;
        }
        const name = (this.data.name || '').trim();
        if (!name) {
            this.setData({ error: '请填写建筑名称' });
            return;
        }
        const parsed = this.refreshOutlineInfo();
        if (parsed.error) {
            this.setData({ error: parsed.error });
            return;
        }
        const type = this.data.types[this.data.typeIndex];
        if (!type) {
            this.setData({ error: '请先选择建筑类型' });
            return;
        }
        this.setData({ saving: true, error: '' });
        const result = await building.saveBuilding({
            schoolId: this.data.schoolId,
            buildingId: this.data.buildingId || null,
            code: (this.data.code || '').trim(),
            name,
            typeKey: type.type_key,
            sections: this.data.sections,
            outline: parsed.points,
            description: (this.data.description || '').trim(),
            changeNote: (this.data.changeNote || '').trim(),
        });
        this.setData({ saving: false });
        if (result.error) {
            this.setData({ error: result.error.message });
            return;
        }
        wx.showToast({ title: '已保存', icon: 'none' });
        setTimeout(() => wx.navigateBack(), 500);
    },
});
