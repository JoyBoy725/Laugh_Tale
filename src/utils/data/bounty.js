// 赏金任务：接单、提交、确认、取消。支付一步为演示占位，业务流程完整。
const { from, rpc, run } = require('./core');

const COLUMNS = 'id, post_id, publisher_id, acceptor_id, acceptor_name, amount, status, payment_status, payment_note, accepted_at, submitted_at, completed_at, created_at, updated_at';

function listOrders(postId) {
    return run(() => from('bounty_order').select(COLUMNS).eq('post_id', postId).order('created_at', { ascending: false }));
}

function getOrderByPost(postId) {
    return run(() => from('bounty_order').select(COLUMNS).eq('post_id', postId).order('created_at', { ascending: false }).limit(1).maybeSingle());
}

function accept(postId) {
    return rpc('bounty_accept', { p_post_id: postId });
}

function submit(postId, note) {
    return rpc('bounty_submit', { p_post_id: postId, p_note: note || null });
}

function confirm(postId) {
    return rpc('bounty_confirm', { p_post_id: postId });
}

function cancel(postId) {
    return rpc('bounty_cancel', { p_post_id: postId });
}

module.exports = { listOrders, getOrderByPost, accept, submit, confirm, cancel };
