// 帖子：列表、详情、发布、修改、删除。
const { from, run, fail } = require('./core');
const { currentUserId } = require('./auth');

const LIST_COLUMNS = [
    'id', 'owner_id', 'owner_name', 'school_id', 'building_id', 'building_name_snapshot',
    'section', 'title', 'content', 'images', 'tags', 'status', 'bounty_type', 'bounty_amount',
    'bounty_status', 'bounty_acceptor_id', 'hot_paid', 'hot_rank', 'like_count', 'comment_count',
    'collect_count', 'reject_reason', 'ai_suggest_building_id', 'ai_confidence', 'needs_manual',
    'precheck', 'created_at',
].join(',');

const DETAIL_COLUMNS = LIST_COLUMNS + ',reviewed_at,reviewed_by,updated_at';

const PAGE_SIZE = 20;

function applySort(query, sort, hotRankSort) {
    // 热榜轮播仍按付费排名排（热榜本身的展示顺序）；社区流的赏金榜只按最新。
    if (hotRankSort) {
        return query
            .order('hot_paid', { ascending: false })
            .order('hot_rank', { ascending: true, nullsFirst: false })
            .order('bounty_amount', { ascending: false })
            .order('created_at', { ascending: false });
    }
    if (sort === 'hot') {
        return query
            .order('like_count', { ascending: false })
            .order('comment_count', { ascending: false })
            .order('created_at', { ascending: false });
    }
    // 赏金榜一律按最新：热榜帖子已在上方轮播图里单列，这里不按排名排。
    return query.order('created_at', { ascending: false });
}

// 社区流规则：最新/最热只列普通帖，赏金榜只列赏金帖。
// 只有显式传 feed:true 的调用方（社区流）才套用；建筑面板、我的发帖等要看到全部帖子。
function applyFeedScope(query, options) {
    if (!options.feed) {
        return query;
    }
    if (options.sort === 'bounty') {
        return query.neq('bounty_type', 'none');
    }
    if (options.sort === 'latest' || options.sort === 'hot') {
        return query.eq('bounty_type', 'none');
    }
    return query;
}

// 列表查询。opts: schoolId / section / buildingIds / sort / page / ownerId / status / bountyOnly
function listPosts(opts) {
    const options = opts || {};
    const page = Math.max(1, Number(options.page) || 1);
    const pageSize = options.pageSize || PAGE_SIZE;
    const fromIndex = (page - 1) * pageSize;
    return run(() => {
        let query = from('post').select(LIST_COLUMNS, { count: 'exact' });
        if (options.schoolId) {
            query = query.eq('school_id', options.schoolId);
        }
        if (options.section && options.section !== 'all') {
            query = query.eq('section', options.section);
        }
        if (Array.isArray(options.buildingIds) && options.buildingIds.length > 0) {
            query = query.in('building_id', options.buildingIds);
        }
        if (options.ownerId) {
            query = query.eq('owner_id', options.ownerId);
        }
        if (options.status) {
            query = query.eq('status', options.status);
        }
        // 我的发帖等场景要看到全部帖子，不套社区流规则
        if (!options.ownerId) {
            query = applyFeedScope(query, options);
        }
        if (options.bountyOnly) {
            query = query.neq('bounty_type', 'none');
        }
        if (options.hotOnly) {
            query = query.eq('hot_paid', true);
        }
        query = applySort(query, options.sort, options.hotRankSort);
        return query.range(fromIndex, fromIndex + pageSize - 1);
    });
}

function getPost(postId) {
    return run(() => from('post').select(DETAIL_COLUMNS).eq('id', postId).maybeSingle());
}

// 消息页用：一次取多条帖子的标题。查不到的（被删/无权限）不会返回，页面自己兜底。
function getPostsByIds(ids) {
    const list = (ids || []).filter(Boolean);
    if (list.length === 0) {
        return Promise.resolve({ data: [], error: null });
    }
    return run(() => from('post').select('id, title, status').in('id', list));
}

function listMyPosts(page) {
    return listPosts({ page: page || 1, sort: 'latest', ownerId: currentUserId() });
}

// 发布：只能写入 pending（数据库策略强制），字段也只允许客户端提交这些。
function createPost(payload) {
    const row = {
        school_id: payload.schoolId,
        section: payload.section,
        title: (payload.title || '').trim(),
        content: payload.content || '',
        images: Array.isArray(payload.images) ? payload.images : [],
        tags: Array.isArray(payload.tags) ? payload.tags : [],
        bounty_type: payload.bountyType || 'none',
        bounty_amount: Number(payload.bountyAmount) || 0,
    };
    if (payload.buildingId) {
        row.building_id = payload.buildingId;
    }
    if (payload.buildingName) {
        row.building_name_snapshot = payload.buildingName;
    }
    // owner_name 不传：服务端按 owner_id 从个人资料解析后写入，客户端传值会被忽略。
    return run(() => from('post').insert(row).select(DETAIL_COLUMNS));
}

// 修改：仅本人、仅待审核状态可改（数据库策略限制）。
function updatePost(postId, patch) {
    const row = {};
    const fields = ['title', 'content', 'images', 'tags', 'building_id', 'building_name_snapshot',
        'section', 'bounty_type', 'bounty_amount', 'precheck'];
    for (const field of fields) {
        if (patch[field] !== undefined) {
            row[field] = patch[field];
        }
    }
    if (Object.keys(row).length === 0) {
        return Promise.resolve(fail('没有可保存的修改'));
    }
    return run(() => from('post').update(row).eq('id', postId).select(DETAIL_COLUMNS));
}

function deletePost(postId) {
    return run(() => from('post').delete().eq('id', postId).select('id'));
}

module.exports = { listPosts, getPost, getPostsByIds, listMyPosts, createPost, updatePost, deletePost, PAGE_SIZE };
