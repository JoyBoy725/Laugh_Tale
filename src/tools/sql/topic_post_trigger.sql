-- 话题校验挂到 post 表：新增必检；修改时只有标签变了才检
-- （避免某个话题停用后，审查员改状态之类的无关更新被拦下）。

CREATE OR REPLACE FUNCTION public.post_check_topics()
RETURNS trigger
LANGUAGE plpgsql
AS $function$
BEGIN
    IF TG_OP = 'INSERT' OR NEW.tags IS DISTINCT FROM OLD.tags THEN
        PERFORM public.check_post_topics(NEW.school_id, NEW.tags);
    END IF;
    RETURN NEW;
END
$function$;

DROP TRIGGER IF EXISTS post_check_topics ON public.post;
CREATE TRIGGER post_check_topics
BEFORE INSERT OR UPDATE ON public.post
FOR EACH ROW
EXECUTE FUNCTION public.post_check_topics();
