// 审查台：待审队列 + AI 批量审核 + 人工判定。
// 平台没有服务端 worker，AI 审核必须由审查员在这里触发；AI 只给结论，是否发布由人工决定。
const { review, school, ai, config } = require('../../utils/data');
const { decoratePosts } = require('../../utils/decorate');
const { SECTIONS, SECTION_NAMES } = require('../../utils/constants');
const { formatDateTime } = require('../../utils/format');

const PAGE_SIZE = 20;

function verdictView(verdict, buildings) {
    if (!verdict || typeof verdict !== 'object') {
        return null;
    }
    const suggest = (buildings || []).find((item) => item.buildingId === Number(verdict.suggest_building_id));
    return {
        violation: !!verdict.violation,
        violationReason: verdict.violation_reason || '',
        sectionFit: !!verdict.section_fit,
        sectionReason: verdict.section_reason || '',
        suggestSectionName: SECTION_NAMES[verdict.suggest_section] || '',
        suggestBuildingId: verdict.suggest_building_id ? Number(verdict.suggest_building_id) : null,
        suggestBuildingName: suggest ? suggest.name : '',
        confidence: verdict.confidence || '',
        needsManual: !!verdict.needs_manual,
        summary: verdict.summary || '',
    };
}

function logView(row) {
    if (row.action === 'ai_batch') {
        const verdict = row.ai_result || {};
        return {
            id: row.id,
            text: `AI 批量审核 · ${row.reviewer_name || '审查员'}`,
            detail: `${verdict.summary || '（无摘要）'} · 把握度 ${row.decision || '-'}`,
            timeText: formatDateTime(row.created_at),
        };
    }
    return {
        id: row.id,
        text: `人工判定 · ${row.reviewer_name || '审查员'}`,
        detail: `${row.decision === 'approved' ? '通过' : '驳回'}${row.note ? ' · ' + row.note : ''}`,
        timeText: formatDateTime(row.created_at),
    };
}

Page({
    data: {
        authState: 'checking',
        allowed: false,
        sections: SECTIONS,
        section: 'all',
        items: [],
        loading: true,
        hasMore: false,
        aiEnabled: true,
        batchRunning: false,
        batchText: '',
        error: '',
    },

    onShow() {
        this.sync();
    },

    async sync() {
        const app = getApp();
        const session = await app.ensureSession();
        if (!session) {
            this.setData({ authState: 'signed-out' });
            return;
        }
        await app.ensureProfile();
        const allowed = app.isReviewer();
        this.setData({ authState: 'signed-in', allowed });
        if (!allowed) {
            this.setData({ loading: false });
            return;
        }
        const aiEnabled = await config.getBoolean('ai_review_enabled', true);
        this.setData({ aiEnabled });
        await this.load(1);
    },

    onReachBottom() {
        if (this.data.loading || !this.data.hasMore || this.data.batchRunning) {
            return;
        }
        this.load((this.page || 1) + 1);
    },

    // 某校建筑列表（AI 需要建筑候选，采纳建议也要用），按学校缓存。
    ensureBuildings(schoolId) {
        if (!this.buildingCache) {
            this.buildingCache = {};
        }
        if (!this.buildingCache[schoolId]) {
            this.buildingCache[schoolId] = school.getSchoolMap(schoolId).then((result) => (
                result.error ? [] : (result.data.buildings || [])
            ));
        }
        return this.buildingCache[schoolId];
    },

    async buildItem(row, post) {
        const buildings = await this.ensureBuildings(row.school_id);
        const buildingIds = [null].concat(buildings.map((item) => item.buildingId));
        let buildingIndex = 0;
        if (row.building_id) {
            const index = buildings.findIndex((item) => item.buildingId === row.building_id);
            if (index >= 0) {
                buildingIndex = index + 1;
            }
        }
        return {
            id: row.id,
            post,
            ai: verdictView(row.ai_verdict, buildings),
            precheck: verdictView(row.precheck, buildings),
            needsManual: !!row.needs_manual,
            buildingNames: ['不改动建筑'].concat(buildings.map((item) => item.name)),
            buildingIds,
            buildingIndex,
            logs: null,
            running: false,
        };
    },

    async load(page) {
        this.setData({ loading: true });
        const result = await review.listPending(this.data.section, page);
        if (result.error) {
            this.setData({ loading: false, error: result.error.message });
            return;
        }
        const rows = result.data || [];
        if (!this.schoolNames) {
            const schools = await school.listSchools();
            const map = {};
            for (const item of (schools.data || [])) {
                map[item.id] = item.name;
            }
            this.schoolNames = map;
        }
        const names = this.schoolNames;
        const formatted = await decoratePosts(rows, (row) => ({ schoolName: names[row.school_id] || '' }));
        const items = [];
        for (let index = 0; index < rows.length; index += 1) {
            items.push(await this.buildItem(rows[index], formatted[index]));
        }
        this.page = page;
        this.setData({
            items: page === 1 ? items : this.data.items.concat(items),
            loading: false,
            hasMore: rows.length >= PAGE_SIZE,
            error: '',
        });
    },

    onSection(event) {
        const key = event.currentTarget.dataset.key;
        if (!key || key === this.data.section || this.data.batchRunning) {
            return;
        }
        this.setData({ section: key, items: [] });
        this.load(1);
    },

    onTapPost(event) {
        const id = event.detail && event.detail.id;
        if (id) {
            wx.navigateTo({ url: `/pages/post/detail?id=${id}` });
        }
    },

    onTapOwner(event) {
        const ownerId = event.detail && event.detail.ownerId;
        if (ownerId) {
            wx.navigateTo({ url: `/pages/user/index?id=${ownerId}` });
        }
    },

    // —— AI 审核 ——
    async runAiFor(index) {
        const item = this.data.items[index];
        if (!item) {
            return false;
        }
        this.setData({ [`items[${index}].running`]: true });
        const buildings = await this.ensureBuildings(item.post.schoolId);
        const result = await ai.reviewPost({
            post: {
                title: item.post.title,
                content: item.post.content,
                tags: item.post.tags,
                section: item.post.section,
                building_name_snapshot: item.post.buildingName,
            },
            buildings,
        });
        if (result.error) {
            this.setData({ [`items[${index}].running`]: false, error: result.error.message });
            return false;
        }
        const verdict = result.data || {};
        const saved = await review.saveAiVerdict({
            postId: item.id,
            verdict,
            suggestBuildingId: verdict.suggest_building_id || null,
            confidence: verdict.confidence || null,
            needsManual: !!verdict.needs_manual,
        });
        if (saved.error) {
            this.setData({ [`items[${index}].running`]: false, error: saved.error.message });
            return false;
        }
        this.setData({
            [`items[${index}].running`]: false,
            [`items[${index}].ai`]: verdictView(verdict, buildings),
            [`items[${index}].needsManual`]: !!verdict.needs_manual,
        });
        return true;
    },

    async onRunAi(event) {
        const index = Number(event.currentTarget.dataset.index);
        if (this.data.batchRunning || !this.data.items[index] || this.data.items[index].running) {
            return;
        }
        this.setData({ error: '' });
        const done = await this.runAiFor(index);
        if (done) {
            wx.showToast({ title: 'AI 结论已保存', icon: 'none' });
        }
    },

    // 批量：只跑本页还没有 AI 结论的帖子。
    async onBatchAi() {
        if (this.data.batchRunning) {
            return;
        }
        const targets = [];
        this.data.items.forEach((item, index) => {
            if (!item.ai) {
                targets.push(index);
            }
        });
        if (targets.length === 0) {
            wx.showToast({ title: '本页都已有 AI 结论', icon: 'none' });
            return;
        }
        this.stopBatch = false;
        this.setData({ batchRunning: true, error: '' });
        let done = 0;
        for (const index of targets) {
            if (this.stopBatch) {
                break;
            }
            this.setData({ batchText: `正在审核 ${done + 1} / ${targets.length}` });
            const ok = await this.runAiFor(index);
            done += 1;
            if (!ok) {
                break;
            }
        }
        this.setData({ batchRunning: false, batchText: '' });
        wx.showToast({ title: `AI 审核完成 ${done} 条`, icon: 'none' });
    },

    onStopBatch() {
        this.stopBatch = true;
    },

    // —— 人工判定 ——
    onBuildingChange(event) {
        const index = Number(event.currentTarget.dataset.index);
        this.setData({ [`items[${index}].buildingIndex`]: Number(event.detail.value) || 0 });
    },

    onApplyAiBuilding(event) {
        const index = Number(event.currentTarget.dataset.index);
        const item = this.data.items[index];
        if (!item || !item.ai || !item.ai.suggestBuildingId) {
            return;
        }
        const position = item.buildingIds.indexOf(item.ai.suggestBuildingId);
        if (position < 0) {
            wx.showToast({ title: 'AI 建议的建筑不在这个学校', icon: 'none' });
            return;
        }
        this.setData({ [`items[${index}].buildingIndex`]: position });
        wx.showToast({ title: '已填入，通过后生效', icon: 'none' });
    },

    async decide(index, decision, note) {
        const item = this.data.items[index];
        if (!item) {
            return;
        }
        const buildingId = item.buildingIds[item.buildingIndex] || null;
        const result = await review.reviewPost({
            postId: item.id,
            decision,
            note: note || null,
            buildingId,
        });
        if (result.error) {
            wx.showToast({ title: result.error.message, icon: 'none' });
            return;
        }
        const items = this.data.items.slice();
        items.splice(index, 1);
        this.setData({ items });
        wx.showToast({ title: decision === 'approved' ? '已通过' : '已驳回', icon: 'none' });
    },

    onApprove(event) {
        const index = Number(event.currentTarget.dataset.index);
        const item = this.data.items[index];
        if (!item) {
            return;
        }
        const target = item.buildingIndex > 0 ? `，并把建筑改为「${item.buildingNames[item.buildingIndex]}」` : '';
        wx.showModal({
            title: '通过审核',
            content: `通过后帖子会公开显示${target}。`,
            success: (res) => {
                if (res.confirm) {
                    this.decide(index, 'approved', '');
                }
            },
        });
    },

    onReject(event) {
        const index = Number(event.currentTarget.dataset.index);
        if (!this.data.items[index]) {
            return;
        }
        wx.showModal({
            title: '驳回原因',
            editable: true,
            placeholderText: '会显示给发帖者',
            success: (res) => {
                if (res.confirm) {
                    this.decide(index, 'rejected', (res.content || '').trim());
                }
            },
        });
    },

    async onShowLogs(event) {
        const index = Number(event.currentTarget.dataset.index);
        const item = this.data.items[index];
        if (!item) {
            return;
        }
        if (item.logs) {
            this.setData({ [`items[${index}].logs`]: null });
            return;
        }
        const result = await review.listReviewLogs(item.id);
        if (result.error) {
            wx.showToast({ title: result.error.message, icon: 'none' });
            return;
        }
        this.setData({ [`items[${index}].logs`]: (result.data || []).map(logView) });
    },

    onSignedIn() {
        this.setData({ authState: 'checking' });
        this.sync();
    },
});
