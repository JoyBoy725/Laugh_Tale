// 帖子卡片：社区流、板块面板、我的发帖、审查队列共用。
Component({
    options: { addGlobalClass: true },

    properties: {
        post: { type: Object, value: null },
        showStatus: { type: Boolean, value: false },
        showSchool: { type: Boolean, value: false },
        showBuilding: { type: Boolean, value: true },
        hideContent: { type: Boolean, value: false },
    },

    methods: {
        onTap() {
            const post = this.data.post;
            if (!post) {
                return;
            }
            this.triggerEvent('tap', { id: post.id });
        },

        onBuilding() {
            const post = this.data.post;
            if (!post || !post.buildingId) {
                return;
            }
            this.triggerEvent('tapbuilding', { buildingId: post.buildingId, schoolId: post.schoolId });
        },

        onSchool() {
            const post = this.data.post;
            if (!post || !post.schoolId) {
                return;
            }
            this.triggerEvent('tapschool', { schoolId: post.schoolId });
        },

        // 点昵称进用户空间；catchtap 拦住冒泡，避免同时触发卡片整体的进详情。
        onOwner(event) {
            const id = (event.currentTarget.dataset || {}).id;
            if (!id) {
                return;
            }
            this.triggerEvent('tapowner', { ownerId: id });
        },
    },
});
