// 建筑「详情」板块：侧边分类 + 条目 + 用户的补充 / 修改申请。
// 分类和条目由开发者维护，普通用户只读；申请的提交与处理分别走各自的通道。
const { from, rpc, run, count, ok } = require('./core');

const GROUP_COLUMNS = 'id, building_id, name, kind, sort_order, note';
const ITEM_COLUMNS = 'id, group_id, building_id, name, summary, content, attrs, sort_order, price, updated_at';
const SUGGESTION_COLUMNS = 'id, item_id, building_id, author_id, author_name, kind, content, item_name, item_snapshot, status, handled_by_name, handled_at, handle_note, created_at';

// 某栋楼的侧边分类。「常见问题」固定排第一（数据库里 sort_order = -1）。
function listGroups(buildingId) {
    return run(() => from('building_detail_group')
        .select(GROUP_COLUMNS)
        .eq('building_id', buildingId)
        .order('sort_order', { ascending: true })
        .order('id', { ascending: true }));
}

// 某栋楼的全部条目。侧边栏切换是纯前端筛选，一次取完避免来回请求。
function listItems(buildingId) {
    return run(() => from('building_detail_item')
        .select(ITEM_COLUMNS)
        .eq('building_id', buildingId)
        .order('sort_order', { ascending: true })
        .order('id', { ascending: true }));
}

function getItem(itemId) {
    return run(() => from('building_detail_item').select(ITEM_COLUMNS).eq('id', itemId).maybeSingle());
}

// 某条条目下大家提交过的补充或修改（含已处理的）。
function listSuggestions(itemId) {
    return run(() => from('building_detail_suggestion')
        .select(SUGGESTION_COLUMNS)
        .eq('item_id', itemId)
        .order('created_at', { ascending: false }));
}

// 提交补充或修改申请。条目快照由服务端抓取，客户端传值会被覆盖。
function submitSuggestion({ itemId, kind, content }) {
    return run(() => from('building_detail_suggestion')
        .insert({ item_id: itemId, kind: kind || 'add', content: (content || '').trim() })
        .select('id, status'));
}

// —— 开发者维护 ——
function initFaq(buildingId) {
    return rpc('admin_init_detail_faq', { p_building_id: buildingId });
}

function saveGroup({ buildingId, groupId, name, sortOrder, note }) {
    return rpc('admin_save_detail_group', {
        p_building_id: buildingId,
        p_group_id: groupId || null,
        p_name: name,
        p_sort_order: Number(sortOrder) || 0,
        p_note: note || null,
    });
}

function deleteGroup(groupId) {
    return rpc('admin_delete_detail_group', { p_group_id: groupId });
}

// price 传空串 / undefined 表示清空（数据库里存 NULL）
function saveItem({ groupId, itemId, name, summary, content, attrs, sortOrder, price }) {
    const value = price === undefined || price === null || price === '' ? null : Number(price);
    return rpc('admin_save_detail_item', {
        p_group_id: groupId,
        p_item_id: itemId || null,
        p_name: name,
        p_summary: summary || null,
        p_content: content || null,
        p_attrs: attrs || [],
        p_sort_order: Number(sortOrder) || 0,
        p_price: Number.isFinite(value) ? value : null,
    });
}

function deleteItem(itemId) {
    return rpc('admin_delete_detail_item', { p_item_id: itemId });
}

// —— 开发者审核申请 ——
function listAllSuggestions(status) {
    return run(() => {
        let query = from('building_detail_suggestion').select(SUGGESTION_COLUMNS);
        if (status && status !== 'all') {
            query = query.eq('status', status);
        }
        return query.order('created_at', { ascending: false }).limit(200);
    });
}

function handleSuggestion({ id, action, note }) {
    return rpc('admin_handle_detail_suggestion', {
        p_id: id,
        p_action: action,
        p_note: note || null,
    });
}

function countPendingSuggestions() {
    return count(() => from('building_detail_suggestion')
        .select('id', { count: 'exact', head: true })
        .eq('status', 'pending'));
}

// —— 审核页 / 维护页的辅助查询 ——

// 这些建筑当前的名字。名称在 building_version 里，building 实体表没有 name 列。
async function listBuildingNames(buildingIds) {
    const ids = (buildingIds || []).filter((id) => !!id);
    if (!ids.length) {
        return ok([]);
    }
    return run(() => from('building_version')
        .select('building_id, name')
        .in('building_id', ids)
        .is('valid_to', null));
}

// 这些条目里哪些还在。申请记录故意不加外键，条目可能已经被删掉。
async function listExistingItems(itemIds) {
    const ids = (itemIds || []).filter((id) => !!id);
    if (!ids.length) {
        return ok([]);
    }
    return run(() => from('building_detail_item').select('id, name').in('id', ids));
}

// 这条建筑属于哪个学校：维护页从审核页深链过来时要先定位到学校。
function getBuildingSchool(buildingId) {
    return run(() => from('building').select('id, school_id').eq('id', buildingId).maybeSingle());
}

module.exports = {
    listGroups,
    listItems,
    getItem,
    listSuggestions,
    submitSuggestion,
    initFaq,
    saveGroup,
    deleteGroup,
    saveItem,
    deleteItem,
    listAllSuggestions,
    handleSuggestion,
    countPendingSuggestions,
    listBuildingNames,
    listExistingItems,
    getBuildingSchool,
};
