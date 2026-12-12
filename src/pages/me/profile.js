// 编辑资料：独立页面。头像、昵称、自我介绍、个人签名。
// 资料只能通过数据库函数 update_my_profile 写入，客户端不能直接改 profile 表。
const { auth, upload } = require('../../utils/data');

const NAME_MAX = 20;
const BIO_MAX = 200;
const SIGNATURE_MAX = 40;

Page({
    data: {
        loading: true,
        saving: false,
        // 原始值，用来判断有没有改动
        origin: null,
        avatarText: '',
        avatar: '',
        avatarPath: '',
        name: '',
        bio: '',
        signature: '',
        nameCount: 0,
        bioCount: 0,
        signatureCount: 0,
        error: '',
    },

    onLoad() {
        this.load();
    },

    async load() {
        const app = getApp();
        const profile = await app.ensureProfile();
        if (!profile) {
            this.setData({ loading: false, error: '请先登录' });
            return;
        }
        const avatarUrl = await upload.resolveAvatar(profile.avatar_url);
        const name = profile.owner_name || '';
        const bio = profile.bio || '';
        const signature = profile.signature || '';
        this.setData({
            loading: false,
            origin: { owner_name: name, bio, signature },
            avatarText: (name || '未').slice(0, 1),
            avatar: avatarUrl.data || '',
            avatarPath: '',
            name,
            bio,
            signature,
            nameCount: name.length,
            bioCount: bio.length,
            signatureCount: signature.length,
            error: '',
        });
    },

    onName(event) {
        const value = event.detail.value;
        this.setData({ name: value, nameCount: value.length });
    },

    onNameBlur(event) {
        const value = (event.detail.value || '').trim();
        this.setData({ name: value, nameCount: value.length });
    },

    onBio(event) {
        const value = event.detail.value;
        this.setData({ bio: value, bioCount: value.length });
    },

    onSignature(event) {
        const value = event.detail.value;
        this.setData({ signature: value, signatureCount: value.length });
    },

    // 微信只在 <button open-type="chooseAvatar"> 里返回可用头像。
    onChooseAvatar(event) {
        const tempFilePath = event.detail && event.detail.avatarUrl ? event.detail.avatarUrl : '';
        if (!tempFilePath) {
            return;
        }
        this.setData({ avatar: tempFilePath, avatarPath: tempFilePath, error: '' });
    },

    async onSave() {
        if (this.data.saving) {
            return;
        }
        const name = (this.data.name || '').trim();
        const bio = (this.data.bio || '').trim();
        const signature = (this.data.signature || '').trim();

        if (!name) {
            this.setData({ error: '昵称不能为空' });
            return;
        }
        if (name.length > NAME_MAX) {
            this.setData({ error: `昵称不能超过 ${NAME_MAX} 个字` });
            return;
        }
        if (bio.length > BIO_MAX) {
            this.setData({ error: `自我介绍不能超过 ${BIO_MAX} 个字` });
            return;
        }
        if (signature.length > SIGNATURE_MAX) {
            this.setData({ error: `个人签名不能超过 ${SIGNATURE_MAX} 个字` });
            return;
        }

        const origin = this.data.origin || {};
        const patch = {};
        if (name !== (origin.owner_name || '')) {
            patch.owner_name = name;
        }
        // 传空串表示清空，数据库函数会把空串存成 NULL。
        if (bio !== (origin.bio || '')) {
            patch.bio = bio;
        }
        if (signature !== (origin.signature || '')) {
            patch.signature = signature;
        }

        if (!this.data.avatarPath && Object.keys(patch).length === 0) {
            wx.showToast({ title: '没有改动', icon: 'none' });
            return;
        }

        this.setData({ saving: true, error: '' });

        // 头像先传存储，拿到路径再和文字资料一起写库。
        if (this.data.avatarPath) {
            const uploaded = await upload.uploadAvatar(this.data.avatarPath);
            if (uploaded.error) {
                this.setData({ saving: false, error: uploaded.error.message });
                return;
            }
            patch.avatar_url = uploaded.data;
        }

        const result = await auth.updateProfile(patch);
        if (result.error) {
            this.setData({ saving: false, error: result.error.message });
            return;
        }

        await getApp().refreshProfile();
        this.setData({ saving: false });
        wx.showToast({ title: '已保存', icon: 'none' });
        setTimeout(() => wx.navigateBack(), 500);
    },

    onCancel() {
        if (this.data.saving) {
            return;
        }
        wx.navigateBack();
    },
});
