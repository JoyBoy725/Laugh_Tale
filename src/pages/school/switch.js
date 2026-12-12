// 学校切换：手动选择，或按当前定位找最近的学校。
// 切换只改变「正在查看的学校」，不影响认证绑定的学校；查看外校时发帖只能选「校外」板块。
const { school } = require('../../utils/data');
const { EMPTY_SECTION_TEXT } = require('../../utils/constants');

const EARTH_RADIUS = 6371000;

function distanceMeters(a, b) {
    const toRad = (value) => (value * Math.PI) / 180;
    const dLat = toRad(b.latitude - a.latitude);
    const dLng = toRad(b.longitude - a.longitude);
    const lat1 = toRad(a.latitude);
    const lat2 = toRad(b.latitude);
    const h = Math.sin(dLat / 2) * Math.sin(dLat / 2)
        + Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLng / 2) * Math.sin(dLng / 2);
    return 2 * EARTH_RADIUS * Math.asin(Math.min(1, Math.sqrt(h)));
}

function distanceText(meters) {
    if (!Number.isFinite(meters)) {
        return '';
    }
    if (meters < 1000) {
        return `${Math.round(meters)} 米`;
    }
    return `${(meters / 1000).toFixed(1)} 公里`;
}

Page({
    data: {
        loading: true,
        schools: [],
        currentId: 0,
        mySchoolId: 0,
        locating: false,
        error: '',
        keyword: '',
        emptyText: EMPTY_SECTION_TEXT,
    },

    onShow() {
        this.load();
    },

    async load() {
        const app = getApp();
        const profile = await app.ensureProfile();
        const result = await school.listSchools();
        if (result.error) {
            this.setData({ loading: false, error: result.error.message });
            return;
        }
        this.rawSchools = result.data || [];
        this.setData({
            loading: false,
            schools: this.decorate(this.rawSchools),
            currentId: app.globalData.schoolId || 0,
            mySchoolId: (profile && profile.school_id) || 0,
            error: '',
        });
    },

    // 按关键词过滤：匹配学校全称、简称或城市。空关键词返回全部。
    onKeyword(event) {
        const keyword = (event.detail.value || '').trim();
        const source = this.rawSchools || [];
        const lower = keyword.toLowerCase();
        const filtered = keyword
            ? source.filter((item) => {
                const name = (item.name || '').toLowerCase();
                const shortName = (item.short_name || '').toLowerCase();
                const city = (item.city || '').toLowerCase();
                return name.indexOf(lower) >= 0 || shortName.indexOf(lower) >= 0 || city.indexOf(lower) >= 0;
            })
            : source;
        this.setData({ keyword, schools: this.decorate(filtered) });
    },

    // 把上一次定位算出的距离套回列表。
    decorate(list) {
        const distances = this.distances || {};
        return list.map((item) => ({
            id: item.id,
            name: item.name,
            shortName: item.short_name || '',
            city: item.city || '',
            distanceText: distanceText(distances[item.id]),
        }));
    },

    onSelect(event) {
        const id = Number(event.currentTarget.dataset.id);
        if (!id) {
            return;
        }
        getApp().setSchoolId(id);
        wx.showToast({ title: '已切换', icon: 'none' });
        this.goBack();
    },

    goBack() {
        const pages = getCurrentPages();
        if (pages.length > 1) {
            wx.navigateBack({ delta: 1 });
            return;
        }
        wx.switchTab({ url: '/pages/map/index' });
    },

    // 按当前定位找最近的学校并切换过去。
    onLocate() {
        if (this.data.locating) {
            return;
        }
        this.setData({ locating: true, error: '' });
        wx.getLocation({
            type: 'gcj02',
            success: (result) => {
                const distances = {};
                let nearestId = 0;
                let nearest = Infinity;
                // 必须遍历全部学校而不是当前过滤后的列表，否则搜索时定位会漏掉其他学校。
                for (const source of (this.rawSchools || [])) {
                    if (source.center_lat === null || source.center_lng === null) {
                        continue;
                    }
                    const meters = distanceMeters(
                        { latitude: result.latitude, longitude: result.longitude },
                        { latitude: Number(source.center_lat), longitude: Number(source.center_lng) },
                    );
                    distances[source.id] = meters;
                    if (meters < nearest) {
                        nearest = meters;
                        nearestId = source.id;
                    }
                }
                this.distances = distances;
                this.setData({
                    locating: false,
                    schools: this.decorate(this.rawSchools || []),
                });
                if (!nearestId) {
                    this.setData({ error: '没有找到带坐标的学校' });
                    return;
                }
                const nearestName = (this.rawSchools || []).find((row) => row.id === nearestId);
                wx.showModal({
                    title: '最近的学校',
                    content: `「${nearestName ? nearestName.name : ''}」距离你约 ${distanceText(nearest)}，切换过去吗？`,
                    success: (res) => {
                        if (res.confirm) {
                            getApp().setSchoolId(nearestId);
                            this.goBack();
                        }
                    },
                });
            },
            fail: () => {
                this.setData({ locating: false, error: '没有拿到定位权限' });
            },
        });
    },
});
