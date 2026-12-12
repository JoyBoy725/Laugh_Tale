-- 开发者整体替换某校道路（管理页粘贴的 roads JSON 直接灌进来）。
-- p_roads: [{"name":"主干道","kind":"road","path":[[lng,lat],...]}, ...]
CREATE OR REPLACE FUNCTION public.admin_replace_roads(p_school_id bigint, p_roads jsonb)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
    v_count INTEGER := 0;
    v_item JSONB;
BEGIN
    IF NOT public.is_developer() THEN
        RAISE EXCEPTION '仅开发者可维护道路数据';
    END IF;
    DELETE FROM public.road WHERE school_id = p_school_id;
    FOR v_item IN SELECT * FROM jsonb_array_elements(COALESCE(p_roads, '[]'::jsonb))
    LOOP
        IF v_item->'path' IS NULL OR jsonb_array_length(v_item->'path') < 2 THEN
            RAISE EXCEPTION '道路至少需要 2 个点';
        END IF;
        INSERT INTO public.road (school_id, name, kind, path)
        VALUES (p_school_id, v_item->>'name', COALESCE(v_item->>'kind', 'road'), v_item->'path');
        v_count := v_count + 1;
    END LOOP;
    RETURN v_count;
END
$function$;
