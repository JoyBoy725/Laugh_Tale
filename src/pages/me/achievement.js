// 成就：读时计算。打开页面时用数据库统计真实数据对照成就定义表判定，
// 客户端不参与计数，所以无法伪造。新增成就只需往 achievement_def 插一条记录。
const { achievement } = require('../../utils/data');
const { formatMoney } = require('../../utils/format');

function toView(row) {
    const threshold = Number(row.threshold) || 0;
    const current = Number(row.current_value) || 0;
    return {
        code: row.code,
        name: row.name,
        description: row.description || '',
        badgeText: row.badge_text || '',
        threshold,
        current,
        achieved: !!row.achieved,
        notified: !!row.notified,
        percent: threshold > 0 ? Math.min(100, Math.round((current / threshold) * 100)) : 0,
        progressText: `${Math.min(current, threshold)} / ${threshold}`,
        rewardText: row.reward_amount ? `红包 ¥${formatMoney(row.reward_amount)}` : '',
        rewardNote: row.reward_note || '',
    };
}

Page({
    data: {
        items: [],
        loading: true,
        achievedCount: 0,
        total: 0,
        error: '',
    },

    onShow() {
        this.load();
    },

    async load() {
        this.setData({ loading: true, error: '' });
        const result = await achievement.myAchievements();
        if (result.error) {
            this.setData({ loading: false, error: result.error.message });
            return;
        }
        const items = (result.data || []).map(toView);

        // 新达成的成就登记一次，之后不再重复弹提示。
        const fresh = items.filter((item) => item.achieved && !item.notified);
        for (const item of fresh) {
            await achievement.claimAchievement(item.code);
            await achievement.markNotified(item.code);
        }

        this.setData({
            loading: false,
            items,
            achievedCount: items.filter((item) => item.achieved).length,
            total: items.length,
        });

        if (fresh.length > 0) {
            wx.showModal({
                title: '获得新成就',
                content: fresh.map((item) => `「${item.name}」· ${item.badgeText}`).join('\n'),
                showCancel: false,
            });
        }
    },
});
