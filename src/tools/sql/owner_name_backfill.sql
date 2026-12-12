-- 一次性回填：把历史 owner_name 为空的帖子和评论按个人资料补齐。
-- 包成函数是因为执行接口单次只支持一条语句。
CREATE OR REPLACE FUNCTION public.backfill_owner_name()
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
    v_post integer := 0;
    v_comment integer := 0;
    v_profile integer := 0;
BEGIN
    PERFORM set_config('app.cascade', 'on', true);

    UPDATE public.profile
       SET owner_name = '微信用户'
     WHERE owner_name IS NULL OR btrim(owner_name) = '';
    GET DIAGNOSTICS v_profile = ROW_COUNT;

    UPDATE public.post
       SET owner_name = public.resolve_owner_name(owner_id)
     WHERE owner_name IS NULL OR btrim(owner_name) = '';
    GET DIAGNOSTICS v_post = ROW_COUNT;

    UPDATE public.comment
       SET owner_name = public.resolve_owner_name(owner_id)
     WHERE owner_name IS NULL OR btrim(owner_name) = '';
    GET DIAGNOSTICS v_comment = ROW_COUNT;

    PERFORM set_config('app.cascade', 'off', true);

    RETURN jsonb_build_object('profile', v_profile, 'post', v_post, 'comment', v_comment);
END
$function$;
