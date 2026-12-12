// 发帖 / 修改帖子。帖子提交后进入待审核状态，通过审查员审核才会公开。
// 提交时自动跑一次 AI 预审：不合格则弹窗告知原因，不落库。
const { post, school, upload, ai, topic } = require('../../utils/data');
const { SECTIONS, SECTION_NAMES } = require('../../utils/constants');

const BOUNTY_TYPES = [
    { key: 'none', name: '不悬赏' },
    { key: 'free', name: '免费赏金任务' },
    { key: 'paid', name: '付费热榜' },
];

const MAX_IMAGES = 9;
const MAX_TAGS = 5;
// 两次提交审核之间至少间隔 3 秒，避免连点浪费 AI token。
const SUBMIT_COOLDOWN = 3000;

// 弹层（bottom sheet）停靠高度：占窗口高度比例。
// 面板高度固定为最高档（full），靠 transform 上下移动，拖动时只改 transform 不触发重排。
const SHEET_RATIOS = { half: 0.55, full: 0.88 };
const SHEET_ORDER = ['half', 'full'];
// 露出高度低于此比例时松手直接关闭
const SHEET_CLOSE_RATIO = 0.25;
const SHEET_ANIM_MS = 260;
// 位移小于该值视为点按而不是拖动
const SHEET_MOVE_TOLERANCE = 6;

function sheetHeight(windowPx, key) {
    return Math.round(windowPx * (SHEET_RATIOS[key] || SHEET_RATIOS.half));
}

function nearestSheetSnap(visible, windowPx) {
    let best = 'half';
    let min = Infinity;
    for (const key of SHEET_ORDER) {
        const diff = Math.abs(visible - sheetHeight(windowPx, key));
        if (diff < min) {
            min = diff;
            best = key;
        }
    }
    return best;
}

function groupByCategory(list) {
    const map = {};
    const order = [];
    for (const item of list) {
        const key = item.category || '通用';
        if (!map[key]) {
            map[key] = [];
            order.push(key);
        }
        map[key].push(item);
    }
    return order.map((name) => ({ name, items: map[name] }));
}

function groupBuildings(list) {
    const map = {};
    const order = [];
    for (const item of list) {
        const key = item.typeName || '其他';
        if (!map[key]) {
            map[key] = [];
            order.push(key);
        }
        map[key].push(item);
    }
    return order.map((name) => ({ name, items: map[name] }));
}

Page({
    data: {
        postId: 0,
        editing: false,
        schoolId: 0,
        schoolName: '',
        crossSchool: false,
        sections: SECTIONS.filter((item) => item.key !== 'all'),
        section: '',
        // 建筑
        buildings: [],
        buildingId: null,
        buildingName: '',
        buildingTypeName: '',
        buildingPickerOpen: false,
        buildingKeyword: '',
        buildingGroups: [],
        // 内容
        title: '',
        content: '',
        images: [],
        // 话题
        topics: [],
        tags: [],
        topicPickerOpen: false,
        topicKeyword: '',
        topicGroups: [],
        // 赏金
        bountyTypes: BOUNTY_TYPES,
        bountyType: 'none',
        bountyAmount: '',
        // 提交
        uploading: false,
        prechecking: false,
        submitting: false,
        cooldownLeft: 0,
        // 两个弹层共用的抽屉状态（同一时间只开一个）
        sheetPx: 0,
        sheetWindowPx: 0,
        sheetSnap: 'half',
        sheetY: 0,
        sheetDragging: false,
        sheetAtTop: true,
        error: '',
    },

    onLoad(options) {
        this.lastSubmitAt = 0;
        this.sheetDrag = null;
        this.sheetBodyDrag = null;
        this.sheetField = '';
        this.init(options || {});
    },

    onUnload() {
        this.clearCooldown();
        this.clearSheetTimer();
    },

    clearCooldown() {
        if (this.cooldownTimer) {
            clearInterval(this.cooldownTimer);
            this.cooldownTimer = null;
        }
    },

    startCooldown() {
        this.clearCooldown();
        this.lastSubmitAt = Date.now();
        this.setData({ cooldownLeft: Math.ceil(SUBMIT_COOLDOWN / 1000) });
        this.cooldownTimer = setInterval(() => {
            const left = Math.ceil((this.lastSubmitAt + SUBMIT_COOLDOWN - Date.now()) / 1000);
            if (left <= 0) {
                this.clearCooldown();
                this.setData({ cooldownLeft: 0 });
                return;
            }
            this.setData({ cooldownLeft: left });
        }, 500);
    },

    async init(params) {
        const app = getApp();
        const profile = await app.ensureProfile();
        const mySchoolId = (profile && profile.school_id) || 0;
        let schoolId = Number(params.schoolId) || app.globalData.schoolId || 0;
        // 未登录或学校失效时回退到第一所学校，保证演示态也能正常选建筑。
        if (!schoolId) {
            const schools = await school.listSchools();
            const list = schools.data || [];
            schoolId = list.length ? list[0].id : 0;
        }
        const crossSchool = !!mySchoolId && !!schoolId && mySchoolId !== schoolId;

        const [mapResult, topicResult] = await Promise.all([
            school.getSchoolMap(schoolId),
            topic.listTopics(schoolId),
        ]);
        if (mapResult.error) {
            this.setData({ error: mapResult.error.message });
            return;
        }
        const info = mapResult.data;
        const buildings = info.buildings || [];
        const topics = topicResult.data || [];

        let section = params.section || '';
        // 入口可能传进非板块值（例如建筑面板的「赏金榜」筛选视图），这里只认合法板块。
        if (section && !SECTION_NAMES[section]) {
            section = '';
        }
        if (crossSchool) {
            section = 'outside';
        }
        if (!section) {
            section = 'food';
        }

        this.setData({
            schoolId,
            schoolName: (info.school && info.school.name) || '',
            crossSchool,
            buildings,
            topics,
            topicGroups: groupByCategory(topics),
            buildingGroups: groupBuildings(buildings),
            section,
        });

        if (params.buildingId && !crossSchool) {
            this.applyBuilding(Number(params.buildingId));
        }
        if (params.postId) {
            await this.loadPost(Number(params.postId));
        }
    },

    async loadPost(postId) {
        const result = await post.getPost(postId);
        if (result.error || !result.data) {
            this.setData({ error: (result.error && result.error.message) || '帖子不存在' });
            return;
        }
        const row = result.data;
        const resolved = await upload.resolveImages(row.images);
        const previews = resolved.data || [];
        const tags = Array.isArray(row.tags) ? row.tags : [];
        this.setData({
            postId,
            editing: true,
            section: row.section,
            title: row.title,
            content: row.content || '',
            tags,
            bountyType: row.bounty_type || 'none',
            bountyAmount: row.bounty_amount ? String(row.bounty_amount) : '',
            images: (row.images || []).map((path, i) => ({ path, preview: previews[i] || '' })),
        });
        this.refreshTopicGroups();
        if (row.building_id) {
            this.applyBuilding(Number(row.building_id));
        }
    },

    // ---------- 板块 ----------
    onSection(event) {
        const key = event.currentTarget.dataset.key;
        if (this.data.crossSchool) {
            wx.showToast({ title: '查看外校时只能发在校外板块', icon: 'none' });
            return;
        }
        if (key) {
            this.setData({ section: key });
        }
    },

    // ---------- 弹层：建筑 / 话题共用的 bottom sheet ----------
    // 面板高度固定为最高档像素，拖动只改 transform（不触发重排），
    // 拖动时关掉过渡让面板跟手，松手后开过渡归位。
    clearSheetTimer() {
        if (this.sheetTimer) {
            clearTimeout(this.sheetTimer);
            this.sheetTimer = null;
        }
    },

    openSheet(field, patch) {
        const info = typeof wx.getWindowInfo === 'function' ? wx.getWindowInfo() : wx.getSystemInfoSync();
        const windowPx = info.windowHeight || 667;
        const fullPx = sheetHeight(windowPx, 'full');
        this.sheetField = field;
        this.sheetClosing = false;
        this.clearSheetTimer();
        // 先整体放到屏幕外且关掉过渡，等这一帧画完再开过渡滑入：
        // 初始态和目标态落在同一帧时浏览器不会播放动画。
        this.setData(Object.assign({
            sheetWindowPx: windowPx,
            sheetPx: fullPx,
            sheetSnap: 'half',
            sheetY: fullPx,
            sheetDragging: true,
            sheetAtTop: true,
        }, patch));
        this.sheetTimer = setTimeout(() => {
            this.sheetTimer = null;
            this.snapSheetTo('half');
        }, 30);
    },

    snapSheetTo(key) {
        this.setData({
            sheetSnap: key,
            sheetDragging: false,
            sheetY: this.data.sheetPx - sheetHeight(this.data.sheetWindowPx, key),
        });
    },

    // 松手后决定停靠还是关闭
    settleSheet() {
        const visible = this.data.sheetPx - this.data.sheetY;
        if (visible < this.data.sheetWindowPx * SHEET_CLOSE_RATIO) {
            this.closeSheet();
            return;
        }
        this.snapSheetTo(nearestSheetSnap(visible, this.data.sheetWindowPx));
    },

    // 收起：先滑出屏幕，动画结束后再卸载，避免硬切
    closeSheet() {
        if (!this.sheetField || this.sheetClosing) {
            return;
        }
        this.sheetClosing = true;
        const field = this.sheetField;
        this.setData({ sheetY: this.data.sheetPx, sheetDragging: false });
        this.clearSheetTimer();
        this.sheetTimer = setTimeout(() => {
            this.sheetTimer = null;
            this.sheetClosing = false;
            this.sheetField = '';
            this.sheetDrag = null;
            this.sheetBodyDrag = null;
            this.setData(field === 'building'
                ? { buildingPickerOpen: false }
                : { topicPickerOpen: false });
        }, SHEET_ANIM_MS);
    },

    // 点遮罩空白处收起；刚拖动完松手在遮罩上时不算点按
    onSheetMaskTap() {
        if (this.sheetClosing || Date.now() - (this.sheetDragEndAt || 0) < 300) {
            return;
        }
        this.closeSheet();
    },

    // 把手 / 标题栏：拖动跟手
    onSheetStart(event) {
        const touch = event.touches && event.touches[0];
        if (!touch) {
            return;
        }
        this.sheetDrag = { startY: touch.clientY, startTranslate: this.data.sheetY, moved: false };
        this.setData({ sheetDragging: true });
    },

    onSheetMove(event) {
        const touch = event.touches && event.touches[0];
        const drag = this.sheetDrag;
        if (!touch || !drag) {
            return;
        }
        const dy = touch.clientY - drag.startY;
        if (Math.abs(dy) > SHEET_MOVE_TOLERANCE) {
            drag.moved = true;
        }
        const next = Math.max(0, Math.min(this.data.sheetPx, drag.startTranslate + dy));
        this.setData({ sheetY: next });
    },

    onSheetEnd() {
        const drag = this.sheetDrag;
        this.sheetDrag = null;
        if (!drag) {
            return;
        }
        this.sheetDragEndAt = Date.now();
        if (!drag.moved) {
            // 没位移就是点按（点标题、点关闭）：恢复过渡，不改变停靠档位
            this.setData({ sheetDragging: false });
            return;
        }
        this.settleSheet();
    },

    // 把手的点按额外处理：在两档之间切换
    onSheetGrabberEnd() {
        const drag = this.sheetDrag;
        if (drag && !drag.moved) {
            this.sheetDrag = null;
            const index = SHEET_ORDER.indexOf(this.data.sheetSnap);
            this.snapSheetTo(SHEET_ORDER[(index + 1) % SHEET_ORDER.length]);
            return;
        }
        this.onSheetEnd();
    },

    // 记录列表是否在顶部：只有停在顶部时下拉才接管手势，
    // 否则用户翻看列表时的正常下滑会被误判成收起。
    onSheetScroll(event) {
        const top = event.detail ? event.detail.scrollTop : 0;
        if (top <= 0 && !this.data.sheetAtTop) {
            this.setData({ sheetAtTop: true });
        } else if (top > 0 && this.data.sheetAtTop) {
            this.setData({ sheetAtTop: false });
        }
    },

    onSheetBodyStart(event) {
        const touch = event.touches && event.touches[0];
        if (!touch) {
            return;
        }
        this.sheetBodyDrag = { startY: touch.clientY, startTranslate: this.data.sheetY, active: false };
    },

    onSheetBodyMove(event) {
        const touch = event.touches && event.touches[0];
        const drag = this.sheetBodyDrag;
        if (!touch || !drag) {
            return;
        }
        const dy = touch.clientY - drag.startY;
        if (!drag.active) {
            if (!this.data.sheetAtTop || dy <= 0) {
                return;
            }
            drag.active = true;
            this.setData({ sheetDragging: true });
        }
        const next = Math.max(0, Math.min(this.data.sheetPx, drag.startTranslate + dy));
        this.setData({ sheetY: next });
    },

    onSheetBodyEnd() {
        const drag = this.sheetBodyDrag;
        this.sheetBodyDrag = null;
        if (!drag || !drag.active) {
            return;
        }
        this.sheetDragEndAt = Date.now();
        this.settleSheet();
    },

    // ---------- 建筑选择 ----------
    applyBuilding(buildingId) {
        const found = (this.data.buildings || []).find((item) => item.buildingId === buildingId);
        if (!found) {
            return;
        }
        this.setData({
            buildingId: found.buildingId,
            buildingName: found.name,
            buildingTypeName: found.typeName || '',
            buildingGroups: groupBuildings(this.data.buildings),
        });
    },

    onOpenBuilding() {
        if (this.data.crossSchool) {
            wx.showToast({ title: '查看外校时不能关联校内建筑', icon: 'none' });
            return;
        }
        if (!this.data.buildings.length) {
            wx.showToast({ title: '这所学校还没有建筑数据', icon: 'none' });
            return;
        }
        // 话题弹层开着时先收掉，两个弹层共用同一套抽屉状态
        if (this.data.topicPickerOpen) {
            this.setData({ topicPickerOpen: false });
        }
        this.openSheet('building', {
            buildingPickerOpen: true,
            buildingKeyword: '',
            buildingGroups: groupBuildings(this.data.buildings),
        });
    },

    onCloseBuilding() {
        this.closeSheet();
    },

    onBuildingKeyword(event) {
        const keyword = (event.detail.value || '').trim();
        const lower = keyword.toLowerCase();
        const filtered = keyword
            ? this.data.buildings.filter((item) => (item.name || '').toLowerCase().indexOf(lower) >= 0
                || (item.typeName || '').toLowerCase().indexOf(lower) >= 0)
            : this.data.buildings;
        this.setData({
            buildingKeyword: keyword,
            buildingGroups: groupBuildings(filtered),
        });
    },

    onPickBuilding(event) {
        const id = Number(event.currentTarget.dataset.id);
        if (!id) {
            return;
        }
        this.applyBuilding(id);
        this.closeSheet();
    },

    onClearBuilding() {
        this.setData({ buildingId: null, buildingName: '', buildingTypeName: '' });
    },

    // ---------- 内容 ----------
    onTitle(event) {
        this.setData({ title: event.detail.value });
    },

    onContent(event) {
        this.setData({ content: event.detail.value });
    },

    async onChooseImage() {
        const remain = MAX_IMAGES - this.data.images.length;
        if (remain <= 0) {
            wx.showToast({ title: `最多 ${MAX_IMAGES} 张图片`, icon: 'none' });
            return;
        }
        const chosen = await upload.chooseImages(remain);
        if (chosen.error) {
            wx.showToast({ title: chosen.error.message, icon: 'none' });
            return;
        }
        const files = chosen.data || [];
        if (files.length === 0) {
            return;
        }
        this.setData({ uploading: true });
        const added = [];
        for (const file of files) {
            const uploaded = await upload.uploadImage(file);
            if (uploaded.error) {
                wx.showToast({ title: uploaded.error.message, icon: 'none' });
                continue;
            }
            added.push({ path: uploaded.data, preview: file.tempFilePath });
        }
        this.setData({
            uploading: false,
            images: this.data.images.concat(added),
        });
    },

    onRemoveImage(event) {
        const index = Number(event.currentTarget.dataset.index);
        const images = this.data.images.slice();
        images.splice(index, 1);
        this.setData({ images });
    },

    // ---------- 话题 ----------
    refreshTopicGroups() {
        const selected = this.data.tags;
        const keyword = (this.data.topicKeyword || '').trim().toLowerCase();
        const source = keyword
            ? this.data.topics.filter((item) => (item.name || '').toLowerCase().indexOf(keyword) >= 0)
            : this.data.topics;
        this.setData({
            topicGroups: groupByCategory(source.map((item) => Object.assign({}, item, {
                selected: selected.indexOf(item.name) >= 0,
            }))),
        });
    },

    onOpenTopic() {
        if (this.data.buildingPickerOpen) {
            this.setData({ buildingPickerOpen: false });
        }
        this.openSheet('topic', { topicPickerOpen: true, topicKeyword: '' });
        this.refreshTopicGroups();
    },

    onCloseTopic() {
        this.closeSheet();
    },

    onTopicKeyword(event) {
        this.setData({ topicKeyword: (event.detail.value || '').trim() });
        this.refreshTopicGroups();
    },

    onToggleTopic(event) {
        const name = event.currentTarget.dataset.name;
        if (!name) {
            return;
        }
        const tags = this.data.tags.slice();
        const index = tags.indexOf(name);
        if (index >= 0) {
            tags.splice(index, 1);
        } else {
            if (tags.length >= MAX_TAGS) {
                wx.showToast({ title: `最多选择 ${MAX_TAGS} 个话题`, icon: 'none' });
                return;
            }
            tags.push(name);
        }
        this.setData({ tags });
        this.refreshTopicGroups();
    },

    onRemoveTag(event) {
        const index = Number(event.currentTarget.dataset.index);
        const tags = this.data.tags.slice();
        tags.splice(index, 1);
        this.setData({ tags });
        this.refreshTopicGroups();
    },

    // ---------- 赏金 ----------
    onBountyType(event) {
        const key = event.currentTarget.dataset.key;
        if (key) {
            this.setData({ bountyType: key });
        }
    },

    onBountyAmount(event) {
        this.setData({ bountyAmount: event.detail.value });
    },

    noop() {},

    buildPayload() {
        const building = (this.data.buildings || []).find((item) => item.buildingId === this.data.buildingId);
        // 昵称由服务端按 owner_id 从个人资料解析，这里不传。
        return {
            schoolId: this.data.schoolId,
            section: this.data.section,
            buildingId: building ? building.buildingId : null,
            buildingName: building ? building.name : '',
            title: (this.data.title || '').trim(),
            content: this.data.content || '',
            images: this.data.images.map((item) => item.path),
            tags: this.data.tags,
            bountyType: this.data.bountyType,
            bountyAmount: this.data.bountyType === 'none' ? 0 : (Number(this.data.bountyAmount) || 0),
        };
    },

    // AI 预审结论 → 展示给用户的不合格项。
    collectIssues(verdict) {
        const issues = [];
        if (verdict.violation) {
            issues.push({
                label: '内容可能违规',
                reason: verdict.violation_reason || '未说明具体原因',
            });
        }
        if (verdict.section_fit === false) {
            const suggest = SECTION_NAMES[verdict.suggest_section] || '';
            issues.push({
                label: '板块可能不符',
                reason: (verdict.section_reason || '未说明具体原因')
                    + (suggest ? `，建议改到「${suggest}」板块` : ''),
            });
        }
        return issues;
    },

    async runPrecheck(payload) {
        this.setData({ prechecking: true, error: '' });
        const result = await ai.precheckPost({ post: payload, buildings: this.data.buildings });
        this.setData({ prechecking: false });
        if (result.error) {
            // 预审本身失败（网络/额度）不能卡死用户：提示后放行，交给审查员人工判断。
            wx.showModal({
                title: 'AI 预审暂不可用',
                content: `${result.error.message}\n\n可以直接提交，由审查员人工审核。`,
                confirmText: '仍然提交',
                cancelText: '返回修改',
                success: (res) => {
                    if (res.confirm) {
                        this.doSubmit(payload, null);
                    }
                },
            });
            return;
        }
        const verdict = result.data || {};
        const issues = this.collectIssues(verdict);
        if (issues.length === 0) {
            this.doSubmit(payload, verdict);
            return;
        }
        const lines = issues.map((item, index) => `${index + 1}. ${item.label}\n　　${item.reason}`);
        if (verdict.summary) {
            lines.push(`\nAI 结论：${verdict.summary}`);
        }
        wx.showModal({
            title: 'AI 预审未通过',
            content: lines.join('\n'),
            confirmText: '返回修改',
            cancelText: '仍然提交',
            success: (res) => {
                if (res.cancel) {
                    this.doSubmit(payload, verdict);
                }
            },
        });
    },

    async doSubmit(payload, verdict) {
        this.setData({ submitting: true, error: '' });
        let result;
        if (this.data.editing) {
            result = await post.updatePost(this.data.postId, {
                title: payload.title,
                content: payload.content,
                images: payload.images,
                tags: payload.tags,
                building_id: payload.buildingId,
                building_name_snapshot: payload.buildingName,
                section: payload.section,
                bounty_type: payload.bountyType,
                bounty_amount: payload.bountyAmount,
            });
        } else {
            result = await post.createPost(payload);
        }
        this.setData({ submitting: false });
        if (result.error) {
            this.setData({ error: result.error.message });
            return;
        }

        // 把预审结论一并存下来，方便审查员参考。
        const created = result.data && result.data[0] ? result.data[0] : null;
        const targetId = this.data.editing ? this.data.postId : (created && created.id);
        if (targetId && verdict) {
            await post.updatePost(targetId, { precheck: verdict });
        }

        wx.showModal({
            title: '已提交审核',
            content: '审查员通过后帖子才会公开显示。',
            showCancel: false,
            success: () => {
                wx.navigateBack();
            },
        });
    },

    async onSubmit() {
        if (this.data.submitting || this.data.prechecking || this.data.uploading) {
            return;
        }
        const payload = this.buildPayload();
        if (!payload.title) {
            wx.showToast({ title: '先写标题再提交', icon: 'none' });
            return;
        }
        if (!payload.content && payload.images.length === 0) {
            wx.showToast({ title: '先写正文再提交', icon: 'none' });
            return;
        }
        if (payload.section === 'outside' && payload.buildingId) {
            wx.showToast({ title: '校外板块不能关联校内建筑', icon: 'none' });
            return;
        }
        // 距上次提交不足 3 秒直接拦下，避免连点重复消耗 AI token。
        const elapsed = Date.now() - (this.lastSubmitAt || 0);
        if (elapsed < SUBMIT_COOLDOWN) {
            const left = Math.ceil((SUBMIT_COOLDOWN - elapsed) / 1000);
            wx.showToast({ title: `请 ${left} 秒后再提交`, icon: 'none' });
            return;
        }
        this.startCooldown();
        await this.runPrecheck(payload);
    },
});
