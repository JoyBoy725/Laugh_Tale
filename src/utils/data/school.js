// 学校与地图数据：学校列表、某校建筑轮廓、建筑合并家族。
const { from, rpc, run } = require('./core');
const { outlineToPoints, polygonCenter } = require('../geo');

function listSchools() {
    return run(() => from('school')
        .select('id, name, short_name, city, center_lat, center_lng, default_scale, sort_order')
        .eq('is_active', true)
        .order('sort_order', { ascending: true })
        .order('id', { ascending: true }));
}

// 一次拿到某校全部建筑当前版本 + 建筑类型默认板块。
async function getSchoolMap(schoolId) {
    const result = await rpc('school_map', { p_school_id: schoolId });
    if (result.error) {
        return result;
    }
    const payload = result.data || {};
    const types = Array.isArray(payload.types) ? payload.types : [];
    const typeMap = {};
    for (const t of types) {
        typeMap[t.type_key] = t;
    }
    const buildings = (Array.isArray(payload.buildings) ? payload.buildings : []).map((b) => {
        const points = outlineToPoints(b.outline);
        const center = b.center_lat && b.center_lng
            ? { latitude: Number(b.center_lat), longitude: Number(b.center_lng) }
            : polygonCenter(points);
        const sections = Array.isArray(b.sections) && b.sections.length > 0
            ? b.sections
            : ((typeMap[b.type_key] && typeMap[b.type_key].default_sections) || []);
        return {
            buildingId: b.building_id,
            code: b.code,
            name: b.name,
            typeKey: b.type_key,
            typeName: (typeMap[b.type_key] && typeMap[b.type_key].type_name) || b.type_key,
            sections,
            points,
            center,
            description: b.description || '',
        };
    });
    const roads = (Array.isArray(payload.roads) ? payload.roads : []).map((r) => ({
        id: r.id,
        name: r.name || '',
        kind: r.kind || 'road',
        points: outlineToPoints(r.path),
    }));
    return {
        data: {
            school: payload.school || null,
            buildings,
            roads,
            types,
        },
        error: null,
    };
}

// 建筑合并后，查看主建筑时需要把被合并进来的建筑帖子也算上。
function buildingFamily(buildingId) {
    return rpc('building_family', { p_building_id: buildingId });
}

module.exports = { listSchools, getSchoolMap, buildingFamily };
