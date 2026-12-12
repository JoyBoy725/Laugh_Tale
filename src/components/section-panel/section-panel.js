// 建筑板块面板：底部抽屉（bottom sheet）。
// 支持手指拖动跟手 + 三个停靠高度（snap points），松手后就近停靠或关闭。
const {
    MAP_SECTIONS, SECTION_NAMES, BOUNTY_TAB, BOUNTY_TAB_NAME, DETAIL_TAB, DETAIL_TAB_NAME, EMPTY_SECTION_TEXT,
} = require('../../utils/constants');

// 停靠高度占窗口高度的比例：peek 只露建筑信息与板块条，half 半屏，full 接近全屏
const SNAP_RATIOS = { peek: 0.3, half: 0.55, full: 0.88 };
const SNAP_ORDER = ['peek', 'half', 'full'];
// 露出高度低于此比例时松手直接关闭
const CLOSE_RATIO = 0.18;
// 位移小于该值视为点按而不是拖动
const MOVE_TOLERANCE = 6;
const ANIM_MS = 260;

function snapPx(windowPx, key) {
    return Math.round(windowPx * (SNAP_RATIOS[key] || SNAP_RATIOS.half));
}

function nearestSnap(visible, windowPx) {
    let best = 'half';
    let min = Infinity;
    for (const key of SNAP_ORDER) {
        const diff = Math.abs(visible - snapPx(windowPx, key));
        if (diff < min) {
            min = diff;
            best = key;
        }
    }
    return best;
}

// 抽屉固定按最高档的高度排版，底边贴着屏幕下沿，再靠 translateY 整体下移。
// 停在半屏 / peek 档时，底部有 translateY 这么长一截在屏幕外 ——
// 内容区补一段等长的下留白，滚动到底时最后一条才不会被屏幕下沿挡住。
// （和 settle() 里 visible = sheetPx - translateY 是同一套几何关系。）
function hiddenPx(translateY) {
    return Math.max(0, Math.round(translateY));
}

Component({
    options: { addGlobalClass: true },

    properties: {
        building: { type: Object, value: null },
        activeSection: { type: String, value: '' },
        posts: { type: Array, value: [] },
        loading: { type: Boolean, value: false },
        hasMore: { type: Boolean, value: false },
        // 「详情」板块：侧边分类 + 条目。由地图页取好数据传进来，组件只负责渲染。
        detailGroups: { type: Array, value: [] },
        detailItems: { type: Array, value: [] },
        detailActiveGroupId: { type: Number, value: 0 },
        detailLoading: { type: Boolean, value: false },
        detailError: { type: String, value: '' },
    },

    data: {
        tabs: [],
        activeEnabled: false,
        activeIsBounty: false,
        activeIsDetail: false,
        emptyText: EMPTY_SECTION_TEXT,
        // 详情板块由下面三个派生字段渲染（observer 里算好，WXML 不做筛选）
        detailActiveGroup: null,
        detailActiveNote: '',
        detailVisibleItems: [],
        snap: 'half',
        windowPx: 0,
        sheetPx: 0,
        translateY: 0,
        // 内容区底部的补偿留白：见 hiddenPx()
        bottomPad: 0,
        dragging: false,
        atTop: true,
    },

    observers: {
        'building, activeSection': function observe(building, activeSection) {
            const enabled = building && Array.isArray(building.sections) ? building.sections : [];
            const keys = MAP_SECTIONS.slice();
            for (const key of enabled) {
                if (key !== 'outside' && keys.indexOf(key) < 0) {
                    keys.push(key);
                }
            }
            // 「详情」固定排最前：它是开发者维护的建筑介绍，位置由用户明确要求。
            // 「赏金榜」固定排最后：它是「这栋楼的赏金任务」筛选视图，不依赖板块配置。
            // 两者都是独立视图，任何建筑都能看。
            const isBounty = activeSection === BOUNTY_TAB;
            const isDetail = activeSection === DETAIL_TAB;
            const tabs = [{ key: DETAIL_TAB, name: DETAIL_TAB_NAME, enabled: true, bounty: false, detail: true }];
            for (const key of keys) {
                tabs.push({
                    key,
                    name: SECTION_NAMES[key] || key,
                    enabled: enabled.indexOf(key) >= 0,
                    bounty: false,
                    detail: false,
                });
            }
            tabs.push({ key: BOUNTY_TAB, name: BOUNTY_TAB_NAME, enabled: true, bounty: true, detail: false });
            this.setData({
                tabs,
                activeEnabled: isBounty || isDetail || enabled.indexOf(activeSection) >= 0,
                activeIsBounty: isBounty,
                activeIsDetail: isDetail,
            });
        },

        // 分类 / 条目 / 选中分类任一变化，重算当前分类和它下面的条目。
        // 切换分类是纯前端筛选，不再请求。
        'detailGroups, detailItems, detailActiveGroupId': function observeDetail(groups, items, activeId) {
            const list = Array.isArray(groups) ? groups : [];
            const all = Array.isArray(items) ? items : [];
            const active = list.find((group) => group.id === activeId) || null;
            this.setData({
                detailActiveGroup: active,
                detailActiveNote: active ? (active.note || '') : '',
                detailVisibleItems: all.filter((item) => item.groupId === activeId),
            });
        },

        // 停靠档位变了才重算底部留白。拖动过程中不算 ——
        // 一边拖一边改内容高度会让列表跟着抖，松手停稳后再补就行。
        'translateY, sheetPx, dragging': function observePad(translateY, sheetPx, dragging) {
            // translateY >= sheetPx 是「整个抽屉都在屏幕外」的收起态，不用留白
            if (dragging || translateY >= sheetPx) {
                return;
            }
            const pad = hiddenPx(translateY);
            if (pad !== this.data.bottomPad) {
                this.setData({ bottomPad: pad });
            }
        },
    },

    lifetimes: {
        attached() {
            const info = typeof wx.getWindowInfo === 'function' ? wx.getWindowInfo() : wx.getSystemInfoSync();
            const windowPx = info.windowHeight || 667;
            const sheetPx = snapPx(windowPx, 'full');
            // 先整体放到屏幕外且关掉过渡，等这一帧画完再开过渡滑入，
            // 否则初始态和目标态在同一帧，浏览器不会播放动画。
            this.setData({ windowPx, sheetPx, snap: 'half', dragging: true, translateY: sheetPx });
        },

        ready() {
            setTimeout(() => {
                this.snapTo('half');
            }, 30);
        },

        detached() {
            this.clearTimers();
        },
    },

    methods: {
        clearTimers() {
            if (this.closeTimer) {
                clearTimeout(this.closeTimer);
                this.closeTimer = null;
            }
        },

        onTab(event) {
            const key = event.currentTarget.dataset.key;
            if (!key) {
                return;
            }
            // 「详情」和美食 / 学习一样在抽屉里切换，只有点条目才进新页面
            if (key !== this.data.activeSection) {
                this.triggerEvent('changesection', { section: key });
            }
        },

        // 详情：切换侧边分类（纯前端筛选）
        onDetailGroup(event) {
            const id = Number(event.currentTarget.dataset.id);
            if (id && id !== this.data.detailActiveGroupId) {
                this.triggerEvent('detailgroup', { groupId: id });
            }
        },

        // 详情：点条目进条目详情页（这是唯一会跳出新页面的地方）
        onDetailItem(event) {
            const id = Number(event.currentTarget.dataset.id);
            if (id) {
                this.triggerEvent('detailitem', { itemId: id });
            }
        },

        // 收起：先滑出屏幕，再通知父级卸载，避免硬切
        close() {
            if (this.closing) {
                return;
            }
            this.closing = true;
            this.setData({ translateY: this.data.sheetPx, dragging: false });
            this.clearTimers();
            this.closeTimer = setTimeout(() => {
                this.closing = false;
                this.triggerEvent('close');
            }, ANIM_MS);
        },

        onClose() {
            this.close();
        },

        snapTo(key) {
            this.setData({
                snap: key,
                dragging: false,
                translateY: this.data.sheetPx - snapPx(this.data.windowPx, key),
            });
        },

        // 松手后决定停靠还是关闭
        settle() {
            const visible = this.data.sheetPx - this.data.translateY;
            if (visible < this.data.windowPx * CLOSE_RATIO) {
                this.close();
                return;
            }
            this.snapTo(nearestSnap(visible, this.data.windowPx));
        },

        // 顶部区域（把手 / 建筑信息 / 板块条 / 列表标题）整体可拖
        onTouchStart(event) {
            const touch = event.touches && event.touches[0];
            if (!touch) {
                return;
            }
            this.drag = { startY: touch.clientY, startTranslate: this.data.translateY, moved: false };
            this.setData({ dragging: true });
        },

        onTouchMove(event) {
            const touch = event.touches && event.touches[0];
            const drag = this.drag;
            if (!touch || !drag) {
                return;
            }
            const dy = touch.clientY - drag.startY;
            if (Math.abs(dy) > MOVE_TOLERANCE) {
                drag.moved = true;
            }
            const next = Math.max(0, Math.min(this.data.sheetPx, drag.startTranslate + dy));
            this.setData({ translateY: next });
        },

        onTouchEnd() {
            const drag = this.drag;
            this.drag = null;
            if (!drag) {
                return;
            }
            if (!drag.moved) {
                // 没位移就是点按（点板块标签、点收起）：恢复过渡，不改变停靠档位
                this.setData({ dragging: false });
                return;
            }
            this.settle();
        },

        // 把手的点按额外处理：在三档之间循环切换
        onGrabberEnd() {
            const drag = this.drag;
            if (drag && !drag.moved) {
                this.drag = null;
                const index = SNAP_ORDER.indexOf(this.data.snap);
                this.snapTo(SNAP_ORDER[(index + 1) % SNAP_ORDER.length]);
                return;
            }
            this.onTouchEnd();
        },

        // 重新展开到当前档位（父级在关闭动画期间又选了新建筑时用）
        reveal() {
            this.closing = false;
            this.clearTimers();
            this.snapTo(this.data.snap || 'half');
        },

        // 记录列表是否在顶部：只有停在顶部时下拉才接管手势，
        // 否则用户翻看帖子时的正常下滑会被误判成收起。
        onScroll(event) {
            const top = event.detail ? event.detail.scrollTop : 0;
            if (top <= 0 && !this.data.atTop) {
                this.setData({ atTop: true });
            } else if (top > 0 && this.data.atTop) {
                this.setData({ atTop: false });
            }
        },

        // 列表区：仅当内容停在顶部且手指向下时才接管，否则是正常滚动
        onBodyTouchStart(event) {
            const touch = event.touches && event.touches[0];
            if (!touch) {
                return;
            }
            this.bodyDrag = { startY: touch.clientY, startTranslate: this.data.translateY, active: false };
        },

        onBodyTouchMove(event) {
            const touch = event.touches && event.touches[0];
            const drag = this.bodyDrag;
            if (!touch || !drag) {
                return;
            }
            const dy = touch.clientY - drag.startY;
            if (!drag.active) {
                if (!this.data.atTop || dy <= 0) {
                    return;
                }
                drag.active = true;
                this.setData({ dragging: true });
            }
            const next = Math.max(0, Math.min(this.data.sheetPx, drag.startTranslate + dy));
            this.setData({ translateY: next });
        },

        onBodyTouchEnd() {
            const drag = this.bodyDrag;
            this.bodyDrag = null;
            if (!drag || !drag.active) {
                return;
            }
            this.settle();
        },

        onCreate() {
            // 赏金榜 / 详情都不是板块：发帖时板块留空，由父级回退到建筑的首个已配置板块
            const section = (this.data.activeIsBounty || this.data.activeIsDetail) ? '' : this.data.activeSection;
            this.triggerEvent('createpost', { section });
        },

        onTapPost(event) {
            this.triggerEvent('tapost', { id: event.detail.id });
        },

        onTapOwner(event) {
            this.triggerEvent('tapowner', { ownerId: event.detail.ownerId });
        },

        onLoadMore() {
            this.triggerEvent('loadmore');
        },
    },
});
