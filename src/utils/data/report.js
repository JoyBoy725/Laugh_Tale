// 举报：提交举报、审查员查看与处理。
// 举报人、被举报内容的作者和摘要都由数据库触发器写入，这里不传，也不能伪造。
// 处理只能走 handle_report()：普通用户对表没有 UPDATE / DELETE 权限。
const { from, rpc, run, count, fail } = require('./core');

const COLUMNS = 'id, reporter_id, reporter_name, target_type, post_id, comment_id, reason, detail, target_owner_id, target_owner_name, target_excerpt, status, handled_by_name, handled_at, handle_note, created_at';

// 举报帖子。commentId 不传。
function reportPost({ postId, reason, detail }) {
    return submit({ targetType: 'post', postId, commentId: null, reason, detail });
}

// 举报评论。postId 必传：服务端要核对评论确实属于这个帖子。
function reportComment({ postId, commentId, reason, detail }) {
    return submit({ targetType: 'comment', postId, commentId, reason, detail });
}

function submit({ targetType, postId, commentId, reason, detail }) {
    const row = {
        target_type: targetType,
        post_id: Number(postId) || 0,
        reason: reason || '',
    };
    if (targetType === 'comment') {
        row.comment_id = Number(commentId) || 0;
    }
    const text = (detail || '').trim();
    if (text) {
        row.detail = text;
    }
    if (!row.post_id || (targetType === 'comment' && !row.comment_id)) {
        return Promise.resolve(fail('缺少要举报的内容'));
    }
    if (!row.reason) {
        return Promise.resolve(fail('请选择举报理由'));
    }
    if (text.length > 200) {
        return Promise.resolve(fail('补充说明不能超过 200 个字'));
    }
    return run(() => from('report').insert(row).select('id, status')).then((result) => {
        // 唯一索引拦下重复举报：同一个人对同一个目标只能举报一次
        if (result.error && result.error.code === '23505') {
            return fail('你已经举报过这条内容了');
        }
        return result;
    });
}

// 审查员：查看全部举报。status 传 all 或不传 = 不过滤。
function listAll(status) {
    return run(() => {
        let query = from('report').select(COLUMNS);
        if (status && status !== 'all') {
            query = query.eq('status', status);
        }
        return query.order('created_at', { ascending: false });
    });
}

// 审查员待处理数量，挂在「我的」菜单上做角标。
function countPending() {
    return count(() => from('report')
        .select('id', { count: 'exact', head: true })
        .eq('status', 'pending'));
}

// 处理：remove = 删除被举报内容；dismiss = 驳回。同一目标的多条举报会一起结案。
function handle({ reportId, action, note }) {
    return rpc('handle_report', {
        p_report_id: Number(reportId) || 0,
        p_action: action,
        p_note: (note || '').trim() || null,
    });
}

module.exports = { reportPost, reportComment, listAll, countPending, handle };
