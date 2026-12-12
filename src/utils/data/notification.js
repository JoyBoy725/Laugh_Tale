// 消息提醒：谁赞了我、谁评论了我的帖子、谁回复了我的评论。
// 通知由数据库触发器写入（平台没有服务端 worker），客户端只读和标记已读。
const { from, run, count, ok } = require('./core');
const { currentUserId } = require('./auth');

const COLUMNS = 'id, actor_id, actor_name, kind, post_id, comment_id, read_at, created_at';

// 我的消息，按时间倒序。RLS 已保证只返回自己的、且不含被拉黑者的通知。
function listMyNotifications(page) {
    const size = 30;
    const start = ((page || 1) - 1) * size;
    return run(() => from('notification')
        .select(COLUMNS)
        .eq('owner_id', currentUserId())
        .order('created_at', { ascending: false })
        .range(start, start + size - 1));
}

// 未读数：底部 tab 的小红点用。
function countUnread() {
    return count(() => from('notification')
        .select('id', { count: 'exact', head: true })
        .eq('owner_id', currentUserId())
        .is('read_at', null));
}

// 标记已读。RLS 的 UPDATE 策略只放行 owner_id = 自己，且只授予了 read_at 列的写权限。
function markRead(ids) {
    const list = (Array.isArray(ids) ? ids : [ids]).filter(Boolean);
    if (list.length === 0) {
        return Promise.resolve(ok([]));
    }
    return run(() => from('notification')
        .update({ read_at: new Date().toISOString() })
        .in('id', list)
        .select('id'));
}

function markAllRead() {
    return run(() => from('notification')
        .update({ read_at: new Date().toISOString() })
        .eq('owner_id', currentUserId())
        .is('read_at', null)
        .select('id'));
}

module.exports = { listMyNotifications, countUnread, markRead, markAllRead };
