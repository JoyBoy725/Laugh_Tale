// AI 问答框：收起时是导航栏下方的一条输入框，点击后向下展开。
// 回答只基于站内检索到的内容，引用写成 [帖子#n] / [建筑#n]，点击后由页面决定跳转。
const { ai, topic } = require('../../utils/data');
const { parseCitations } = require('../../utils/format');

// 还没有热搜话题时回落到这条固定示例。
const DEFAULT_HINT = { key: 'default', kind: 'default', label: '问点什么，比如「哪家食堂排队少」', count: 0 };

Component({
    options: { addGlobalClass: true },

    properties: {
        schoolId: { type: Number, value: 0 },
        schoolName: { type: String, value: '' },
        signedIn: { type: Boolean, value: false },
        // 父级每次自增都会强制收起（用于和建筑抽屉互斥）
        collapseToken: { type: Number, value: 0 },
    },

    observers: {
        collapseToken() {
            this.collapse();
        },
        // 切学校后重新拉热搜。attached 之前的那次触发由 attached 里的加载兜住。
        schoolId(id) {
            if (this.attached && id !== this.loadedSchoolId) {
                this.loadTopics();
            }
        },
    },

    lifetimes: {
        attached() {
            this.attached = true;
            this.loadedSchoolId = null;
            this.loadTopics();
        },
        detached() {
            this.attached = false;
        },
    },

    pageLifetimes: {
        // 页面切走时停掉轮播，别在看不见的地方空转；回来再续上。
        hide() {
            if (this.data.pageVisible) {
                this.setData({ pageVisible: false });
            }
        },
        show() {
            if (!this.data.pageVisible) {
                this.setData({ pageVisible: true });
            }
        },
    },

    data: {
        expanded: false,
        input: '',
        placeholder: '输入问题',
        sending: false,
        messages: [],
        scrollTo: '',
        error: '',
        touchStartY: 0,
        touchStartX: 0,
        atTop: true,
        // 热搜轮播：hints 至少有一条（没有热搜时就是 DEFAULT_HINT）。
        hints: [DEFAULT_HINT],
        pageVisible: true,
    },

    methods: {
        // 拉近 30 天的话题热度。失败就静默保留默认示例，不弹错误：
        // 这只是输入框里的一句提示，拿不到不该打扰用户。
        async loadTopics() {
            const schoolId = this.data.schoolId;
            if (!schoolId || schoolId === this.loadedSchoolId) {
                return;
            }
            this.loadedSchoolId = schoolId;

            const result = await topic.hotTopics(schoolId, 30, 8);
            if (!this.attached) {
                return;
            }
            const rows = result.error || !Array.isArray(result.data) ? [] : result.data;
            const hints = [];
            for (const row of rows) {
                const name = String((row && row.name) || '').trim();
                if (name) {
                    hints.push({ key: `t-${name}`, kind: 'topic', label: name, count: Number(row.post_count) || 0 });
                }
            }
            // 凑够 3 条才开轮播（swiper 的 circular 在 2 条时首尾相接会跳帧），
            // 所以话题满 2 条时把默认示例接在末尾一起滚，既凑数也保留「什么都能问」的引导。
            if (hints.length >= 2) {
                hints.push(DEFAULT_HINT);
            }
            this.setData({ hints: hints.length ? hints : [DEFAULT_HINT] });
        },

        // 点热搜：把话题写进输入框的 placeholder 再展开 —— 用户看到提示但不用先删字。
        // 以前是写成真实的 value，用户点开还得手动清空，体验很别扭。
        // 点默认示例：只展开，placeholder 保持默认引导语。
        onTapHint(event) {
            const dataset = event.currentTarget.dataset || {};
            if (dataset.kind === 'topic' && dataset.text) {
                this.setData({ placeholder: `聊聊「${dataset.text}」` });
            }
            this.onExpand();
        },

        // 收起面板，但保留已问的对话：用户回来还能接着聊。
        // 页面切走时（onHide）也会调它，所以不能在这里清空消息。
        collapse() {
            if (this.data.expanded) {
                this.setData({ expanded: false, atTop: true });
            }
        },

        onExpand() {
            if (this.data.expanded) {
                return;
            }
            // 通知父级：AI 要展开了，父级负责收起建筑抽屉
            this.triggerEvent('expand');
            this.setData({ expanded: true, error: '' });
        },

        onCollapse() {
            this.collapse();
        },

        // 记录消息区是否滚到顶部：只有停在顶部时上滑才当作「收起」手势，
        // 否则用户在翻看历史回答时的正常上滑会被误判。
        onScroll(event) {
            const top = event.detail ? event.detail.scrollTop : 0;
            if (top <= 0 && !this.data.atTop) {
                this.setData({ atTop: true });
            } else if (top > 0 && this.data.atTop) {
                this.setData({ atTop: false });
            }
        },

        // 手指上滑收起：位移足够大且以纵向为主才触发，避免和横向滚动、点按冲突。
        onTouchStart(event) {
            const touch = event.touches && event.touches[0];
            if (!touch) {
                return;
            }
            this.setData({ touchStartY: touch.clientY, touchStartX: touch.clientX });
        },

        onTouchEnd(event) {
            const touch = event.changedTouches && event.changedTouches[0];
            if (!touch || !this.data.atTop) {
                return;
            }
            const dy = touch.clientY - this.data.touchStartY;
            const dx = touch.clientX - this.data.touchStartX;
            // 上滑：dy 为负；阈值 60px，纵向位移需明显大于横向。
            if (dy < -60 && Math.abs(dy) > Math.abs(dx) * 1.5) {
                this.collapse();
            }
        },

        onInput(event) {
            this.setData({ input: event.detail.value });
        },

        onClear() {
            this.setData({ messages: [], error: '' });
        },

        // 点引用来源（正文里的 [详情#n] 或下方的来源标签）。
        // 详情条目要把建筑名一起带过去 —— 条目详情页的标题栏要显示「哪个楼的哪个条目」，
        // 而条目表里只有 building_id，页面上再查一次建筑名要多一次请求。
        onTapCite(event) {
            const dataset = event.currentTarget.dataset || {};
            if (!dataset.type || !dataset.id) {
                return;
            }
            this.triggerEvent('tapcite', {
                type: dataset.type,
                id: Number(dataset.id),
                buildingName: dataset.building || '',
            });
        },

        async onSend() {
            const question = (this.data.input || '').trim();
            if (!question || this.data.sending) {
                return;
            }
            if (!this.data.signedIn) {
                this.setData({ error: '请先登录后再提问' });
                return;
            }
            if (!this.data.schoolId) {
                this.setData({ error: '请先选择学校' });
                return;
            }

            const history = [];
            for (const message of this.data.messages) {
                if (message.done && message.text) {
                    history.push({ role: message.role, content: message.text });
                }
            }

            const userMessage = {
                id: `u${Date.now()}`,
                role: 'user',
                text: question,
                segments: [{ type: 'text', text: question }],
                sources: [],
                keywordsText: '',
                done: true,
            };
            const botMessage = {
                id: `b${Date.now()}`,
                role: 'assistant',
                text: '',
                segments: [],
                sources: [],
                keywordsText: '',
                done: false,
            };
            const messages = this.data.messages.concat([userMessage, botMessage]);
            const index = messages.length - 1;
            this.setData({
                messages,
                input: '',
                // 问完就把提示语还原，别让上一个话题一直挂在输入框里
                placeholder: '输入问题',
                sending: true,
                error: '',
                scrollTo: `m${index}`,
            });

            let text = '';
            const result = await ai.ask({
                question,
                schoolId: this.data.schoolId,
                schoolName: this.data.schoolName,
                history,
                onDelta: (delta) => {
                    text += delta;
                    this.setData({
                        [`messages[${index}].text`]: text,
                        [`messages[${index}].segments`]: parseCitations(text),
                        scrollTo: `m${index}`,
                    });
                },
            });

            if (result.error) {
                this.setData({
                    sending: false,
                    error: result.error.message,
                    [`messages[${index}].done`]: true,
                });
                return;
            }

            const sources = [];
            // 详情排在最前：官方知识库的可信度最高，用户最该先点它。
            for (const item of (result.data.details || [])) {
                sources.push({
                    key: `detail-${item.id}`,
                    type: 'detail',
                    id: item.id,
                    label: item.name,
                    // 带上建筑名：不同楼可能有同名条目（「常见问题」每栋楼都有）
                    sub: item.building_name || '',
                });
            }
            for (const item of (result.data.posts || [])) {
                sources.push({ key: `post-${item.id}`, type: 'post', id: item.id, label: item.title, sub: '' });
            }
            for (const item of (result.data.buildings || [])) {
                sources.push({ key: `building-${item.building_id}`, type: 'building', id: item.building_id, label: item.name, sub: '' });
            }
            this.setData({
                sending: false,
                [`messages[${index}].done`]: true,
                [`messages[${index}].sources`]: sources,
                [`messages[${index}].keywordsText`]: (result.data.keywords || []).join(' / '),
            });
        },
    },
});
