-- 通用 updated_at 刷新；昵称级联同步（app.cascade = 'on'）时保持原值，
-- 避免用户改昵称把全部历史帖子顶到「最新」最前面。
CREATE OR REPLACE FUNCTION public.touch_updated_at()
RETURNS trigger
LANGUAGE plpgsql
AS $function$
BEGIN
    IF COALESCE(current_setting('app.cascade', true), '') = 'on' THEN
        NEW.updated_at := OLD.updated_at;
        RETURN NEW;
    END IF;
    NEW.updated_at := now();
    RETURN NEW;
END
$function$;
