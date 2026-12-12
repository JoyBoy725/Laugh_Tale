// 互动：点赞、收藏、关注、拉黑。计数由数据库触发器维护，客户端不写计数。
const { from, rpc, run, count, ok } = require('./core');
const { currentUserId } = require('./auth');
const upload = require('./upload');

function myLikedPostIds(postIds) {
    if (!Array.isArray(postIds) || postIds.length === 0) {
        return Promise.resolve(ok([]));
    }
    return run(() => from('post_like').select('post_id').eq('owner_id', currentUserId()).in('post_id', postIds));
}

function myCollectedPostIds(postIds) {
    if (!Array.isArray(postIds) || postIds.length === 0) {
        return Promise.resolve(ok([]));
    }
    return run(() => from('post_collect').select('post_id').eq('owner_id', currentUserId()).in('post_id', postIds));
}

async function toggleLike(postId, liked) {
    if (liked) {
        return run(() => from('post_like').delete().eq('post_id', postId).eq('owner_id', currentUserId()).select('id'));
    }
    return run(() => from('post_like').insert({ post_id: postId }).select('id'));
}

async function toggleCollect(postId, collected) {
    if (collected) {
        return run(() => from('post_collect').delete().eq('post_id', postId).eq('owner_id', currentUserId()).select('id'));
    }
    return run(() => from('post_collect').insert({ post_id: postId }).select('id'));
}

const COLLECT_POST_COLUMNS = 'id, owner_id, owner_name, school_id, building_id, building_name_snapshot, section, title, content, images, tags, status, bounty_type, bounty_amount, bounty_status, like_count, comment_count, collect_count, created_at';

function listMyCollects(page) {
    const size = 20;
    const start = ((page || 1) - 1) * size;
    return run(() => from('post_collect')
        .select('post_id, created_at, post:post_id(' + COLLECT_POST_COLUMNS + ')')
        .eq('owner_id', currentUserId())
        .order('created_at', { ascending: false })
        .range(start, start + size - 1));
}

function isFollowing(followeeId) {
    return run(() => from('user_follow')
        .select('id')
        .eq('follower_id', currentUserId())
        .eq('followee_id', followeeId)
        .maybeSingle());
}

async function toggleFollow(followeeId, following) {
    if (following) {
        return run(() => from('user_follow').delete().eq('follower_id', currentUserId()).eq('followee_id', followeeId).select('id'));
    }
    return run(() => from('user_follow').insert({ followee_id: followeeId }).select('id'));
}

// ---------- 拉黑 ----------
// 拉黑后该用户的帖子和评论对本人不可见（数据库策略层过滤，前端无需再筛）。
// 写入必须走 set_block()：它会连带解除双向关注，客户端直接插表做不到。

function isBlocked(blockedId) {
    return run(() => from('user_block')
        .select('id')
        .eq('blocker_id', currentUserId())
        .eq('blocked_id', blockedId)
        .maybeSingle());
}

function setBlock(blockedId, block) {
    return rpc('set_block', { p_blocked_id: blockedId, p_block: block !== false });
}

// ---------- 用户空间统计 ----------
// 只统计「已通过审核」的帖子，和用户空间里能看到的列表保持一致。
// 注意：被拉黑的用户看不到对方帖子（RLS 过滤），此时帖子数会显示为 0，属预期行为。
function countPosts(ownerId) {
    return count(() => from('post')
        .select('id', { count: 'exact', head: true })
        .eq('owner_id', ownerId)
        .eq('status', 'approved'));
}

function countFollowers(ownerId) {
    return count(() => from('user_follow').select('id', { count: 'exact', head: true }).eq('followee_id', ownerId));
}

function countFollowing(ownerId) {
    return count(() => from('user_follow').select('id', { count: 'exact', head: true }).eq('follower_id', ownerId));
}

// 读取任意用户的公开资料。owner_id 唯一，一条就够。
function getProfileById(ownerId) {
    return run(() => from('profile')
        .select('owner_id, owner_name, avatar_url, bio, signature, role, school_id, edu_verified, created_at')
        .eq('owner_id', ownerId)
        .maybeSingle());
}

// 评论点赞：计数同样由数据库触发器维护。
function myLikedCommentIds(commentIds) {
    if (!Array.isArray(commentIds) || commentIds.length === 0) {
        return Promise.resolve(ok([]));
    }
    return run(() => from('comment_like').select('comment_id').eq('owner_id', currentUserId()).in('comment_id', commentIds));
}

async function toggleCommentLike(commentId, liked) {
    if (liked) {
        return run(() => from('comment_like').delete().eq('comment_id', commentId).eq('owner_id', currentUserId()).select('id'));
    }
    return run(() => from('comment_like').insert({ comment_id: commentId }).select('id'));
}

// user_follow 与 profile 之间没有外键，不能用嵌套查询，改为两步：先取关系再取资料。
async function withProfiles(rows, key) {
    const list = Array.isArray(rows) ? rows : [];
    const ids = [];
    for (const row of list) {
        if (row[key] && ids.indexOf(row[key]) < 0) {
            ids.push(row[key]);
        }
    }
    if (ids.length === 0) {
        return ok([]);
    }
    const profiles = await run(() => from('profile').select('owner_id, owner_name, avatar_url, role, signature').in('owner_id', ids));
    const map = {};
    for (const item of (profiles.data || [])) {
        map[item.owner_id] = item;
    }
    // 头像存的是存储路径，逐个换成短期签名地址。
    const avatars = await Promise.all(list.map((row) => {
        const profile = map[row[key]] || {};
        return upload.resolveAvatar(profile.avatar_url || '');
    }));
    return ok(list.map((row, index) => {
        const profile = map[row[key]] || {};
        return {
            ownerId: row[key],
            createdAt: row.created_at,
            ownerName: profile.owner_name || '已注销用户',
            avatarUrl: (avatars[index] && avatars[index].data) || '',
            role: profile.role || 'user',
            signature: profile.signature || '',
            remark: row.remark || '',
            isSpecial: row.is_special === true,
        };
    }));
}

// 我关注的：备注和特别关注是私有数据，对表已收回 SELECT 权限，只能走 my_follows()。
async function listMyFollows() {
    const rows = await rpc('my_follows');
    if (rows.error) {
        return rows;
    }
    return withProfiles(rows.data, 'followee_id');
}

async function listMyFollowers() {
    const rows = await run(() => from('user_follow')
        .select('follower_id, created_at')
        .eq('followee_id', currentUserId())
        .order('created_at', { ascending: false }));
    if (rows.error) {
        return rows;
    }
    return withProfiles(rows.data, 'follower_id');
}

// 我拉黑的人。user_block 的 RLS 只允许读 blocker_id = 自己，所以查不到别人拉黑了谁。
// 被拉黑用户的 profile 仍然可读（profile_read_all 恒为 true），昵称头像能正常显示；
// 只有 post / comment 被 is_blocked() 过滤掉了 —— 黑名单页不查帖子，不受影响。
async function listMyBlocks() {
    const rows = await run(() => from('user_block')
        .select('blocked_id, created_at')
        .eq('blocker_id', currentUserId())
        .order('created_at', { ascending: false }));
    if (rows.error) {
        return rows;
    }
    return withProfiles(rows.data, 'blocked_id');
}

// 改备注 / 切换特别关注。remark 传 undefined 表示不改，传空串表示清空。
function setFollowMark(followeeId, { remark, isSpecial } = {}) {
    const params = { p_followee_id: followeeId };
    if (remark !== undefined) {
        params.p_remark = remark;
    }
    if (isSpecial !== undefined) {
        params.p_is_special = isSpecial;
    }
    return rpc('set_follow_mark', params);
}

module.exports = {
    myLikedPostIds,
    myCollectedPostIds,
    toggleLike,
    toggleCollect,
    myLikedCommentIds,
    toggleCommentLike,
    listMyCollects,
    isFollowing,
    toggleFollow,
    isBlocked,
    setBlock,
    countPosts,
    countFollowers,
    countFollowing,
    getProfileById,
    listMyFollows,
    listMyFollowers,
    listMyBlocks,
    setFollowMark,
};
