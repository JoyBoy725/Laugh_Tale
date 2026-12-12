// 信息反馈：提交、我的反馈列表、开发者处理。
const { from, rpc, run, fail } = require('./core');
const { currentUserId } = require('./auth');

const COLUMNS = 'id, owner_id, owner_name, category, title, content, status, developer_reply, replied_at, created_at, updated_at';

function listMine() {
    return run(() => from('feedback').select(COLUMNS).eq('owner_id', currentUserId()).order('created_at', { ascending: false }));
}

// owner_name 不传：服务端按 owner_id 从个人资料解析后写入，客户端传值会被忽略。
function create({ category, title, content }) {
    const row = {
        category: category || 'other',
        title: (title || '').trim(),
        content: (content || '').trim(),
    };
    if (!row.title || !row.content) {
        return Promise.resolve(fail('请填写标题和详细说明'));
    }
    return run(() => from('feedback').insert(row).select(COLUMNS));
}

// 开发者：查看全部反馈并流转状态、回复。
function listAll(status) {
    return run(() => {
        let query = from('feedback').select(COLUMNS);
        if (status && status !== 'all') {
            query = query.eq('status', status);
        }
        return query.order('created_at', { ascending: false });
    });
}

function reply({ feedbackId, status, replyText }) {
    return rpc('admin_reply_feedback', {
        p_feedback_id: feedbackId,
        p_status: status,
        p_reply: replyText || null,
    });
}

module.exports = { listMine, create, listAll, reply };
