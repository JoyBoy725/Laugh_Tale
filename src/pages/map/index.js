// 地图页：建筑多边形 + 点击命中 + 板块面板。
// 微信 map 的 polygons 没有独立点击事件，所以用 bind:tap 拿到经纬度后自己做射线法命中判断；
// 同时在每栋建筑中心放一个只带文字标签的 marker，作为点击兜底与名称标注。
const { school, post, detail } = require('../../utils/data');
const { hitTest } = require('../../utils/geo');
const { decoratePosts } = require('../../utils/decorate');
const { formatPrice } = require('../../utils/format');
const { MAP_SECTIONS, BOUNTY_TAB, DETAIL_TAB } = require('../../utils/constants');

// 学校数据里没配中心坐标时的兜底（GCJ-02）。
// 正常情况下 latitude / longitude 都来自 school 表的 center_lat / center_lng，
// 这里是数据缺失（新建学校还没填坐标）才用到的最后一道兜底 —— 只是一个任意选的示例点。
const DEFAULT_CENTER = { latitude: 31.283, longitude: 121.501 };

// 微信 map 组件的颜色只认 6 位 / 8 位十六进制，**真机不认 rgba()**。
// 官方文档「Bug & Tip」第 2 条：「地图中的颜色值 color/borderColor/bgColor 等需使用
// 6 位（8 位）十六进制表示，8 位时后两位表示 alpha 值，如：#000000AA」。
// 开发者工具的 Chromium 内核容错好，rgba() 能正常显示 —— 所以「电脑上正常、手机上全黑」。
// 写 rgba() 时真机会把填充解析成不透明纯色：建筑全黑、文字标签背景全黑。
// 透明度一律走这个函数转成 8 位十六进制，别再手写 rgba()。
function withAlpha(hex, alpha) {
    const value = Math.max(0, Math.min(255, Math.round(alpha * 255)));
    const suffix = value.toString(16).toUpperCase();
    return `${hex}${suffix.length < 2 ? `0${suffix}` : suffix}`;
}

const POLYGON_STYLE = { strokeWidth: 2, strokeColor: '#111111', fillColor: withAlpha('#111111', 0.06) };
const POLYGON_ACTIVE = { strokeWidth: 3, strokeColor: '#111111', fillColor: withAlpha('#111111', 0.22) };
// 建筑名标签：白底 90% 不透明。背景色同样必须走十六进制 + alpha。
const LABEL_COLOR = '#111111';
const LABEL_BG = withAlpha('#FFFFFF', 0.9);
// 道路只是底图装饰，不可点击；不同类型用线宽和虚线区分。
const ROAD_STYLES = {
    road: { color: '#C4C4C9', width: 4, dottedLine: false },
    path: { color: '#D0D0D5', width: 2, dottedLine: true },
    water: { color: '#BFC7D1', width: 3, dottedLine: false },
    green: { color: '#C9D1C6', width: 3, dottedLine: false },
};

Page({
    data: {
        authState: 'checking',
        schoolId: 0,
        schoolName: '',
        mySchoolId: 0,
        latitude: DEFAULT_CENTER.latitude,
        longitude: DEFAULT_CENTER.longitude,
        scale: 16,
        buildings: [],
        polygons: [],
        polylines: [],
        markers: [],
        showLocation: false,
        panelVisible: false,
        aiCollapseToken: 0,
        selected: null,
        activeSection: '',
        posts: [],
        loadingPosts: false,
        hasMore: false,
        // 「详情」板块：分类和条目一次取完，切分类是纯前端筛选
        detailGroups: [],
        detailItems: [],
        detailActiveGroupId: 0,
        detailLoading: false,
        detailError: '',
        error: '',
    },

    onShow() {
        // 回到本页：清掉「跳转离开」标记
        this.leaving = false;
        this.syncAuth();
    },

    // 页面不可见时把弹窗收起来，但只在「切 tab」时收。
    // 从本页 navigateTo 出去的（看帖子、发帖、切换学校）要保留状态，
    // 否则用户看完帖子回来发现建筑面板没了，得重新找那栋楼。
    onHide() {
        const leaving = this.leaving;
        this.leaving = false;
        if (leaving) {
            return;
        }
        // 页面已经不在屏幕上，收起时不播动画：直接卸载建筑抽屉
        const ai = this.selectComponent('#aiAsk');
        if (ai && ai.collapse) {
            ai.collapse();
        }
        if (this.data.panelVisible) {
            this.closePanel();
        }
    },

    // 从本页跳转新页面：标记一下，让 onHide 知道这次不是切 tab
    leave(url) {
        this.leaving = true;
        wx.navigateTo({ url });
    },

    // 页面级登录入口：转发给登录组件，组件内部走同一套微信登录逻辑。
    onLoginTap() {
        const panel = this.selectComponent('#loginPanel');
        if (panel && panel.onLogin) {
            return panel.onLogin();
        }
        return null;
    },

    async syncAuth() {
        const app = getApp();
        const session = await app.ensureSession();
        if (!session) {
            this.setData({ authState: 'signed-out' });
            return;
        }
        const profile = await app.ensureProfile();
        this.setData({
            authState: 'signed-in',
            mySchoolId: (profile && profile.school_id) || 0,
        });
        await this.resolveSchool();
    },

    // 确定当前学校：已选 > 认证学校 > 列表第一所。
    async resolveSchool() {
        const app = getApp();
        const listResult = await school.listSchools();
        if (listResult.error) {
            this.setData({ error: listResult.error.message });
            return;
        }
        const list = listResult.data || [];
        if (list.length === 0) {
            this.setData({ error: '还没有学校数据' });
            return;
        }
        let schoolId = app.globalData.schoolId;
        if (!schoolId || !list.some((item) => item.id === schoolId)) {
            schoolId = app.globalData.mySchoolId || list[0].id;
            if (!list.some((item) => item.id === schoolId)) {
                schoolId = list[0].id;
            }
            app.setSchoolId(schoolId);
        }
        if (schoolId === this.data.schoolId && this.data.buildings.length > 0) {
            if (this.data.panelVisible) {
                await this.loadPosts(1);
            }
            await this.consumePendingBuilding();
            return;
        }
        await this.loadMap(schoolId);
        await this.consumePendingBuilding();
    },

    // 其他页面（社区、我的、开发者维护页）请求在地图上定位某栋建筑。
    // 可选带上 pendingSection：打开抽屉后直接切到那个板块（开发者预览详情用）。
    async consumePendingBuilding() {
        const app = getApp();
        const pending = app.globalData.pendingBuildingId;
        const section = app.globalData.pendingSection || '';
        // 两个标记一起清：只清了建筑、留着板块的话，下次跳建筑会误停在旧板块
        app.globalData.pendingBuildingId = null;
        app.globalData.pendingSection = null;
        if (!pending) {
            return;
        }
        const building = (this.data.buildings || []).find((item) => item.buildingId === Number(pending));
        if (!building) {
            wx.showToast({ title: '这栋建筑不在当前学校', icon: 'none' });
            return;
        }
        if (building.center) {
            this.setData({
                latitude: building.center.latitude,
                longitude: building.center.longitude,
            });
        }
        await this.selectBuilding(building, section);
    },

    async loadMap(schoolId) {
        const result = await school.getSchoolMap(schoolId);
        if (result.error) {
            this.setData({ error: result.error.message });
            return;
        }
        const info = result.data;
        const infoSchool = info.school || {};
        const polylines = [];
        for (const road of (info.roads || [])) {
            if (!road.points || road.points.length < 2) {
                continue;
            }
            const style = ROAD_STYLES[road.kind] || ROAD_STYLES.road;
            polylines.push({
                points: road.points,
                color: style.color,
                width: style.width,
                dottedLine: style.dottedLine,
                arrowLine: false,
            });
        }
        this.setData({
            schoolId,
            schoolName: infoSchool.name || '',
            buildings: info.buildings || [],
            polylines,
            latitude: Number(infoSchool.center_lat) || DEFAULT_CENTER.latitude,
            longitude: Number(infoSchool.center_lng) || DEFAULT_CENTER.longitude,
            scale: Number(infoSchool.default_scale) || 16,
            selected: null,
            panelVisible: false,
            posts: [],
            error: '',
        });
        this.refreshShapes(null);
    },

    // 根据当前选中的建筑重建多边形与标签。
    refreshShapes(selectedId) {
        const polygons = [];
        const markers = [];
        for (const item of (this.data.buildings || [])) {
            if (!item.points || item.points.length < 3) {
                continue;
            }
            const style = item.buildingId === selectedId ? POLYGON_ACTIVE : POLYGON_STYLE;
            polygons.push({
                points: item.points,
                strokeWidth: style.strokeWidth,
                strokeColor: style.strokeColor,
                fillColor: style.fillColor,
            });
            if (item.center) {
                markers.push({
                    id: item.buildingId,
                    latitude: item.center.latitude,
                    longitude: item.center.longitude,
                    iconPath: '/assets/marker-dot.png',
                    width: 1,
                    height: 1,
                    label: {
                        content: item.name,
                        color: LABEL_COLOR,
                        fontSize: 11,
                        bgColor: LABEL_BG,
                        padding: 4,
                        borderRadius: 3,
                    },
                });
            }
        }
        this.setData({ polygons, markers });
    },

    onMapTap(event) {
        const tap = event.detail || {};
        const point = { latitude: Number(tap.latitude), longitude: Number(tap.longitude) };
        if (!Number.isFinite(point.latitude) || !Number.isFinite(point.longitude)) {
            return;
        }
        const hit = hitTest(point, this.data.buildings || []);
        if (hit) {
            this.selectBuilding(hit);
        } else {
            this.dismissPanel();
        }
    },

    onMarkerTap(event) {
        this.selectById(event.detail && event.detail.markerId);
    },

    onLabelTap(event) {
        this.selectById(event.detail && event.detail.markerId);
    },

    selectById(buildingId) {
        const building = (this.data.buildings || []).find((item) => item.buildingId === Number(buildingId));
        if (building) {
            this.selectBuilding(building);
        }
    },

    // preferredSection：打开后直接停在哪个板块。开发者从维护页预览详情时传 DETAIL_TAB。
    async selectBuilding(building, preferredSection) {
        if (!building) {
            return;
        }
        // 建筑抽屉与 AI 对话框互斥：打开抽屉时先让 AI 收起，避免互相遮挡
        const panel = this.selectComponent('#sectionPanel');
        const reset = {
            selected: building,
            aiCollapseToken: this.data.aiCollapseToken + 1,
            posts: [],
            activeSection: '',
            detailGroups: [],
            detailItems: [],
            detailActiveGroupId: 0,
            detailLoading: false,
            detailError: '',
        };
        // 换了一栋楼：详情缓存作废
        this.detailLoadedFor = 0;
        if (panel && panel.reveal) {
            // 抽屉已在关闭动画中又选了新建筑：重新展开，不重建
            this.setData(reset);
            panel.reveal();
        } else {
            this.setData(Object.assign({}, reset, { panelVisible: true }));
        }
        this.refreshShapes(building.buildingId);

        // 合并过的建筑，历史帖子也要算进来。
        const family = await school.buildingFamily(building.buildingId);
        this.familyIds = (!family.error && Array.isArray(family.data) && family.data.length > 0)
            ? family.data
            : [building.buildingId];

        const sections = Array.isArray(building.sections) ? building.sections : [];
        const first = MAP_SECTIONS.find((key) => sections.indexOf(key) >= 0) || MAP_SECTIONS[0];
        // 详情 / 赏金榜是独立视图，任何建筑都能看，所以允许直接指定
        const wanted = preferredSection === DETAIL_TAB || preferredSection === BOUNTY_TAB
            ? preferredSection
            : first;
        this.setData({ activeSection: wanted });
        await this.loadPosts(1);
    },

    async loadPosts(page) {
        const { selected, activeSection, schoolId } = this.data;
        if (!selected || !activeSection || !schoolId) {
            return;
        }
        // 详情不是板块，没有帖子可取
        if (activeSection === DETAIL_TAB) {
            await this.loadDetail();
            return;
        }
        this.setData({ loadingPosts: true });
        // 赏金榜是筛选视图：列出这栋建筑（及其合并过的历史建筑）下所有赏金任务，不限板块。
        const isBounty = activeSection === BOUNTY_TAB;
        const result = await post.listPosts({
            schoolId,
            buildingIds: this.familyIds || [selected.buildingId],
            section: isBounty ? 'all' : activeSection,
            bountyOnly: isBounty,
            status: 'approved',
            sort: 'latest',
            page,
        });
        if (result.error) {
            this.setData({ loadingPosts: false, error: result.error.message });
            return;
        }
        const rows = result.data || [];
        const list = await decoratePosts(rows);
        const posts = page === 1 ? list : this.data.posts.concat(list);
        this.page = page;
        this.setData({
            posts,
            loadingPosts: false,
            hasMore: rows.length >= post.PAGE_SIZE,
        });
    },

    // 「详情」板块：分类和条目一次取完，之后切分类是纯前端筛选。
    // 只在第一次切到详情时取；同一栋楼再切回来直接用缓存。
    async loadDetail() {
        const selected = this.data.selected;
        if (!selected) {
            return;
        }
        if (this.detailLoadedFor === selected.buildingId) {
            return;
        }
        this.setData({ detailLoading: true, detailError: '' });
        const [groupResult, itemResult] = await Promise.all([
            detail.listGroups(selected.buildingId),
            detail.listItems(selected.buildingId),
        ]);
        if (groupResult.error) {
            this.setData({ detailLoading: false, detailError: groupResult.error.message });
            return;
        }
        if (itemResult.error) {
            this.setData({ detailLoading: false, detailError: itemResult.error.message });
            return;
        }
        const groups = groupResult.data || [];
        const items = (itemResult.data || []).map((row) => ({
            id: row.id,
            groupId: row.group_id,
            name: row.name,
            summary: row.summary || '',
            priceText: formatPrice(row.price),
        }));
        // 保持当前选中的分类；分类不在了就退回第一个（常见问题固定排第一）
        let activeGroupId = this.data.detailActiveGroupId;
        if (!groups.some((group) => group.id === activeGroupId)) {
            activeGroupId = groups.length ? groups[0].id : 0;
        }
        this.detailLoadedFor = selected.buildingId;
        this.setData({
            detailGroups: groups,
            detailItems: items,
            detailActiveGroupId: activeGroupId,
            detailLoading: false,
            detailError: '',
        });
    },

    onSectionChange(event) {
        const section = event.detail && event.detail.section;
        if (!section || section === this.data.activeSection) {
            return;
        }
        this.setData({ activeSection: section, posts: [] });
        this.loadPosts(1);
    },

    // 详情：切换侧边分类（纯前端筛选，不请求）
    onDetailGroup(event) {
        const groupId = Number(event.detail && event.detail.groupId);
        if (groupId && groupId !== this.data.detailActiveGroupId) {
            this.setData({ detailActiveGroupId: groupId });
        }
    },

    // 详情：点条目进条目详情页 —— 这是详情板块里唯一会跳出新页面的地方
    onDetailItem(event) {
        const itemId = Number(event.detail && event.detail.itemId);
        const selected = this.data.selected;
        if (!itemId || !selected) {
            return;
        }
        // 从本页跳出去要标记一下，让 onHide 知道这次不是切 tab，回来时抽屉保持原样
        this.leave(`/pages/building/item?id=${itemId}`
            + `&buildingName=${encodeURIComponent(selected.name)}`);
    },

    onLoadMore() {
        if (this.data.loadingPosts || !this.data.hasMore) {
            return;
        }
        this.loadPosts((this.page || 1) + 1);
    },

    // closePanel 是组件动画结束后回传的事件：此时才真正卸载
    closePanel() {
        this.detailLoadedFor = 0;
        this.setData({
            panelVisible: false,
            selected: null,
            posts: [],
            detailGroups: [],
            detailItems: [],
            detailActiveGroupId: 0,
            detailLoading: false,
            detailError: '',
        });
        this.refreshShapes(null);
    },

    // 请求收起（点地图空白处、AI 展开时）：优先走组件的滑出动画，避免硬切
    dismissPanel() {
        if (!this.data.panelVisible) {
            return;
        }
        const panel = this.selectComponent('#sectionPanel');
        if (panel && panel.close) {
            panel.close();
            return;
        }
        this.closePanel();
    },

    // AI 要展开时先收起建筑抽屉（带滑出动画），两个弹窗不同时占屏
    onAiExpand() {
        this.dismissPanel();
    },

    onCreatePost(event) {
        const payload = (event && event.detail) || {};
        const selected = this.data.selected;
        let section = payload.section || this.data.activeSection || '';
        // 赏金榜 / 详情都是筛选视图，不是 post.section 的合法取值：
        // 改用这栋建筑的首个已配置板块
        if (section === BOUNTY_TAB || section === DETAIL_TAB) {
            const enabled = selected && Array.isArray(selected.sections) ? selected.sections : [];
            section = MAP_SECTIONS.find((key) => enabled.indexOf(key) >= 0) || MAP_SECTIONS[0];
        }
        const params = [`schoolId=${this.data.schoolId}`];
        if (selected) {
            params.push(`buildingId=${selected.buildingId}`);
            params.push(`buildingName=${encodeURIComponent(selected.name)}`);
        }
        if (section) {
            params.push(`section=${section}`);
        }
        this.leave(`/pages/post/create?${params.join('&')}`);
    },

    onTapPost(event) {
        const id = event.detail && event.detail.id;
        if (id) {
            this.leave(`/pages/post/detail?id=${id}`);
        }
    },

    // 点卡片上的昵称进用户空间
    onTapOwner(event) {
        const ownerId = event.detail && event.detail.ownerId;
        if (ownerId) {
            this.leave(`/pages/user/index?id=${ownerId}`);
        }
    },

    onSwitchSchool() {
        this.leave('/pages/school/switch');
    },

    onSignedIn() {
        this.setData({ authState: 'checking' });
        this.syncAuth();
    },

    onLocate() {
        wx.getLocation({
            type: 'gcj02',
            success: (result) => {
                this.setData({
                    latitude: result.latitude,
                    longitude: result.longitude,
                    scale: 17,
                    showLocation: true,
                });
            },
            fail: () => {
                wx.showToast({ title: '没有拿到定位权限', icon: 'none' });
            },
        });
    },

    // AI 回答里的引用：详情条目进条目详情页，帖子直接看详情，建筑在地图上定位并打开面板。
    onTapCite(event) {
        const cite = event.detail || {};
        if (cite.type === 'detail') {
            const query = [`id=${cite.id}`];
            if (cite.buildingName) {
                query.push(`buildingName=${encodeURIComponent(cite.buildingName)}`);
            }
            this.leave(`/pages/building/item?${query.join('&')}`);
            return;
        }
        if (cite.type === 'post') {
            this.leave(`/pages/post/detail?id=${cite.id}`);
            return;
        }
        if (cite.type === 'building') {
            const building = (this.data.buildings || []).find((item) => item.buildingId === Number(cite.id));
            if (!building) {
                wx.showToast({ title: '这栋建筑不在当前学校', icon: 'none' });
                return;
            }
            if (building.center) {
                this.setData({
                    latitude: building.center.latitude,
                    longitude: building.center.longitude,
                });
            }
            this.selectBuilding(building);
        }
    },
});
