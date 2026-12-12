-- ════════════════════════════════════════════════════════════════════
-- 02_core_rls.sql —— 核心表的行级安全策略（RLS）
--
-- ⚠ 必须在 00_core_schema.sql 和 01_core_functions.sql 之后执行。
--   原因：CREATE POLICY 会校验它引用的函数是否存在（is_reviewer() /
--   is_blocked() / my_school_id() / cfg_bool()），而这些函数又引用表。
--   所以顺序必须是「表 → 函数 → 策略」，写在一个文件里会前后矛盾。
--
-- ⚠ 建表 + RLS 是两道独立的门：
--   平台建表时会自动给 authenticated 表级 SELECT/INSERT/UPDATE/DELETE，
--   给 anon 表级 SELECT。**不能靠 GRANT 收口，靠这里没有对应策略来拦。**
--   RLS 开启后，没有策略的操作 = 静默 0 行（不是报错）。
--
-- 全部脚本可重复执行：先 DROP POLICY IF EXISTS 再 CREATE。
-- ════════════════════════════════════════════════════════════════════

-- ═══ 1. 开启 RLS ═══
ALTER TABLE public.school                 ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.building               ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.building_version       ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.building_type_config   ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.profile                ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.edu_verification       ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.user_follow            ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.user_block             ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.post                   ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.comment                ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.post_like              ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.post_collect           ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.comment_like           ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.bounty_order           ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.review_log             ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.notification           ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.feedback               ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.achievement_def        ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.achievement_claim      ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.app_config             ENABLE ROW LEVEL SECURITY;

-- ═══ 2. 公共只读表：所有人可读，只有管理员函数能写 ═══
-- 这些表的数据只能通过 01_core_functions.sql 里的 admin_* 函数改
-- （SECURITY DEFINER 绕过 RLS），所以这里只给 SELECT 策略。

DROP POLICY IF EXISTS school_read_all ON public.school;
CREATE POLICY school_read_all ON public.school
    FOR SELECT TO anon, authenticated USING (true);

DROP POLICY IF EXISTS building_read_all ON public.building;
CREATE POLICY building_read_all ON public.building
    FOR SELECT TO anon, authenticated USING (true);

DROP POLICY IF EXISTS building_version_read_all ON public.building_version;
CREATE POLICY building_version_read_all ON public.building_version
    FOR SELECT TO anon, authenticated USING (true);

DROP POLICY IF EXISTS building_type_config_read_all ON public.building_type_config;
CREATE POLICY building_type_config_read_all ON public.building_type_config
    FOR SELECT TO anon, authenticated USING (true);

DROP POLICY IF EXISTS achievement_def_read_all ON public.achievement_def;
CREATE POLICY achievement_def_read_all ON public.achievement_def
    FOR SELECT TO anon, authenticated USING (true);

DROP POLICY IF EXISTS app_config_read_all ON public.app_config;
CREATE POLICY app_config_read_all ON public.app_config
    FOR SELECT TO anon, authenticated USING (true);

-- ═══ 3. 个人资料 ═══
-- 所有人可读（列表要显示昵称）；只能建自己的，且建的时候不能自带权限。

DROP POLICY IF EXISTS profile_read_all ON public.profile;
CREATE POLICY profile_read_all ON public.profile
    FOR SELECT TO anon, authenticated USING (true);

DROP POLICY IF EXISTS profile_insert_own ON public.profile;
CREATE POLICY profile_insert_own ON public.profile
    FOR INSERT TO authenticated
    WITH CHECK (
        owner_id = auth.uid()
        AND role = 'user'          -- 不能自封 developer / reviewer
        AND school_id IS NULL      -- 学校和认证只能走 edu 验证流程
        AND edu_email IS NULL
        AND edu_verified = false
    );
-- ⚠ 没有 profile 的 UPDATE / DELETE 策略：改资料只能走 update_my_profile()
--   函数（SECURITY DEFINER），这样才能连着 edu_email / role 一起改。

-- ═══ 4. edu 邮箱认证记录 ═══
-- 只有本人可读。写入走 record_edu_verification() / claim_edu_verification()。

DROP POLICY IF EXISTS edu_verification_read_own ON public.edu_verification;
CREATE POLICY edu_verification_read_own ON public.edu_verification
    FOR SELECT TO authenticated USING (owner_id = auth.uid());

-- ═══ 5. 关注 / 拉黑 ═══
-- ⚠ user_follow 的 remark（备注）和 is_special（特别关注）是隐私列，
--   授权在 00_core_schema.sql 里做了列级收口（先撤表级 SELECT 再 GRANT 列级）。
--   这里的 SELECT 策略仍然对所有人放行 —— 是「行」可读，不是「列」可读。

DROP POLICY IF EXISTS user_follow_read_all ON public.user_follow;
CREATE POLICY user_follow_read_all ON public.user_follow
    FOR SELECT TO anon, authenticated USING (true);

DROP POLICY IF EXISTS user_follow_insert_own ON public.user_follow;
CREATE POLICY user_follow_insert_own ON public.user_follow
    FOR INSERT TO public
    WITH CHECK (
        follower_id = auth.uid()
        AND followee_id <> auth.uid()     -- 不能关注自己
        AND NOT EXISTS (                  -- 双方任一拉黑过对方就不能关注
            SELECT 1 FROM public.user_block b
             WHERE (b.blocker_id = auth.uid() AND b.blocked_id = user_follow.followee_id)
                OR (b.blocker_id = user_follow.followee_id AND b.blocked_id = auth.uid())
        )
    );

DROP POLICY IF EXISTS user_follow_delete_own ON public.user_follow;
CREATE POLICY user_follow_delete_own ON public.user_follow
    FOR DELETE TO authenticated USING (follower_id = auth.uid());
-- ⚠ 没有 UPDATE 策略：改备注只能走 set_follow_mark() 函数，
--   否则客户端能改 follower_id（把关注关系转给别人）。

DROP POLICY IF EXISTS user_block_read_own ON public.user_block;
CREATE POLICY user_block_read_own ON public.user_block
    FOR SELECT TO public USING (blocker_id = auth.uid());
-- ⚠ 拉黑名单只有本人可读。被拉黑的人看不到自己被谁拉黑了。

-- ═══ 6. 帖子 ═══

DROP POLICY IF EXISTS post_read ON public.post;
CREATE POLICY post_read ON public.post
    FOR SELECT TO public
    USING (
        (status = 'approved' OR owner_id = auth.uid() OR is_reviewer())
        AND (owner_id = auth.uid() OR is_reviewer() OR NOT is_blocked(owner_id))
    );
-- 读得到的条件：已过审 / 自己的 / 自己是审查员；
-- 且不是「被自己拉黑的人」的帖子（拉黑对审查员和自己无效）。

DROP POLICY IF EXISTS post_insert_own ON public.post;
CREATE POLICY post_insert_own ON public.post
    FOR INSERT TO authenticated
    WITH CHECK (
        owner_id = auth.uid()
        AND status = 'pending'            -- 先审后发：只能提交待审
        AND like_count = 0 AND comment_count = 0
        AND collect_count = 0 AND view_count = 0
        AND hot_paid = false AND hot_rank IS NULL
        AND ai_verdict IS NULL AND ai_suggest_building_id IS NULL
        AND ai_confidence IS NULL AND needs_manual = false
        AND reviewed_by IS NULL AND reviewed_at IS NULL AND reject_reason IS NULL
        AND bounty_status = ANY (ARRAY['none', 'open'])
        AND bounty_acceptor_id IS NULL
        -- 校内版块只能发本校的；校外版块不限学校
        AND (section = 'outside' OR my_school_id() IS NULL OR school_id = my_school_id())
        -- 开了「必须认证才能发帖」开关时，未认证用户一律不能发
        AND (my_school_id() IS NOT NULL OR NOT cfg_bool('require_certified_to_post'))
    );

DROP POLICY IF EXISTS post_update_own ON public.post;
CREATE POLICY post_update_own ON public.post
    FOR UPDATE TO authenticated
    USING (owner_id = auth.uid() AND status = 'pending')
    WITH CHECK (
        owner_id = auth.uid() AND status = 'pending'
        AND like_count = 0 AND comment_count = 0
        AND collect_count = 0 AND view_count = 0
        AND hot_paid = false AND hot_rank IS NULL
        AND ai_verdict IS NULL AND ai_suggest_building_id IS NULL
        AND ai_confidence IS NULL AND needs_manual = false
        AND reviewed_by IS NULL AND reviewed_at IS NULL AND reject_reason IS NULL
        AND bounty_status = ANY (ARRAY['none', 'open'])
        AND bounty_acceptor_id IS NULL
        AND (section = 'outside' OR my_school_id() IS NULL OR school_id = my_school_id())
    );
-- ⚠ 只能改「待审」状态的帖子：过审后正文不能再改（否则先审后发形同虚设）。
-- ⚠ 注意 UPDATE 的 USING 和 WITH CHECK 都要求 status = 'pending'，
--   所以用户自己没法把帖子改成 approved —— 只能靠 review_post() 函数。

DROP POLICY IF EXISTS post_delete_own ON public.post;
CREATE POLICY post_delete_own ON public.post
    FOR DELETE TO authenticated USING (owner_id = auth.uid());

-- ═══ 7. 评论 ═══

DROP POLICY IF EXISTS comment_read ON public.comment;
CREATE POLICY comment_read ON public.comment
    FOR SELECT TO public
    USING (
        (status = 'approved' OR owner_id = auth.uid() OR is_reviewer())
        AND (owner_id = auth.uid() OR is_reviewer() OR NOT is_blocked(owner_id))
    );

DROP POLICY IF EXISTS comment_insert_own ON public.comment;
CREATE POLICY comment_insert_own ON public.comment
    FOR INSERT TO authenticated
    WITH CHECK (
        owner_id = auth.uid()
        AND status = 'approved'            -- 评论直接过审（敏感词由触发器拦）
        AND EXISTS (
            SELECT 1 FROM public.post p
             WHERE p.id = comment.post_id AND p.status = 'approved'
        )
    );
-- ⚠ 只能给已过审的帖子评论。未过审的帖子连评论都写不进去。

DROP POLICY IF EXISTS comment_delete_own ON public.comment;
CREATE POLICY comment_delete_own ON public.comment
    FOR DELETE TO authenticated USING (owner_id = auth.uid());
-- ⚠ 没有 UPDATE 策略：评论发出去不能改（抽检标记由触发器内部通道改）。

-- ═══ 8. 点赞 / 收藏 ═══

DROP POLICY IF EXISTS post_like_read_all ON public.post_like;
CREATE POLICY post_like_read_all ON public.post_like
    FOR SELECT TO anon, authenticated USING (true);

DROP POLICY IF EXISTS post_like_insert_own ON public.post_like;
CREATE POLICY post_like_insert_own ON public.post_like
    FOR INSERT TO authenticated
    WITH CHECK (
        owner_id = auth.uid()
        AND EXISTS (SELECT 1 FROM public.post p
                     WHERE p.id = post_like.post_id AND p.status = 'approved')
    );

DROP POLICY IF EXISTS post_like_delete_own ON public.post_like;
CREATE POLICY post_like_delete_own ON public.post_like
    FOR DELETE TO authenticated USING (owner_id = auth.uid());

DROP POLICY IF EXISTS post_collect_read_own ON public.post_collect;
CREATE POLICY post_collect_read_own ON public.post_collect
    FOR SELECT TO authenticated USING (owner_id = auth.uid());
-- ⚠ 收藏是隐私：只有本人可读（别人看不到你收藏了什么）。

DROP POLICY IF EXISTS post_collect_insert_own ON public.post_collect;
CREATE POLICY post_collect_insert_own ON public.post_collect
    FOR INSERT TO authenticated
    WITH CHECK (
        owner_id = auth.uid()
        AND EXISTS (SELECT 1 FROM public.post p
                     WHERE p.id = post_collect.post_id AND p.status = 'approved')
    );

DROP POLICY IF EXISTS post_collect_delete_own ON public.post_collect;
CREATE POLICY post_collect_delete_own ON public.post_collect
    FOR DELETE TO authenticated USING (owner_id = auth.uid());

DROP POLICY IF EXISTS comment_like_read_all ON public.comment_like;
CREATE POLICY comment_like_read_all ON public.comment_like
    FOR SELECT TO public USING (true);

DROP POLICY IF EXISTS comment_like_insert_own ON public.comment_like;
CREATE POLICY comment_like_insert_own ON public.comment_like
    FOR INSERT TO public
    WITH CHECK (
        owner_id = auth.uid()
        AND EXISTS (
            SELECT 1 FROM public.comment c
              JOIN public.post p ON p.id = c.post_id
             WHERE c.id = comment_like.comment_id AND p.status = 'approved'
        )
    );

DROP POLICY IF EXISTS comment_like_delete_own ON public.comment_like;
CREATE POLICY comment_like_delete_own ON public.comment_like
    FOR DELETE TO public USING (owner_id = auth.uid());

-- ═══ 9. 赏金订单 ═══
-- 只有「已过审帖子的订单」或「自己的帖子」或「审查员」可读。
-- 所有状态流转都走 bounty_accept / bounty_submit / bounty_confirm / bounty_cancel
-- 四个 SECURITY DEFINER 函数，这里不给写策略。

DROP POLICY IF EXISTS bounty_order_read ON public.bounty_order;
CREATE POLICY bounty_order_read ON public.bounty_order
    FOR SELECT TO anon, authenticated
    USING (
        EXISTS (
            SELECT 1 FROM public.post p
             WHERE p.id = bounty_order.post_id
               AND (p.status = 'approved' OR p.owner_id = auth.uid() OR is_reviewer())
        )
    );

-- ═══ 10. 审核日志 / 通知 / 反馈 ═══

DROP POLICY IF EXISTS review_log_read_reviewer ON public.review_log;
CREATE POLICY review_log_read_reviewer ON public.review_log
    FOR SELECT TO authenticated USING (is_reviewer());

DROP POLICY IF EXISTS notification_read_own ON public.notification;
CREATE POLICY notification_read_own ON public.notification
    FOR SELECT TO public
    USING (owner_id = auth.uid() AND NOT is_blocked(actor_id));
-- ⚠ 拉黑后，被拉黑者产生的通知一并隐藏。

DROP POLICY IF EXISTS notification_update_own ON public.notification;
CREATE POLICY notification_update_own ON public.notification
    FOR UPDATE TO public
    USING (owner_id = auth.uid())
    WITH CHECK (owner_id = auth.uid());
-- 只用于「标为已读」。触发器负责写入（SECURITY DEFINER）。

DROP POLICY IF EXISTS feedback_insert_own ON public.feedback;
CREATE POLICY feedback_insert_own ON public.feedback
    FOR INSERT TO authenticated
    WITH CHECK (owner_id = auth.uid() AND status = 'received');

DROP POLICY IF EXISTS feedback_read_own_or_dev ON public.feedback;
CREATE POLICY feedback_read_own_or_dev ON public.feedback
    FOR SELECT TO authenticated
    USING (owner_id = auth.uid() OR is_developer());
-- ⚠ 没有 UPDATE 策略：开发者回复走 admin_reply_feedback() 函数。

-- ═══ 11. 成就领取 ═══

DROP POLICY IF EXISTS achievement_claim_read_own ON public.achievement_claim;
CREATE POLICY achievement_claim_read_own ON public.achievement_claim
    FOR SELECT TO authenticated USING (owner_id = auth.uid());

DROP POLICY IF EXISTS achievement_claim_insert_own ON public.achievement_claim;
CREATE POLICY achievement_claim_insert_own ON public.achievement_claim
    FOR INSERT TO authenticated WITH CHECK (owner_id = auth.uid());

DROP POLICY IF EXISTS achievement_claim_update_own ON public.achievement_claim;
CREATE POLICY achievement_claim_update_own ON public.achievement_claim
    FOR UPDATE TO authenticated
    USING (owner_id = auth.uid())
    WITH CHECK (owner_id = auth.uid());

-- ═══ 12. 验证 ═══
-- 部署完跑这段，28 行都应该是 true（增量脚本建的那 8 张表由各自脚本开 RLS）。
--
-- SELECT relname AS table_name, relrowsecurity AS rls_on
--   FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
--  WHERE n.nspname = 'public' AND c.relkind = 'r'
--  ORDER BY relname;
