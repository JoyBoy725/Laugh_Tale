// 系统话题：发帖时只能从系统话题里选，不能自由输入。
// 后续 AI 汇总热帖生成话题时后端插入 source='ai' 的行即可，前端无需改动。
const { from, run, rpc } = require('./core');

const COLUMNS = 'id, school_id, name, source, category, sort_order';

// 读取某校可用话题：全站通用（school_id 为 NULL）+ 该校专属。
function listTopics(schoolId) {
    return run(() => {
        let query = from('topic').select(COLUMNS).eq('is_active', true);
        if (schoolId) {
            query = query.or(`school_id.is.null,school_id.eq.${Number(schoolId)}`);
        } else {
            query = query.is('school_id', null);
        }
        return query.order('sort_order', { ascending: true }).order('id', { ascending: true });
    });
}

// 热搜话题：按「近 p_days 天内已通过审核的帖子用了多少次」排序。
// 数据量小的时候返回空数组，调用方要能回落到默认示例文案。
// 话题来自帖子自己的 tags 数组，所以 AI 汇总生成的新话题一旦被用上就会自动出现在这里。
function hotTopics(schoolId, days, limit) {
    return rpc('hot_topics', {
        p_school_id: schoolId ? Number(schoolId) : null,
        p_days: days || 30,
        p_limit: limit || 8,
    });
}

module.exports = { listTopics, hotTopics };
