-- ═══════════════════════════════════════════════════════════════
-- 01_core_functions.sql —— 基础函数（RLS 策略依赖它们）
-- ═══════════════════════════════════════════════════════════════
--
-- 【为什么单独一个文件】
--   CREATE POLICY 会校验它引用的函数是否存在。is_reviewer() / is_blocked() /
--   my_school_id() / cfg_bool() 被 RLS 策略直接引用，所以必须先于策略创建。
--   而这些函数又引用表，所以必须后于 00_core_schema.sql。
--   顺序：表 → 函数 → 策略 → 触发器。
--
-- 【执行方式】migrate 模式，单次一条语句 —— 本文件是一个事务块。

-- ───────────────────────────────────────────────
-- 角色与身份判定（RLS 策略引用）
-- ───────────────────────────────────────────────

-- 当前登录用户的角色；未登录或无资料时兜底 'user'
CREATE OR REPLACE FUNCTION public.current_role()
RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER
AS $$
    SELECT COALESCE((SELECT role FROM public.profile WHERE owner_id = auth.uid() LIMIT 1), 'user');
$$;

CREATE OR REPLACE FUNCTION public.is_developer()
RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER
AS $$
    SELECT public.current_role() = 'developer';
$$;

-- 审查员包含开发者（开发者能进审查台）
CREATE OR REPLACE FUNCTION public.is_reviewer()
RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER
AS $$
    SELECT public.current_role() IN ('reviewer', 'developer');
$$;

CREATE OR REPLACE FUNCTION public.my_school_id()
RETURNS bigint
LANGUAGE sql STABLE SECURITY DEFINER
AS $$
    SELECT school_id FROM public.profile WHERE owner_id = auth.uid() LIMIT 1;
$$;

-- 昵称一律由服务端解析：profile 昵称为空时兜底「微信用户」。
-- 客户端传的 owner_name 一律被触发器覆盖。
CREATE OR REPLACE FUNCTION public.resolve_owner_name(p_owner_id text)
RETURNS text
LANGUAGE sql STABLE
AS $$
    SELECT COALESCE(NULLIF(btrim((SELECT p.owner_name FROM public.profile p WHERE p.owner_id = p_owner_id)), ''), '微信用户');
$$;

-- 我是否拉黑了这个人（SECURITY DEFINER 避免策略递归）
CREATE OR REPLACE FUNCTION public.is_blocked(p_owner_id text)
RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER
AS $$
    SELECT auth.uid() IS NOT NULL
       AND EXISTS (SELECT 1 FROM public.user_block b
                   WHERE b.blocker_id = auth.uid() AND b.blocked_id = p_owner_id);
$$;

-- 读运行时配置（jsonb 的 true/false、"true"/"false"、1/0 都认）
CREATE OR REPLACE FUNCTION public.cfg_bool(p_key text)
RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER
AS $$
    SELECT COALESCE((SELECT (value)::boolean FROM public.app_config WHERE key = p_key LIMIT 1), false);
$$;

-- 建筑合并家族：查看主建筑时把被合并进来的建筑帖子也算上
CREATE OR REPLACE FUNCTION public.building_family(p_building_id bigint)
RETURNS bigint[]
LANGUAGE sql STABLE SECURITY DEFINER
AS $$
    SELECT ARRAY(SELECT b.id FROM public.building b
                 WHERE b.id = p_building_id OR b.merged_into = p_building_id);
$$;

-- ───────────────────────────────────────────────
-- 管理员：开发者自举与授权
-- ───────────────────────────────────────────────

-- 演示用：系统里还没有开发者时，第一个调用的人成为开发者。
-- ⚠️ 上线前应该关掉这个入口（或改成邀请码），否则第一个访问者会拿到最高权限。
CREATE OR REPLACE FUNCTION public.admin_bootstrap()
RETURNS public.profile
LANGUAGE plpgsql SECURITY DEFINER
AS $$
DECLARE
    v_profile public.profile;
    v_count   integer;
BEGIN
    IF auth.uid() IS NULL THEN
        RAISE EXCEPTION '需要先登录';
    END IF;
    SELECT count(*) INTO v_count FROM public.profile WHERE role = 'developer';
    IF v_count > 0 THEN
        RAISE EXCEPTION '系统已有开发者，请让现有开发者在「用户与权限」里给你开通';
    END IF;
    UPDATE public.profile SET role = 'developer', updated_at = now()
     WHERE owner_id = auth.uid() RETURNING * INTO v_profile;
    IF v_profile.id IS NULL THEN
        RAISE EXCEPTION '用户资料不存在';
    END IF;
    RETURN v_profile;
END;
$$;

CREATE OR REPLACE FUNCTION public.admin_set_role(p_owner_id text, p_role text)
RETURNS public.profile
LANGUAGE plpgsql SECURITY DEFINER
AS $$
DECLARE
    v_profile public.profile;
BEGIN
    IF NOT public.is_developer() THEN
        RAISE EXCEPTION '仅开发者可设置角色';
    END IF;
    IF p_role NOT IN ('user', 'reviewer', 'developer') THEN
        RAISE EXCEPTION '无效角色';
    END IF;
    UPDATE public.profile SET role = p_role, updated_at = now()
     WHERE owner_id = p_owner_id RETURNING * INTO v_profile;
    IF v_profile.id IS NULL THEN
        RAISE EXCEPTION '用户不存在';
    END IF;
    RETURN v_profile;
END;
$$;

CREATE OR REPLACE FUNCTION public.admin_set_config(p_key text, p_value jsonb)
RETURNS public.app_config
LANGUAGE plpgsql SECURITY DEFINER
AS $$
DECLARE
    v_row public.app_config;
BEGIN
    IF NOT public.is_developer() THEN
        RAISE EXCEPTION '仅开发者可修改配置';
    END IF;
    INSERT INTO public.app_config (key, value, updated_at)
    VALUES (p_key, p_value, now())
    ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now()
    RETURNING * INTO v_row;
    RETURN v_row;
END;
$$;

CREATE OR REPLACE FUNCTION public.admin_set_hot(p_post_id bigint, p_hot_paid boolean, p_hot_rank integer DEFAULT NULL)
RETURNS public.post
LANGUAGE plpgsql SECURITY DEFINER
AS $$
DECLARE
    v_post public.post;
BEGIN
    IF NOT public.is_developer() THEN
        RAISE EXCEPTION '仅开发者可维护热榜';
    END IF;
    UPDATE public.post
       SET hot_paid = p_hot_paid,
           hot_rank = CASE WHEN p_hot_paid THEN p_hot_rank ELSE NULL END,
           updated_at = now()
     WHERE id = p_post_id RETURNING * INTO v_post;
    IF v_post.id IS NULL THEN
        RAISE EXCEPTION '帖子不存在';
    END IF;
    RETURN v_post;
END;
$$;

-- ───────────────────────────────────────────────
-- 管理员：学校与建筑（实体与版本分离）
-- ───────────────────────────────────────────────

CREATE OR REPLACE FUNCTION public.admin_save_school(
    p_school_id     bigint,
    p_name          text,
    p_short_name    text,
    p_city          text,
    p_center_lat    double precision,
    p_center_lng    double precision,
    p_default_scale numeric DEFAULT 16
)
RETURNS public.school
LANGUAGE plpgsql SECURITY DEFINER
AS $$
DECLARE
    v_row public.school;
BEGIN
    IF NOT public.is_developer() THEN
        RAISE EXCEPTION '仅开发者可维护学校数据';
    END IF;
    IF p_school_id IS NULL THEN
        INSERT INTO public.school (name, short_name, city, center_lat, center_lng, default_scale)
        VALUES (p_name, p_short_name, p_city, p_center_lat, p_center_lng, p_default_scale)
        RETURNING * INTO v_row;
    ELSE
        UPDATE public.school
           SET name = p_name, short_name = p_short_name, city = p_city,
               center_lat = p_center_lat, center_lng = p_center_lng, default_scale = p_default_scale
         WHERE id = p_school_id RETURNING * INTO v_row;
    END IF;
    RETURN v_row;
END;
$$;

CREATE OR REPLACE FUNCTION public.admin_save_building_type(
    p_type_key         text,
    p_type_name        text,
    p_default_sections text[],
    p_sort_order       integer DEFAULT 0
)
RETURNS public.building_type_config
LANGUAGE plpgsql SECURITY DEFINER
AS $$
DECLARE
    v_row public.building_type_config;
BEGIN
    IF NOT public.is_developer() THEN
        RAISE EXCEPTION '仅开发者可维护建筑类型';
    END IF;
    INSERT INTO public.building_type_config (type_key, type_name, default_sections, sort_order)
    VALUES (p_type_key, p_type_name, COALESCE(p_default_sections, '{}'), p_sort_order)
    ON CONFLICT (type_key) DO UPDATE
       SET type_name = EXCLUDED.type_name,
           default_sections = EXCLUDED.default_sections,
           sort_order = EXCLUDED.sort_order
    RETURNING * INTO v_row;
    RETURN v_row;
END;
$$;

-- 新增建筑（p_building_id 为 NULL）或给已有建筑新增一个版本（改名/换用途/换轮廓）。
-- 旧版本 valid_to = now() 结束，历史帖子保留且仍显示发帖时的建筑名快照。
CREATE OR REPLACE FUNCTION public.admin_save_building(
    p_school_id    bigint,
    p_building_id  bigint,
    p_code         text,
    p_name         text,
    p_type_key     text,
    p_sections     text[],
    p_outline      jsonb,
    p_description  text DEFAULT NULL,
    p_change_note  text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER
AS $$
DECLARE
    v_bid bigint;
    v_ver integer;
    v_lat double precision;
    v_lng double precision;
BEGIN
    IF NOT public.is_developer() THEN
        RAISE EXCEPTION '仅开发者可维护建筑数据';
    END IF;
    IF p_name IS NULL OR trim(p_name) = '' THEN
        RAISE EXCEPTION '建筑名称不能为空';
    END IF;
    IF p_outline IS NULL OR jsonb_array_length(p_outline) < 3 THEN
        RAISE EXCEPTION '建筑轮廓至少需要 3 个顶点';
    END IF;

    -- 中心点取轮廓顶点平均
    SELECT AVG((pt->>0)::double precision), AVG((pt->>1)::double precision)
      INTO v_lng, v_lat
      FROM jsonb_array_elements(p_outline) AS pt;

    IF p_building_id IS NULL THEN
        INSERT INTO public.building (school_id, code, status)
        VALUES (p_school_id,
                COALESCE(NULLIF(trim(p_code), ''), 'B' || extract(epoch from now())::bigint),
                'active')
        RETURNING id INTO v_bid;
        v_ver := 1;
    ELSE
        v_bid := p_building_id;
        UPDATE public.building SET status = 'active', merged_into = NULL WHERE id = v_bid;
        UPDATE public.building_version SET valid_to = now()
         WHERE building_id = v_bid AND valid_to IS NULL;
        SELECT COALESCE(MAX(version_no), 0) + 1 INTO v_ver
          FROM public.building_version WHERE building_id = v_bid;
    END IF;

    INSERT INTO public.building_version
        (building_id, version_no, name, type_key, sections, outline, center_lat, center_lng, description, change_note)
    VALUES (v_bid, v_ver, trim(p_name), p_type_key, COALESCE(p_sections, '{}'),
            p_outline, v_lat, v_lng, p_description, p_change_note);

    RETURN jsonb_build_object('building_id', v_bid, 'version_no', v_ver);
END;
$$;

-- 拆除：实体保留（帖子仍可查），当前版本结束
CREATE OR REPLACE FUNCTION public.admin_demolish_building(p_building_id bigint, p_note text DEFAULT NULL)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER
AS $$
BEGIN
    IF NOT public.is_developer() THEN
        RAISE EXCEPTION '仅开发者可维护建筑数据';
    END IF;
    UPDATE public.building SET status = 'demolished' WHERE id = p_building_id;
    UPDATE public.building_version
       SET valid_to = now(), change_note = COALESCE(p_note, change_note)
     WHERE building_id = p_building_id AND valid_to IS NULL;
    RETURN jsonb_build_object('building_id', p_building_id, 'status', 'demolished');
END;
$$;

-- 合并：两实体都保留，源建筑指向目标建筑；两边的帖子都能在目标建筑下看到
CREATE OR REPLACE FUNCTION public.admin_merge_building(p_source_id bigint, p_target_id bigint, p_note text DEFAULT NULL)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER
AS $$
BEGIN
    IF NOT public.is_developer() THEN
        RAISE EXCEPTION '仅开发者可维护建筑数据';
    END IF;
    IF p_source_id = p_target_id THEN
        RAISE EXCEPTION '不能与自身合并';
    END IF;
    UPDATE public.building SET status = 'merged', merged_into = p_target_id WHERE id = p_source_id;
    UPDATE public.building_version
       SET valid_to = now(), change_note = COALESCE(p_note, '合并到建筑 ' || p_target_id)
     WHERE building_id = p_source_id AND valid_to IS NULL;
    RETURN jsonb_build_object('source_id', p_source_id, 'target_id', p_target_id);
END;
$$;

-- ───────────────────────────────────────────────
-- 审核
-- ───────────────────────────────────────────────

CREATE OR REPLACE FUNCTION public.review_post(
    p_post_id     bigint,
    p_decision    text,
    p_note        text DEFAULT NULL,
    p_building_id bigint DEFAULT NULL
)
RETURNS public.post
LANGUAGE plpgsql SECURITY DEFINER
AS $$
DECLARE
    v_post public.post;
    v_name text;
BEGIN
    IF NOT public.is_reviewer() THEN
        RAISE EXCEPTION '仅审查员可审核帖子';
    END IF;
    IF p_decision NOT IN ('approved', 'rejected') THEN
        RAISE EXCEPTION '无效的审核结论';
    END IF;
    SELECT owner_name INTO v_name FROM public.profile WHERE owner_id = auth.uid();

    UPDATE public.post
       SET status = p_decision,
           reviewed_by = auth.uid(),
           reviewed_at = now(),
           reject_reason = CASE WHEN p_decision = 'rejected' THEN p_note ELSE NULL END,
           building_id = COALESCE(p_building_id, building_id),
           building_name_snapshot = CASE WHEN p_building_id IS NOT NULL THEN
               (SELECT v.name FROM public.building b
                JOIN public.building_version v ON v.building_id = b.id AND v.valid_to IS NULL
                WHERE b.id = p_building_id)
               ELSE building_name_snapshot END,
           updated_at = now()
     WHERE id = p_post_id RETURNING * INTO v_post;

    IF v_post.id IS NULL THEN
        RAISE EXCEPTION '帖子不存在或已被删除';
    END IF;

    INSERT INTO public.review_log (post_id, reviewer_id, reviewer_name, action, decision, note)
    VALUES (p_post_id, auth.uid(), v_name, 'manual', p_decision, p_note);

    RETURN v_post;
END;
$$;

CREATE OR REPLACE FUNCTION public.save_ai_verdict(
    p_post_id            bigint,
    p_verdict            jsonb,
    p_suggest_building_id bigint DEFAULT NULL,
    p_confidence         text DEFAULT NULL,
    p_needs_manual       boolean DEFAULT false
)
RETURNS public.post
LANGUAGE plpgsql SECURITY DEFINER
AS $$
DECLARE
    v_post public.post;
    v_name text;
BEGIN
    IF NOT public.is_reviewer() THEN
        RAISE EXCEPTION '仅审查员可写入 AI 审核结论';
    END IF;
    SELECT owner_name INTO v_name FROM public.profile WHERE owner_id = auth.uid();

    UPDATE public.post
       SET ai_verdict = p_verdict,
           ai_suggest_building_id = p_suggest_building_id,
           ai_confidence = p_confidence,
           needs_manual = p_needs_manual,
           updated_at = now()
     WHERE id = p_post_id RETURNING * INTO v_post;

    IF v_post.id IS NULL THEN
        RAISE EXCEPTION '帖子不存在或已被删除';
    END IF;

    INSERT INTO public.review_log
        (post_id, reviewer_id, reviewer_name, action, agent_section, ai_result, decision, note)
    VALUES (p_post_id, auth.uid(), v_name, 'ai_batch', v_post.section, p_verdict, p_confidence, NULL);

    RETURN v_post;
END;
$$;

-- ───────────────────────────────────────────────
-- 身份认证（两步：邮箱会话下 record → 回到微信账号 claim）
-- ───────────────────────────────────────────────

CREATE OR REPLACE FUNCTION public.record_edu_verification(p_email text, p_school_id bigint DEFAULT NULL)
RETURNS public.edu_verification
LANGUAGE plpgsql SECURITY DEFINER
AS $$
DECLARE
    v_row public.edu_verification;
BEGIN
    IF auth.uid() IS NULL THEN
        RAISE EXCEPTION '需要先完成邮箱验证码校验';
    END IF;
    IF p_email IS NULL OR position('@' in p_email) = 0 THEN
        RAISE EXCEPTION '邮箱格式不正确';
    END IF;
    INSERT INTO public.edu_verification (owner_id, email, school_id, status, verified_at)
    VALUES (auth.uid(), lower(trim(p_email)), p_school_id, 'verified', now())
    RETURNING * INTO v_row;
    RETURN v_row;
END;
$$;

CREATE OR REPLACE FUNCTION public.claim_edu_verification(p_email text)
RETURNS public.profile
LANGUAGE plpgsql SECURITY DEFINER
AS $$
DECLARE
    v_row     public.edu_verification;
    v_profile public.profile;
    v_email   text;
BEGIN
    IF auth.uid() IS NULL THEN
        RAISE EXCEPTION '需要先登录';
    END IF;
    v_email := lower(trim(p_email));

    SELECT * INTO v_row FROM public.edu_verification
     WHERE email = v_email AND status = 'verified'
       AND (claimed_by IS NULL OR claimed_by = auth.uid())
     ORDER BY verified_at DESC LIMIT 1;

    IF v_row.id IS NULL THEN
        RAISE EXCEPTION '该邮箱尚未通过验证码校验，或已被其他账号使用';
    END IF;

    UPDATE public.edu_verification
       SET status = 'claimed', claimed_by = auth.uid(), claimed_at = now()
     WHERE id = v_row.id;

    UPDATE public.profile
       SET edu_email = v_email, edu_verified = true, edu_verified_at = now(),
           school_id = COALESCE(v_row.school_id, school_id), updated_at = now()
     WHERE owner_id = auth.uid() RETURNING * INTO v_profile;

    IF v_profile.id IS NULL THEN
        RAISE EXCEPTION '用户资料不存在';
    END IF;
    RETURN v_profile;
END;
$$;

-- ───────────────────────────────────────────────
-- 个人资料（只能走 RPC：客户端不能直接 UPDATE profile）
-- ───────────────────────────────────────────────
-- NULL = 不修改，空串 = 清空（COALESCE 分不清，所以先读现状再决定写什么）

CREATE OR REPLACE FUNCTION public.update_my_profile(
    p_owner_name text,
    p_avatar_url text,
    p_bio        text,
    p_signature  text
)
RETURNS public.profile
LANGUAGE plpgsql SECURITY DEFINER
AS $$
DECLARE
    v_profile public.profile;
    v_cur     public.profile;
BEGIN
    IF auth.uid() IS NULL THEN
        RAISE EXCEPTION '需要先登录';
    END IF;

    SELECT * INTO v_cur FROM public.profile WHERE owner_id = auth.uid();
    IF v_cur.id IS NULL THEN
        RAISE EXCEPTION '用户资料不存在';
    END IF;

    IF p_owner_name IS NOT NULL AND char_length(btrim(p_owner_name)) > 20 THEN
        RAISE EXCEPTION '昵称不能超过 20 个字';
    END IF;
    IF p_bio IS NOT NULL AND char_length(p_bio) > 200 THEN
        RAISE EXCEPTION '自我介绍不能超过 200 个字';
    END IF;
    IF p_signature IS NOT NULL AND char_length(p_signature) > 40 THEN
        RAISE EXCEPTION '签名不能超过 40 个字';
    END IF;

    UPDATE public.profile
       SET owner_name = CASE WHEN p_owner_name IS NULL THEN owner_name
                             ELSE NULLIF(btrim(p_owner_name), '') END,
           avatar_url = CASE WHEN p_avatar_url IS NULL THEN avatar_url
                             ELSE NULLIF(btrim(p_avatar_url), '') END,
           bio        = CASE WHEN p_bio IS NULL THEN bio ELSE NULLIF(btrim(p_bio), '') END,
           signature  = CASE WHEN p_signature IS NULL THEN signature
                             ELSE NULLIF(btrim(p_signature), '') END
     WHERE owner_id = auth.uid() RETURNING * INTO v_profile;

    RETURN v_profile;
END;
$$;

-- ───────────────────────────────────────────────
-- 关注备注 / 拉黑（隐私字段只能走 RPC）
-- ───────────────────────────────────────────────

CREATE OR REPLACE FUNCTION public.my_follows()
RETURNS TABLE(followee_id text, remark text, is_special boolean, created_at timestamptz)
LANGUAGE plpgsql SECURITY DEFINER
AS $$
BEGIN
    IF auth.uid() IS NULL THEN
        RAISE EXCEPTION '需要先登录';
    END IF;
    -- 备注和特别关注只有本人能看：这两列已经对 anon/authenticated 收回 SELECT 权限，只能走这里。
    RETURN QUERY
    SELECT f.followee_id, f.remark, f.is_special, f.created_at
      FROM public.user_follow f
     WHERE f.follower_id = auth.uid()
     ORDER BY f.is_special DESC, f.created_at DESC;
END;
$$;

CREATE OR REPLACE FUNCTION public.set_follow_mark(p_followee_id text, p_remark text, p_is_special boolean)
RETURNS public.user_follow
LANGUAGE plpgsql SECURITY DEFINER
AS $$
DECLARE
    v_row public.user_follow;
BEGIN
    IF auth.uid() IS NULL THEN
        RAISE EXCEPTION '需要先登录';
    END IF;
    IF p_remark IS NOT NULL AND char_length(btrim(p_remark)) > 20 THEN
        RAISE EXCEPTION '备注不能超过 20 个字';
    END IF;

    -- 只能改自己关注的那一行；没有 RLS UPDATE 策略，这里再钉一次归属。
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
END;
$$;

-- 拉黑时自动解除双向关注；取消拉黑不恢复关注
CREATE OR REPLACE FUNCTION public.set_block(p_blocked_id text, p_block boolean)
RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER
AS $$
DECLARE
    v_uid text := auth.uid();
BEGIN
    IF v_uid IS NULL THEN
        RAISE EXCEPTION '需要先登录';
    END IF;
    IF p_blocked_id IS NULL OR btrim(p_blocked_id) = '' THEN
        RAISE EXCEPTION '用户不存在';
    END IF;
    IF p_blocked_id = v_uid THEN
        RAISE EXCEPTION '不能拉黑自己';
    END IF;

    IF p_block THEN
        IF NOT EXISTS (SELECT 1 FROM public.profile WHERE owner_id = p_blocked_id) THEN
            RAISE EXCEPTION '用户不存在';
        END IF;
        INSERT INTO public.user_block (blocker_id, blocked_id)
        VALUES (v_uid, p_blocked_id)
        ON CONFLICT (blocker_id, blocked_id) DO NOTHING;

        DELETE FROM public.user_follow
         WHERE (follower_id = v_uid AND followee_id = p_blocked_id)
            OR (follower_id = p_blocked_id AND followee_id = v_uid);
    ELSE
        DELETE FROM public.user_block WHERE blocker_id = v_uid AND blocked_id = p_blocked_id;
    END IF;

    RETURN p_block;
END;
$$;

-- ───────────────────────────────────────────────
-- 赏金（支付留空：demo_paid 是演示占位）
-- ───────────────────────────────────────────────

CREATE OR REPLACE FUNCTION public.bounty_accept(p_post_id bigint)
RETURNS public.bounty_order
LANGUAGE plpgsql SECURITY DEFINER
AS $$
DECLARE
    v_post  public.post;
    v_order public.bounty_order;
    v_name  text;
BEGIN
    SELECT * INTO v_post FROM public.post WHERE id = p_post_id;
    IF v_post.id IS NULL THEN
        RAISE EXCEPTION '帖子不存在';
    END IF;
    IF v_post.status <> 'approved' THEN
        RAISE EXCEPTION '帖子尚未通过审核';
    END IF;
    IF v_post.bounty_type NOT IN ('free', 'paid') THEN
        RAISE EXCEPTION '该帖子不是赏金任务';
    END IF;
    IF v_post.bounty_status <> 'open' THEN
        RAISE EXCEPTION '该赏金任务已被接单或已结束';
    END IF;
    IF v_post.owner_id = auth.uid() THEN
        RAISE EXCEPTION '不能接自己发布的赏金任务';
    END IF;

    SELECT owner_name INTO v_name FROM public.profile WHERE owner_id = auth.uid();

    INSERT INTO public.bounty_order
        (post_id, publisher_id, acceptor_id, acceptor_name, amount, status, accepted_at)
    VALUES (p_post_id, v_post.owner_id, auth.uid(), v_name, v_post.bounty_amount, 'accepted', now())
    RETURNING * INTO v_order;

    UPDATE public.post
       SET bounty_status = 'accepted', bounty_acceptor_id = auth.uid(), updated_at = now()
     WHERE id = p_post_id;

    RETURN v_order;
END;
$$;

CREATE OR REPLACE FUNCTION public.bounty_submit(p_post_id bigint, p_note text DEFAULT NULL)
RETURNS public.bounty_order
LANGUAGE plpgsql SECURITY DEFINER
AS $$
DECLARE
    v_order public.bounty_order;
BEGIN
    SELECT * INTO v_order FROM public.bounty_order WHERE post_id = p_post_id AND status = 'accepted';
    IF v_order.id IS NULL THEN
        RAISE EXCEPTION '没有进行中的赏金任务';
    END IF;
    IF v_order.acceptor_id <> auth.uid() THEN
        RAISE EXCEPTION '只有接单人可以提交完成';
    END IF;

    UPDATE public.bounty_order
       SET status = 'submitted', submitted_at = now(),
           payment_note = COALESCE(p_note, payment_note)
     WHERE id = v_order.id RETURNING * INTO v_order;

    UPDATE public.post SET bounty_status = 'submitted', updated_at = now() WHERE id = p_post_id;
    RETURN v_order;
END;
$$;

CREATE OR REPLACE FUNCTION public.bounty_confirm(p_post_id bigint)
RETURNS public.bounty_order
LANGUAGE plpgsql SECURITY DEFINER
AS $$
DECLARE
    v_order public.bounty_order;
BEGIN
    SELECT * INTO v_order FROM public.bounty_order WHERE post_id = p_post_id AND status = 'submitted';
    IF v_order.id IS NULL THEN
        RAISE EXCEPTION '没有待确认的赏金任务';
    END IF;
    IF v_order.publisher_id <> auth.uid() THEN
        RAISE EXCEPTION '只有发布者可以确认完成';
    END IF;

    -- ⚠️ 支付留空：这里只把 payment_status 标成 demo_paid，不发生真实资金转移。
    --    真实支付接入后替换这一行即可，业务逻辑不用改。
    UPDATE public.bounty_order
       SET status = 'done', completed_at = now(), payment_status = 'demo_paid',
           payment_note = COALESCE(payment_note, '演示占位：真实支付接入后此处改为实际付款')
     WHERE id = v_order.id RETURNING * INTO v_order;

    UPDATE public.post SET bounty_status = 'done', updated_at = now() WHERE id = p_post_id;
    RETURN v_order;
END;
$$;

CREATE OR REPLACE FUNCTION public.bounty_cancel(p_post_id bigint)
RETURNS public.bounty_order
LANGUAGE plpgsql SECURITY DEFINER
AS $$
DECLARE
    v_order public.bounty_order;
BEGIN
    SELECT * INTO v_order FROM public.bounty_order
     WHERE post_id = p_post_id AND status IN ('open', 'accepted', 'submitted');
    IF v_order.id IS NULL THEN
        RAISE EXCEPTION '没有可取消的赏金任务';
    END IF;
    IF v_order.publisher_id <> auth.uid() AND v_order.acceptor_id <> auth.uid() THEN
        RAISE EXCEPTION '只有发布者或接单人可以取消';
    END IF;

    UPDATE public.bounty_order SET status = 'cancelled' WHERE id = v_order.id RETURNING * INTO v_order;
    UPDATE public.post SET bounty_status = 'cancelled', updated_at = now() WHERE id = p_post_id;
    RETURN v_order;
END;
$$;

-- ───────────────────────────────────────────────
-- 反馈处理
-- ───────────────────────────────────────────────

CREATE OR REPLACE FUNCTION public.admin_reply_feedback(p_feedback_id bigint, p_status text, p_reply text DEFAULT NULL)
RETURNS public.feedback
LANGUAGE plpgsql SECURITY DEFINER
AS $$
DECLARE
    v_row public.feedback;
BEGIN
    IF NOT public.is_developer() THEN
        RAISE EXCEPTION '仅开发者可处理反馈';
    END IF;
    IF p_status NOT IN ('received', 'in_developer', 'processing', 'done') THEN
        RAISE EXCEPTION '无效状态';
    END IF;

    UPDATE public.feedback
       SET status = p_status,
           developer_reply = COALESCE(p_reply, developer_reply),
           replied_at = CASE WHEN p_reply IS NOT NULL THEN now() ELSE replied_at END,
           updated_at = now()
     WHERE id = p_feedback_id RETURNING * INTO v_row;

    IF v_row.id IS NULL THEN
        RAISE EXCEPTION '反馈不存在';
    END IF;
    RETURN v_row;
END;
$$;

-- ───────────────────────────────────────────────
-- 成就（读时计算：统计真实数据对照定义表，不做事件驱动）
-- ───────────────────────────────────────────────

CREATE OR REPLACE FUNCTION public.my_achievements()
RETURNS TABLE(
    code          text,
    name          text,
    description   text,
    badge_text    text,
    metric        text,
    threshold     integer,
    current_value bigint,
    achieved      boolean,
    notified      boolean,
    reward_type   text,
    reward_amount numeric,
    reward_note   text,
    sort_order    integer
)
LANGUAGE plpgsql SECURITY DEFINER
AS $$
DECLARE
    v_uid text := auth.uid();
BEGIN
    IF v_uid IS NULL THEN
        RAISE EXCEPTION '需要先登录';
    END IF;

    RETURN QUERY
    WITH stats AS (
        SELECT (SELECT COUNT(*) FROM public.post WHERE owner_id = v_uid AND status = 'approved')::bigint AS approved_post_count,
               (SELECT COUNT(*) FROM public.post WHERE owner_id = v_uid)::bigint AS post_count,
               (SELECT COUNT(*) FROM public.post WHERE owner_id = v_uid AND bounty_type <> 'none')::bigint AS bounty_published,
               (SELECT COUNT(*) FROM public.bounty_order WHERE acceptor_id = v_uid AND status = 'done')::bigint AS bounty_done,
               (SELECT COUNT(*) FROM public.comment WHERE owner_id = v_uid)::bigint AS comment_count,
               (SELECT COUNT(*) FROM public.user_follow WHERE followee_id = v_uid)::bigint AS follower_count,
               (SELECT COUNT(*) FROM public.post_collect WHERE owner_id = v_uid)::bigint AS collect_count
    ),
    vals AS (
        SELECT d.id, d.code, d.name, d.description, d.badge_text, d.metric, d.threshold,
               d.reward_type, d.reward_amount, d.reward_note, d.sort_order,
               (CASE d.metric
                    WHEN 'approved_post_count' THEN s.approved_post_count
                    WHEN 'post_count'          THEN s.post_count
                    WHEN 'bounty_published'    THEN s.bounty_published
                    WHEN 'bounty_done'         THEN s.bounty_done
                    WHEN 'comment_count'       THEN s.comment_count
                    WHEN 'follower_count'      THEN s.follower_count
                    WHEN 'collect_count'       THEN s.collect_count
                    ELSE 0 END) AS current_value
          FROM public.achievement_def d CROSS JOIN stats s
         WHERE d.is_active
    )
    SELECT v.code, v.name, v.description, v.badge_text, v.metric, v.threshold, v.current_value,
           (v.current_value >= v.threshold) AS achieved,
           COALESCE(c.notified, false),
           v.reward_type, v.reward_amount, v.reward_note, v.sort_order
      FROM vals v
      LEFT JOIN public.achievement_claim c
        ON c.owner_id = v_uid AND c.achievement_code = v.code
     ORDER BY v.sort_order, v.id;
END;
$$;

-- ───────────────────────────────────────────────
-- 授权
-- ───────────────────────────────────────────────

GRANT EXECUTE ON FUNCTION
    public.current_role(), public.is_developer(), public.is_reviewer(),
    public.my_school_id(), public.resolve_owner_name(text), public.is_blocked(text),
    public.cfg_bool(text), public.building_family(bigint),
    public.admin_bootstrap(), public.admin_set_role(text, text),
    public.admin_set_config(text, jsonb), public.admin_set_hot(bigint, boolean, integer),
    public.admin_save_school(bigint, text, text, text, double precision, double precision, numeric),
    public.admin_save_building_type(text, text, text[], integer),
    public.admin_save_building(bigint, bigint, text, text, text, text[], jsonb, text, text),
    public.admin_demolish_building(bigint, text),
    public.admin_merge_building(bigint, bigint, text),
    public.review_post(bigint, text, text, bigint),
    public.save_ai_verdict(bigint, jsonb, bigint, text, boolean),
    public.record_edu_verification(text, bigint), public.claim_edu_verification(text),
    public.update_my_profile(text, text, text, text),
    public.my_follows(), public.set_follow_mark(text, text, boolean),
    public.set_block(text, boolean),
    public.bounty_accept(bigint), public.bounty_submit(bigint, text),
    public.bounty_confirm(bigint), public.bounty_cancel(bigint),
    public.admin_reply_feedback(bigint, text, text),
    public.my_achievements()
TO anon, authenticated;
