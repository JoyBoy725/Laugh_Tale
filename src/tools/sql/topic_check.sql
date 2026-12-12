-- 话题校验：标签只能来自系统话题表，最多 5 个。
-- 客户端即使绕过界面自己塞标签，这里也会拦下。

CREATE OR REPLACE FUNCTION public.check_post_topics(p_school_id BIGINT, p_tags TEXT[])
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
    v_bad TEXT;
BEGIN
    IF p_tags IS NULL OR array_length(p_tags, 1) IS NULL THEN
        RETURN;
    END IF;
    IF array_length(p_tags, 1) > 5 THEN
        RAISE EXCEPTION '最多选择 5 个话题';
    END IF;
    SELECT t INTO v_bad
    FROM unnest(p_tags) AS t
    WHERE NOT EXISTS (
        SELECT 1 FROM public.topic tp
        WHERE tp.name = t
          AND tp.is_active = true
          AND (tp.school_id IS NULL OR tp.school_id = p_school_id)
    )
    LIMIT 1;
    IF v_bad IS NOT NULL THEN
        RAISE EXCEPTION '话题「%」不在可选范围内', v_bad;
    END IF;
END
$function$;

REVOKE EXECUTE ON FUNCTION public.check_post_topics(BIGINT, TEXT[]) FROM anon, authenticated, public;
