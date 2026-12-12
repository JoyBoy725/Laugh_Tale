// 微信登录组件：只处理登录，登录成功后触发 signedin 事件。
const { auth } = require('../../utils/data');

Component({
    data: {
        loading: false,
        error: '',
    },

    methods: {
        async onLogin() {
            if (this.data.loading) {
                return;
            }
            this.setData({ loading: true, error: '' });
            const result = await auth.signInWithWechat();
            if (result.error) {
                this.setData({ loading: false, error: result.error.message });
                return;
            }
            const app = getApp();
            app.resetSession();
            await app.refreshProfile();
            this.setData({ loading: false });
            this.triggerEvent('signedin');
        },
    },
});
