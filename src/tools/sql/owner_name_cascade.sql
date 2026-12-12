-- 改名后把历史帖子和评论的 owner_name 一起同步过去。
-- post / comment 的 UPDATE RLS 只允许作者改自己的内容，这里用 SECURITY DEFINER 绕过；
-- 通过 app.cascade 标记让写入触发器走早退分支，不刷新 updated_at、不重算赏金状态。
CREATE OR REPLACE FUNCTION public.cascade_owner_name()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
    v_name text;
BEGIN
    IF NEW.owner_name IS NOT DISTINCT FROM OLD.owner_name THEN
        RETURN NEW;
    END IF;

    v_name := public.resolve_owner_name(NEW.owner_id);
    IF v_name IS NULL THEN
        RETURN NEW;
    END IF;

    PERFORM set_config('app.cascade', 'on', true);

    UPDATE public.post
       SET owner_name = v_name
     WHERE owner_id = NEW.owner_id
       AND owner_name IS DISTINCT FROM v_name;

    UPDATE public.comment
       SET owner_name = v_name
     WHERE owner_id = NEW.owner_id
       AND owner_name IS DISTINCT FROM v_name;

    UPDATE public.feedback
       SET owner_name = v_name
     WHERE owner_id = NEW.owner_id
       AND owner_name IS DISTINCT FROM v_name;

    PERFORM set_config('app.cascade', 'off', true);

    RETURN NEW;
END
$function$;

DROP TRIGGER IF EXISTS profile_cascade_owner_name ON public.profile;
CREATE TRIGGER profile_cascade_owner_name
AFTER UPDATE OF owner_name ON public.profile
FOR EACH ROW
EXECUTE FUNCTION public.cascade_owner_name();
