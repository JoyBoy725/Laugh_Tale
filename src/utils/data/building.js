// 建筑管理（仅开发者）：新增/改版、拆除、合并、学校与建筑类型维护、导出。
// 实体与版本分离：building 实体永不删除，名称/类型/轮廓/板块都是「版本」。
const { from, rpc, run, ok, fail } = require('./core');

// 新增建筑（buildingId 传 null）或给已有建筑新增一个版本（改名、换用途、换轮廓）。
function saveBuilding(payload) {
    return rpc('admin_save_building', {
        p_school_id: payload.schoolId,
        p_building_id: payload.buildingId || null,
        p_code: payload.code || null,
        p_name: payload.name,
        p_type_key: payload.typeKey,
        p_sections: payload.sections || [],
        p_outline: payload.outline || [],
        p_description: payload.description || null,
        p_change_note: payload.changeNote || null,
    });
}

function demolish(buildingId, note) {
    return rpc('admin_demolish_building', { p_building_id: buildingId, p_note: note || null });
}

function merge(sourceId, targetId, note) {
    return rpc('admin_merge_building', { p_source_id: sourceId, p_target_id: targetId, p_note: note || null });
}

function saveSchool(payload) {
    return rpc('admin_save_school', {
        p_school_id: payload.schoolId || null,
        p_name: payload.name,
        p_short_name: payload.shortName || null,
        p_city: payload.city || null,
        p_center_lat: Number(payload.centerLat),
        p_center_lng: Number(payload.centerLng),
        p_default_scale: Number(payload.defaultScale) || 16,
    });
}

function saveBuildingType(payload) {
    return rpc('admin_save_building_type', {
        p_type_key: payload.typeKey,
        p_type_name: payload.typeName,
        p_default_sections: payload.defaultSections || [],
        p_sort_order: Number(payload.sortOrder) || 0,
    });
}

// 导出某校全部建筑（含已拆除/已合并），用于备份与批量维护。
function exportSchool(schoolId) {
    return run(() => from('building')
        .select('id, school_id, code, status, merged_into, created_at, versions:building_version(id, version_no, name, type_key, sections, outline, center_lat, center_lng, description, valid_from, valid_to, change_note)')
        .eq('school_id', schoolId)
        .order('id', { ascending: true }));
}

function setRole(ownerId, role) {
    return rpc('admin_set_role', { p_owner_id: ownerId, p_role: role });
}

function setHot(postId, hotPaid, hotRank) {
    return rpc('admin_set_hot', { p_post_id: postId, p_hot_paid: !!hotPaid, p_hot_rank: hotRank === undefined ? null : hotRank });
}

// 运行时配置（app_config）：value 以 JSON 传入，数字传数字、布尔传布尔。
function setConfig(key, value) {
    return rpc('admin_set_config', { p_key: key, p_value: value });
}

// 整体替换某校道路（管理页粘贴的 roads 数组）。
function replaceRoads(schoolId, roads) {
    return rpc('admin_replace_roads', { p_school_id: schoolId, p_roads: roads || [] });
}

function listUsers() {
    return run(() => from('profile')
        .select('id, owner_id, owner_name, avatar_url, role, school_id, edu_email, edu_verified, created_at')
        .order('created_at', { ascending: false })
        .limit(200));
}

// 系统里是否已经有开发者（用于演示阶段的首次授权入口）。
async function hasDeveloper() {
    try {
        const result = await from('profile')
            .select('id', { count: 'exact', head: true })
            .eq('role', 'developer');
        if (result && result.error) {
            return fail(result.error);
        }
        return ok(Number(result && result.count) > 0);
    } catch (error) {
        return fail(error);
    }
}

module.exports = {
    saveBuilding, demolish, merge, saveSchool, saveBuildingType,
    exportSchool, setRole, setHot, setConfig, replaceRoads, listUsers, hasDeveloper,
};
