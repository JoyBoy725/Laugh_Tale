// 评论：顶层评论 + 楼中楼回复 + AI 抽检（审查员）。
// 抽检的取队列 / 打标记 / 处理结果都只能走数据库函数：
// comment 表没有 UPDATE 的 RLS 策略，客户端改不了审核标记。
const { from, rpc, run, fail } = require('./core');
const { currentUserId } = require('./auth');

const COLUMNS = 'id, post_id, parent_id, reply_to_id, reply_to_name, owner_id, owner_name, content, status, like_count, created_at';

// 拉取某帖全部评论，页面按 parent_id 自行拼成树。
function listComments(postId) {
    return run(() => from('comment').select(COLUMNS).eq('post_id', postId).order('created_at', { ascending: true }));
}

// owner_name / reply_to_name 都不传：服务端按 owner_id / reply_to_id 从个人资料解析后写入，
// 客户端传值会被忽略（不能伪造 @ 对象）。
// replyToId 只在「回复楼中楼里的某一条」时才需要传；普通的二级回复不传，服务端默认取 parent_id。
function createComment({ postId, parentId, replyToId, content }) {
    const row = { post_id: postId, content: (content || '').trim() };
    if (parentId) {
        row.parent_id = parentId;
    }
    if (replyToId) {
        row.reply_to_id = replyToId;
    }
    if (!row.content) {
        return Promise.resolve(fail('评论内容不能为空'));
    }
    return run(() => from('comment').insert(row).select(COLUMNS));
}

function deleteComment(commentId) {
    return run(() => from('comment').delete().eq('id', commentId).select('id'));
}

// 消息页用：一次取多条评论的正文。
function getCommentsByIds(ids) {
    const list = (ids || []).filter(Boolean);
    if (list.length === 0) {
        return Promise.resolve({ data: [], error: null });
    }
    return run(() => from('comment').select('id, content, post_id').in('id', list));
}

function countMyComments() {
    return run(() => from('comment').select('id', { count: 'exact', head: true }).eq('owner_id', currentUserId()));
}

// —— AI 抽检（审查员）——
// 取一批还没抽检过的评论，命中敏感词的排在前面。
function pickForSpotCheck(limit) {
    return rpc('spot_check_pick', { p_limit: limit || 20 });
}

// 保存一条 AI 结论并给评论打上「已抽检」标记。
// AI 判违规会进 pending 等人处理；判正常直接结案，不占用人力。
function saveSpotCheck({ commentId, violation, reason, confidence, verdict }) {
    return rpc('spot_check_save', {
        p_comment_id: commentId,
        p_violation: !!violation,
        p_reason: reason || null,
        p_confidence: confidence || null,
        p_verdict: verdict || null,
    });
}

// 人工处理：action = 'remove'（删评论）/ 'pass'（放过）。
function handleSpotCheck({ id, action, note }) {
    return rpc('spot_check_handle', {
        p_id: id,
        p_action: action,
        p_note: note || null,
    });
}

// 待处理的抽检记录（AI 判违规、还没人决定的）。
function listPendingSpotChecks() {
    return run(() => from('comment_spot_check')
        .select('id, comment_id, post_id, comment_owner_id, comment_owner_name, comment_excerpt, ai_violation, ai_reason, ai_confidence, status, handled_by_name, handled_at, handle_note, created_at')
        .eq('status', 'pending')
        .order('created_at', { ascending: false }));
}

function countPendingSpotChecks() {
    return rpc('spot_check_pending_count');
}

module.exports = {
    listComments,
    createComment,
    deleteComment,
    getCommentsByIds,
    countMyComments,
    pickForSpotCheck,
    saveSpotCheck,
    handleSpotCheck,
    listPendingSpotChecks,
    countPendingSpotChecks,
};
