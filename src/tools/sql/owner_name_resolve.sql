-- 统一的「展示用昵称」解析：优先取个人资料，没有则兜底为「微信用户」。
-- 帖子与评论的 owner_name 是冗余快照字段，一律由服务端从这里取值，
-- 不再信任客户端传上来的值，避免出现 null 导致列表显示成无名氏。
CREATE OR REPLACE FUNCTION public.resolve_owner_name(p_owner_id text)
RETURNS text
LANGUAGE sql
STABLE
AS $function$
    SELECT COALESCE(
        NULLIF(btrim((SELECT p.owner_name FROM public.profile p WHERE p.owner_id = p_owner_id)), ''),
        '微信用户'
    );
$function$;
