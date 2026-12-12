-- 资料写入归一化：昵称为空时由服务端兜底，保证 resolve_owner_name 之外不会出现 null。
CREATE OR REPLACE FUNCTION public.profile_before_write()
RETURNS trigger
LANGUAGE plpgsql
AS $function$
BEGIN
    IF TG_OP = 'INSERT' THEN
        IF NEW.owner_name IS NULL OR btrim(NEW.owner_name) = '' THEN
            NEW.owner_name := public.resolve_owner_name(NEW.owner_id);
        END IF;
    END IF;
    RETURN NEW;
END
$function$;

DROP TRIGGER IF EXISTS profile_before_write ON public.profile;
CREATE TRIGGER profile_before_write
BEFORE INSERT ON public.profile
FOR EACH ROW
EXECUTE FUNCTION public.profile_before_write();
