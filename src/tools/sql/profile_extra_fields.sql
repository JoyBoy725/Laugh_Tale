-- 个人资料扩充：自我介绍 + 个人签名（为后续社交属性预留）。
-- 与数据库里的实际定义保持一致，重复执行安全。
-- 单条执行（本工具一次只支持一条语句）。

-- 1) 加列
ALTER TABLE public.profile ADD COLUMN IF NOT EXISTS bio text;
ALTER TABLE public.profile ADD COLUMN IF NOT EXISTS signature text;

-- 2) 服务端字数兜底（前端 maxlength 只是输入体验）
-- ⚠ 00_core_schema.sql 已建同名约束，这里先 DROP 再 ADD 保证可重复执行。
--    （PostgreSQL 的 ADD CONSTRAINT 不支持 IF NOT EXISTS，重复执行会报 42710）
ALTER TABLE public.profile DROP CONSTRAINT IF EXISTS profile_bio_len_chk;
ALTER TABLE public.profile ADD CONSTRAINT profile_bio_len_chk
    CHECK (bio IS NULL OR char_length(bio) <= 200);
ALTER TABLE public.profile DROP CONSTRAINT IF EXISTS profile_signature_len_chk;
ALTER TABLE public.profile ADD CONSTRAINT profile_signature_len_chk
    CHECK (signature IS NULL OR char_length(signature) <= 40);

-- 3) 改资料的函数：客户端不能直接 UPDATE profile（否则可能自己改 role / school_id / edu_verified），
--    所以资料只能走这个 SECURITY DEFINER 函数。
--    语义：参数传 NULL = 不修改，传空串 = 清空（COALESCE 分不清这两种，所以先读现状再决定写什么）。
CREATE OR REPLACE FUNCTION public.update_my_profile(
    p_owner_name text DEFAULT NULL::text,
    p_avatar_url text DEFAULT NULL::text,
    p_bio        text DEFAULT NULL::text,
    p_signature  text DEFAULT NULL::text
)
RETURNS profile
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
    v_profile public.profile;
    v_name    TEXT;
    v_avatar  TEXT;
    v_bio     TEXT;
    v_sign    TEXT;
BEGIN
    IF auth.uid() IS NULL THEN
        RAISE EXCEPTION '需要先登录';
    END IF;

    SELECT owner_name, avatar_url, bio, signature
      INTO v_name, v_avatar, v_bio, v_sign
      FROM public.profile
     WHERE owner_id = auth.uid();

    IF NOT FOUND THEN
        RAISE EXCEPTION '用户资料不存在';
    END IF;

    IF p_owner_name IS NOT NULL THEN
        v_name := btrim(p_owner_name);
        IF v_name = '' THEN
            RAISE EXCEPTION '昵称不能为空';
        END IF;
        IF char_length(v_name) > 20 THEN
            RAISE EXCEPTION '昵称不能超过 20 个字';
        END IF;
    END IF;

    IF p_bio IS NOT NULL THEN
        v_bio := NULLIF(btrim(p_bio), '');
        IF v_bio IS NOT NULL AND char_length(v_bio) > 200 THEN
            RAISE EXCEPTION '自我介绍不能超过 200 个字';
        END IF;
    END IF;

    IF p_signature IS NOT NULL THEN
        v_sign := NULLIF(btrim(p_signature), '');
        IF v_sign IS NOT NULL AND char_length(v_sign) > 40 THEN
            RAISE EXCEPTION '个人签名不能超过 40 个字';
        END IF;
    END IF;

    UPDATE public.profile
       SET owner_name = v_name,
           avatar_url = COALESCE(p_avatar_url, avatar_url),
           bio        = v_bio,
           signature  = v_sign,
           updated_at = now()
     WHERE owner_id = auth.uid()
     RETURNING * INTO v_profile;

    RETURN v_profile;
END
$function$;
