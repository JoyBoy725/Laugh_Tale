// 用户与权限（仅开发者）：设置角色、查看认证情况、修改运行时配置。
// 角色只能通过数据库函数修改，客户端不能直接改 profile。
const { building, school, config, auth } = require('../../utils/data');

const ROLES = [
    { key: 'user', name: '普通用户' },
    { key: 'reviewer', name: '审查员' },
    { key: 'developer', name: '开发者' },
];

function valueText(value) {
    if (value === null || value === undefined) {
        return '';
    }
    if (typeof value === 'object') {
        return JSON.stringify(value);
    }
    return String(value);
}

Page({
    data: {
        loading: true,
        allowed: false,
        roles: ROLES,
        users: [],
        configs: [],
        myId: '',
        error: '',
    },

    onShow() {
        this.load();
    },

    async load() {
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
        const myId = auth.currentUserId();
        this.setData({ allowed: true, myId });

        const [usersResult, schoolsResult, configResult] = await Promise.all([
            building.listUsers(),
            school.listSchools(),
            config.listAll(),
        ]);
        if (usersResult.error) {
            this.setData({ loading: false, error: usersResult.error.message });
            return;
        }
        const names = {};
        for (const item of (schoolsResult.data || [])) {
            names[item.id] = item.name;
        }
        const users = (usersResult.data || []).map((row) => ({
            ownerId: row.owner_id,
            ownerName: row.owner_name || '未命名',
            initial: (row.owner_name || '?').slice(0, 1),
            role: row.role,
            schoolName: names[row.school_id] || '',
            eduEmail: row.edu_email || '',
            eduVerified: !!row.edu_verified,
            isMe: row.owner_id === myId,
        }));
        const configs = (configResult.data || []).map((row) => ({
            key: row.key,
            description: row.description || '',
            valueText: valueText(row.value),
            raw: row.value,
        }));
        this.setData({ loading: false, users, configs, error: '' });
    },

    async onSetRole(event) {
        const dataset = event.currentTarget.dataset || {};
        const ownerId = dataset.id;
        const role = dataset.role;
        if (!ownerId || !role || role === dataset.current) {
            return;
        }
        if (ownerId === this.data.myId) {
            wx.showToast({ title: '不能修改自己的角色', icon: 'none' });
            return;
        }
        const result = await building.setRole(ownerId, role);
        if (result.error) {
            wx.showToast({ title: result.error.message, icon: 'none' });
            return;
        }
        wx.showToast({ title: '已更新', icon: 'none' });
        this.load();
    },

    onEditConfig(event) {
        const key = event.currentTarget.dataset.key;
        const item = this.data.configs.find((row) => row.key === key);
        if (!item) {
            return;
        }
        wx.showModal({
            title: key,
            content: item.description,
            editable: true,
            placeholderText: '填 true / false 或数字',
            success: async (res) => {
                if (!res.confirm) {
                    return;
                }
                const text = (res.content || '').trim();
                let value;
                if (typeof item.raw === 'boolean') {
                    value = text === 'true' || text === '1';
                } else if (typeof item.raw === 'number') {
                    value = Number(text);
                    if (!Number.isFinite(value)) {
                        wx.showToast({ title: '这里要填数字', icon: 'none' });
                        return;
                    }
                } else {
                    value = text;
                }
                const result = await building.setConfig(key, value);
                if (result.error) {
                    wx.showToast({ title: result.error.message, icon: 'none' });
                    return;
                }
                wx.showToast({ title: '已保存', icon: 'none' });
                this.load();
            },
        });
    },
});
