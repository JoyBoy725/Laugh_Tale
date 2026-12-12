-- 关注备注 + 特别关注。
-- 备注和特别关注是关注者的私有数据，别的用户不该看到，所以：
--   1) 两列对 anon / authenticated 收回 SELECT 权限（表级 SELECT 会覆盖列级，所以先撤表级再按列授予）；
--   2) 读写只能走两个 SECURITY DEFINER 函数，函数内部用 auth.uid() 钉住归属。
-- 与数据库里的实际定义保持一致，重复执行安全。
-- 单条执行（本工具一次只支持一条语句）。

-- 1) 加列
ALTER TABLE public.user_follow ADD COLUMN IF NOT EXISTS remark text;
ALTER TABLE public.user_follow ADD COLUMN IF NOT EXISTS is_special boolean NOT NULL DEFAULT false;

-- 2) 服务端字数兜底
-- ⚠ 00_core_schema.sql 已建同名约束，这里先 DROP 再 ADD 保证可重复执行。
--    （PostgreSQL 的 ADD CONSTRAINT 不支持 IF NOT EXISTS，重复执行会报 42710）
ALTER TABLE public.user_follow DROP CONSTRAINT IF EXISTS user_follow_remark_len_chk;
ALTER TABLE public.user_follow ADD CONSTRAINT user_follow_remark_len_chk
    CHECK (remark IS NULL OR char_length(remark) <= 20);

-- 3) 列级权限：公开的 4 列人人可读，备注和特别关注只有函数能读
REVOKE SELECT ON public.user_follow FROM anon, authenticated;
GRANT SELECT (id, follower_id, followee_id, created_at) ON public.user_follow TO anon, authenticated;

-- 4) 读：本人全部关注，带备注和特别关注；特别关注排在前面
CREATE OR REPLACE FUNCTION public.my_follows()
RETURNS TABLE(followee_id text, remark text, is_special boolean, created_at timestamptz)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
BEGIN
    IF auth.uid() IS NULL THEN
        RAISE EXCEPTION '需要先登录';
    END IF;
    RETURN QUERY
    SELECT f.followee_id, f.remark, f.is_special, f.created_at
      FROM public.user_follow f
     WHERE f.follower_id = auth.uid()
     ORDER BY f.is_special DESC, f.created_at DESC;
END
$function$;

-- 5) 写：只能改自己关注的那一行。参数传 NULL = 不修改，传空串 = 清空备注。
CREATE OR REPLACE FUNCTION public.set_follow_mark(
    p_followee_id text,
    p_remark      text    DEFAULT NULL::text,
    p_is_special  boolean DEFAULT NULL::boolean
)
RETURNS user_follow
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
    v_row public.user_follow;
BEGIN
    IF auth.uid() IS NULL THEN
        RAISE EXCEPTION '需要先登录';
    END IF;
    IF p_remark IS NOT NULL AND char_length(btrim(p_remark)) > 20 THEN
        RAISE EXCEPTION '备注不能超过 20 个字';
    END IF;

    UPDATE public.user_follow
       SET remark     = CASE WHEN p_remark IS NULL THEN remark ELSE NULLIF(btrim(p_remark), '') END,
           is_special = COALESCE(p_is_special, is_special)
     WHERE follower_id = auth.uid()
       AND followee_id = p_followee_id
     RETURNING * INTO v_row;

    IF v_row.id IS NULL THEN
        RAISE EXCEPTION '还没有关注这个人';
    END IF;

    RETURN v_row;
END
$function$;

-- 6) 授权
GRANT EXECUTE ON FUNCTION public.my_follows() TO authenticated;
GRANT EXECUTE ON FUNCTION public.set_follow_mark(text, text, boolean) TO authenticated;
