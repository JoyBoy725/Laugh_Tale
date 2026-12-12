-- school_map 增加 roads：一次拿到某校全部建筑当前版本 + 道路 + 建筑类型默认板块。
CREATE OR REPLACE FUNCTION public.school_map(p_school_id bigint)
RETURNS jsonb
LANGUAGE sql
STABLE SECURITY DEFINER
SET search_path TO 'public'
AS $function$
SELECT jsonb_build_object(
    'school', (SELECT to_jsonb(s) FROM public.school s WHERE s.id = p_school_id),
    'buildings', COALESCE((SELECT jsonb_agg(jsonb_build_object(
        'building_id', b.id,
        'code', b.code,
        'status', b.status,
        'version_id', v.id,
        'name', v.name,
        'type_key', v.type_key,
        'sections', v.sections,
        'outline', v.outline,
        'center_lat', v.center_lat,
        'center_lng', v.center_lng,
        'description', v.description
    ) ORDER BY b.id)
    FROM public.building b
    JOIN public.building_version v ON v.building_id = b.id AND v.valid_to IS NULL
    WHERE b.school_id = p_school_id AND b.status = 'active' AND b.merged_into IS NULL), '[]'::jsonb),
    'roads', COALESCE((SELECT jsonb_agg(jsonb_build_object(
        'id', r.id,
        'name', r.name,
        'kind', r.kind,
        'path', r.path
    ) ORDER BY r.id)
    FROM public.road r
    WHERE r.school_id = p_school_id AND r.is_active), '[]'::jsonb),
    'types', COALESCE((SELECT jsonb_agg(to_jsonb(t) ORDER BY t.sort_order, t.id)
        FROM public.building_type_config t), '[]'::jsonb)
)
$function$;
