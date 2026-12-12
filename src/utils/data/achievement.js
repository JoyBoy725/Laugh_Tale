// 成就：读时计算。打开页面时用数据库统计真实数据对照成就定义表判定，
// 不做客户端事件驱动（否则可以伪造刷成就）。新增成就只需往 achievement_def 插一条记录。
const { from, rpc, run } = require('./core');

function listDefinitions() {
    return run(() => from('achievement_def')
        .select('id, code, name, description, metric, threshold, badge_text, reward_type, reward_amount, reward_note, sort_order')
        .eq('is_active', true)
        .order('sort_order', { ascending: true })
        .order('id', { ascending: true }));
}

// 返回每项成就的当前值、是否达成、是否已提示过。
function myAchievements() {
    return rpc('my_achievements');
}

// 记录「已达成」（用于提示过一次后不再重复弹）。
function claimAchievement(code) {
    return run(() => from('achievement_claim')
        .upsert({ achievement_code: code }, { onConflict: 'owner_id,achievement_code' })
        .select('id, achievement_code, notified'));
}

function markNotified(code) {
    return run(() => from('achievement_claim')
        .update({ notified: true })
        .eq('achievement_code', code)
        .select('id, achievement_code, notified'));
}

module.exports = { listDefinitions, myAchievements, claimAchievement, markNotified };
