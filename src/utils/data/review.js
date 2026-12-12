// 审查员：待审队列、AI 结论写入、人工判定、审核记录。
// 状态变更只能走数据库函数，前端隐藏入口不构成安全边界。
const { from, rpc, run } = require('./core');

const QUEUE_COLUMNS = 'id, owner_id, owner_name, school_id, building_id, building_name_snapshot, section, title, content, images, tags, status, ai_verdict, ai_suggest_building_id, ai_confidence, needs_manual, precheck, bounty_type, bounty_amount, created_at';

function listPending(section, page) {
    const size = 20;
    const start = ((page || 1) - 1) * size;
    return run(() => {
        let query = from('post').select(QUEUE_COLUMNS, { count: 'exact' }).eq('status', 'pending');
        if (section && section !== 'all') {
            query = query.eq('section', section);
        }
        return query.order('created_at', { ascending: true }).range(start, start + size - 1);
    });
}

function listReviewLogs(postId) {
    return run(() => from('review_log')
        .select('id, post_id, reviewer_name, action, agent_section, ai_result, decision, note, created_at')
        .eq('post_id', postId)
        .order('created_at', { ascending: false }));
}

// 写入 AI 批量审核结论（不改状态）。
function saveAiVerdict({ postId, verdict, suggestBuildingId, confidence, needsManual }) {
    return rpc('save_ai_verdict', {
        p_post_id: postId,
        p_verdict: verdict,
        p_suggest_building_id: suggestBuildingId || null,
        p_confidence: confidence || null,
        p_needs_manual: !!needsManual,
    });
}

// 人工判定：approved / rejected。
function reviewPost({ postId, decision, note, buildingId }) {
    return rpc('review_post', {
        p_post_id: postId,
        p_decision: decision,
        p_note: note || null,
        p_building_id: buildingId || null,
    });
}

module.exports = { listPending, listReviewLogs, saveAiVerdict, reviewPost };
