-- ════════════════════════════════════════════════════════════════════
-- 03_core_triggers.sql —— 触发器与触发器函数
--
-- ⚠ 必须在 00 / 01 / 02 之后执行（触发器函数引用表和 resolve_owner_name）。
--
-- ════════════════════════════════════════════════════════════════════
-- 【为什么这个文件要「自包含」】
--   CREATE TRIGGER 绑定的函数必须已存在。而这 10 个触发器依赖的函数
--   （touch_updated_at / post_before_write / feedback_before_write /
--   comment_before_write）原本分散在增量脚本里，那些脚本文件名以
--   c / o / t 开头，字典序都排在 03 **之后** ——
--   如果这里只写 CREATE TRIGGER，跑 03 会直接报「函数不存在」。
--
--   所以本文件把「触发器 + 它依赖的触发器函数」放在一起，自己就能跑通。
--   后面再跑增量脚本时，函数是 CREATE OR REPLACE 重复定义（内容相同，
--   或更新版本），不会报错；触发器都带 DROP TRIGGER IF EXISTS。
--
--   唯一例外：comment_before_write() 只在本文件定义一份（见下方说明）。
-- ════════════════════════════════════════════════════════════════════
--
-- 【本文件建 10 个触发器】另外 9 个由增量脚本建，不要在这里重复：
--     building_detail.sql       trg_building_detail_suggestion_before_write
--     comment_like.sql          trg_comment_like_count
--     notification.sql          trg_notify_post_like / trg_notify_comment_like / trg_notify_comment
--     owner_name_cascade.sql    profile_cascade_owner_name
--     profile_before_write.sql  profile_before_write
--     report.sql                trg_report_before_write
--     topic_post_trigger.sql    post_check_topics
--
-- ════════════════════════════════════════════════════════════════════
-- 【重要】comment_before_write 曾在 4 个脚本里重复定义，版本会互相覆盖：
--     owner_name_comment_trigger.sql  最老版（无 reply_to / 无敏感词 / 无抽检）
--     comment_reply_to.sql            加了 reply_to
--     sensitive_word.sql              加了敏感词
--     comment_spot_check.sql          ★ 最终版（敏感词 + reply_to + 抽检通道）
--   陷阱：字典序上 sensitive_word.sql（s）和 owner_name_comment_trigger.sql（o）
--   都排在 comment_spot_check.sql（c）**之后**，按文件名顺序执行会把最终版
--   覆盖掉 —— 抽检通道（app.spot_check）静默失效，审查员保存抽检结果时报
--   「审核标记不能修改」，且没有任何提示。
--
--   已修：那两个脚本里的重复定义已删除，只留本文件一份（= 线上最终版）。
--   comment_spot_check.sql 里那份也已删除，统一以本文件为准。
--   如果你要手工执行增量脚本，**不要**再从别处恢复这个函数的旧版本。
-- ════════════════════════════════════════════════════════════════════


-- ════════════════════════════════════════════════════════════════════
-- 第一部分：触发器函数
-- ════════════════════════════════════════════════════════════════════

-- ─── 1. 计数同步（3 个，增量脚本里没有） ───
-- SECURITY DEFINER：post 表的 UPDATE 策略只放行「自己的待审帖」，
-- 普通用户没有改别人帖子计数的权限，所以计数必须由函数绕过 RLS 来改。

CREATE OR REPLACE FUNCTION public.sync_post_like_count()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
BEGIN
    IF TG_OP = 'INSERT' THEN
        UPDATE public.post SET like_count = like_count + 1 WHERE id = NEW.post_id;
    ELSIF TG_OP = 'DELETE' THEN
        UPDATE public.post SET like_count = GREATEST(0, like_count - 1) WHERE id = OLD.post_id;
    END IF;
    RETURN NULL;
END
$function$;

CREATE OR REPLACE FUNCTION public.sync_post_comment_count()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
BEGIN
    IF TG_OP = 'INSERT' THEN
        UPDATE public.post SET comment_count = comment_count + 1 WHERE id = NEW.post_id;
    ELSIF TG_OP = 'DELETE' THEN
        UPDATE public.post SET comment_count = GREATEST(0, comment_count - 1) WHERE id = OLD.post_id;
    END IF;
    RETURN NULL;
END
$function$;

CREATE OR REPLACE FUNCTION public.sync_post_collect_count()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
BEGIN
    IF TG_OP = 'INSERT' THEN
        UPDATE public.post SET collect_count = collect_count + 1 WHERE id = NEW.post_id;
    ELSIF TG_OP = 'DELETE' THEN
        UPDATE public.post SET collect_count = GREATEST(0, collect_count - 1) WHERE id = OLD.post_id;
    END IF;
    RETURN NULL;
END
$function$;

-- ─── 2. updated_at 刷新 ───
-- 昵称级联同步（app.cascade = 'on'）时保持原值，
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

-- ─── 3. post 写入归一化 ───
-- INSERT：强制 status='pending'（先审后发）、计数清零、昵称由服务端解析。
-- UPDATE：禁止改归属 / 改学校 / 改发布时间 / 单独改昵称；
--         还在待审的帖子改内容时，审核字段和计数一律保持原值。
-- 末尾校验赏金金额范围、关联建筑是否存在且属于本校。
CREATE OR REPLACE FUNCTION public.post_before_write()
RETURNS trigger
LANGUAGE plpgsql
AS $function$
DECLARE
    v_school BIGINT;
BEGIN
    IF current_setting('app.seed', true) = 'on' THEN
        RETURN NEW;
    END IF;

    IF TG_OP = 'INSERT' THEN
        NEW.status := 'pending';
        NEW.like_count := 0;
        NEW.comment_count := 0;
        NEW.collect_count := 0;
        NEW.view_count := 0;
        NEW.hot_paid := false;
        NEW.hot_rank := NULL;
        NEW.ai_verdict := NULL;
        NEW.ai_suggest_building_id := NULL;
        NEW.ai_confidence := NULL;
        NEW.needs_manual := false;
        NEW.reviewed_by := NULL;
        NEW.reviewed_at := NULL;
        NEW.reject_reason := NULL;
        NEW.bounty_acceptor_id := NULL;
        NEW.bounty_status := CASE WHEN NEW.bounty_type = 'none' THEN 'none' ELSE 'open' END;
        NEW.created_at := now();
        NEW.updated_at := now();
        IF NEW.owner_id IS NULL AND auth.uid() IS NOT NULL THEN
            NEW.owner_id := auth.uid();
        END IF;
        NEW.owner_name := public.resolve_owner_name(NEW.owner_id);
    ELSE
        -- 昵称级联同步：只改 owner_name，其余列保持原值，不刷新 updated_at
        IF COALESCE(current_setting('app.cascade', true), '') = 'on' THEN
            NEW.owner_name := public.resolve_owner_name(NEW.owner_id);
            RETURN NEW;
        END IF;
        IF NEW.owner_id IS DISTINCT FROM OLD.owner_id THEN
            RAISE EXCEPTION '不能转移帖子的归属';
        END IF;
        IF NEW.school_id IS DISTINCT FROM OLD.school_id THEN
            RAISE EXCEPTION '不能把帖子移动到其他学校';
        END IF;
        IF NEW.created_at IS DISTINCT FROM OLD.created_at THEN
            RAISE EXCEPTION '发布时间不能修改';
        END IF;
        IF NEW.owner_name IS DISTINCT FROM OLD.owner_name THEN
            RAISE EXCEPTION '昵称由个人资料自动同步，不能单独修改';
        END IF;
        IF OLD.status = 'pending' AND NEW.status = 'pending' THEN
            NEW.like_count := OLD.like_count;
            NEW.comment_count := OLD.comment_count;
            NEW.collect_count := OLD.collect_count;
            NEW.view_count := OLD.view_count;
            NEW.hot_paid := OLD.hot_paid;
            NEW.hot_rank := OLD.hot_rank;
            NEW.needs_manual := OLD.needs_manual;
            NEW.ai_verdict := OLD.ai_verdict;
            NEW.ai_suggest_building_id := OLD.ai_suggest_building_id;
            NEW.ai_confidence := OLD.ai_confidence;
            NEW.reviewed_by := OLD.reviewed_by;
            NEW.reviewed_at := OLD.reviewed_at;
            NEW.reject_reason := OLD.reject_reason;
            NEW.bounty_status := CASE WHEN NEW.bounty_type = 'none' THEN 'none' ELSE 'open' END;
        END IF;
        NEW.updated_at := now();
    END IF;

    IF NEW.building_id IS NOT NULL THEN
        v_school := (SELECT b.school_id FROM public.building b WHERE b.id = NEW.building_id AND b.status = 'active');
        IF v_school IS NULL THEN
            RAISE EXCEPTION '关联的建筑不存在或已停用';
        END IF;
        IF v_school <> NEW.school_id THEN
            RAISE EXCEPTION '关联的建筑不属于当前学校';
        END IF;
        NEW.building_name_snapshot := (SELECT v.name FROM public.building b JOIN public.building_version v ON v.building_id = b.id AND v.valid_to IS NULL WHERE b.id = NEW.building_id);
    END IF;

    IF NEW.bounty_amount < 0 OR NEW.bounty_amount > 99999 THEN
        RAISE EXCEPTION '赏金金额超出范围';
    END IF;
    IF NEW.bounty_type = 'none' AND NEW.bounty_amount <> 0 THEN
        RAISE EXCEPTION '非赏金帖子不能填写金额';
    END IF;

    RETURN NEW;
END
$function$;

-- ─── 4. comment 写入归一化（★ 最终版，唯一一份） ───
-- INSERT：昵称由服务端解析；敏感词 block 拒发 / flag 进抽检队列；
--         reply_to_name 由服务端解析（客户端不能伪造 @ 对象）。
-- UPDATE：禁止改归属 / 改回复对象 / 改审核标记；
--         只有 app.spot_check='on'（抽检函数内部通道）能改 ai_checked_at。
CREATE OR REPLACE FUNCTION public.comment_before_write()
RETURNS trigger
LANGUAGE plpgsql
AS $function$
DECLARE
    v_parent_post BIGINT;
    v_reply_owner TEXT;
    v_hit TEXT;
BEGIN
    IF current_setting('app.seed', true) = 'on' THEN
        RETURN NEW;
    END IF;

    IF TG_OP = 'INSERT' THEN
        IF auth.uid() IS NOT NULL THEN
            NEW.owner_id := auth.uid();
        END IF;
        NEW.status := 'approved';
        NEW.created_at := now();
        NEW.owner_name := public.resolve_owner_name(NEW.owner_id);

        -- 敏感词：block 直接拒发，flag 放行但进待抽检队列。
        -- 拦截时不告诉用户命中了哪个词，否则等于给了绕过指南。
        -- app.sensitive_check = 'off' 可以临时整体关掉（词表出问题时用）。
        --
        -- ⚠ NULL 陷阱：check_sensitive_words() 没命中时返回 NULL，而 SQL 里
        --   NULL = 'flag' 的结果是 NULL 不是 false，直接赋给 NOT NULL 列
        --   会让**所有正常评论**插入失败。必须 COALESCE(…, '') 兜住。
        IF current_setting('app.sensitive_check', true) IS DISTINCT FROM 'off' THEN
            v_hit := COALESCE(public.check_sensitive_words(NEW.content), '');
            IF v_hit = 'block' THEN
                RAISE EXCEPTION '评论包含不允许的内容';
            END IF;
            NEW.needs_review := (v_hit = 'flag');
        ELSE
            NEW.needs_review := false;
        END IF;
        NEW.ai_checked_at := NULL;

        IF NEW.parent_id IS NOT NULL THEN
            SELECT post_id, owner_id INTO v_parent_post, v_reply_owner
              FROM public.comment WHERE id = NEW.parent_id;
            IF v_parent_post IS NULL OR v_parent_post <> NEW.post_id THEN
                RAISE EXCEPTION '回复的评论不存在或不属于该帖子';
            END IF;

            IF NEW.reply_to_id IS NULL THEN
                NEW.reply_to_id := NEW.parent_id;
            ELSIF NEW.reply_to_id <> NEW.parent_id THEN
                SELECT owner_id INTO v_reply_owner
                  FROM public.comment
                 WHERE id = NEW.reply_to_id AND post_id = NEW.post_id;
                IF v_reply_owner IS NULL THEN
                    RAISE EXCEPTION '回复的评论不存在或不属于该帖子';
                END IF;
            END IF;
            NEW.reply_to_name := public.resolve_owner_name(v_reply_owner);
        ELSE
            NEW.reply_to_id := NULL;
            NEW.reply_to_name := NULL;
        END IF;
    ELSE
        -- 抽检专用通道：只放行 ai_checked_at，其余列强制还原
        IF current_setting('app.spot_check', true) = 'on' THEN
            NEW.post_id := OLD.post_id;
            NEW.parent_id := OLD.parent_id;
            NEW.reply_to_id := OLD.reply_to_id;
            NEW.reply_to_name := OLD.reply_to_name;
            NEW.owner_id := OLD.owner_id;
            NEW.owner_name := OLD.owner_name;
            NEW.content := OLD.content;
            NEW.status := OLD.status;
            NEW.like_count := OLD.like_count;
            NEW.created_at := OLD.created_at;
            NEW.needs_review := OLD.needs_review;
            RETURN NEW;
        END IF;

        IF COALESCE(current_setting('app.cascade', true), '') = 'on' THEN
            NEW.owner_name := public.resolve_owner_name(NEW.owner_id);
            RETURN NEW;
        END IF;
        IF NEW.post_id IS DISTINCT FROM OLD.post_id
           OR NEW.parent_id IS DISTINCT FROM OLD.parent_id
           OR NEW.owner_id IS DISTINCT FROM OLD.owner_id
           OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
            RAISE EXCEPTION '评论发布后不能修改归属';
        END IF;
        IF NEW.owner_name IS DISTINCT FROM OLD.owner_name THEN
            RAISE EXCEPTION '昵称由个人资料自动同步，不能单独修改';
        END IF;
        IF NEW.reply_to_id IS DISTINCT FROM OLD.reply_to_id
           OR NEW.reply_to_name IS DISTINCT FROM OLD.reply_to_name THEN
            RAISE EXCEPTION '回复对象发布后不能修改';
        END IF;
        -- 审核标记只能由抽检流程改，客户端不能自己清掉
        IF NEW.needs_review IS DISTINCT FROM OLD.needs_review
           OR NEW.ai_checked_at IS DISTINCT FROM OLD.ai_checked_at THEN
            RAISE EXCEPTION '审核标记不能修改';
        END IF;
    END IF;

    RETURN NEW;
END
$function$;

-- ─── 5. feedback 写入归一化 ───
-- INSERT：强制 status='received'、清空开发者回复字段。
-- UPDATE：禁止转移归属 / 改提交时间 / 单独改昵称。
CREATE OR REPLACE FUNCTION public.feedback_before_write()
RETURNS trigger
LANGUAGE plpgsql
AS $function$
BEGIN
    IF current_setting('app.seed', true) = 'on' THEN
        RETURN NEW;
    END IF;

    IF TG_OP = 'INSERT' THEN
        NEW.status := 'received';
        NEW.developer_reply := NULL;
        NEW.replied_at := NULL;
        NEW.created_at := now();
        NEW.updated_at := now();
        IF NEW.owner_id IS NULL AND auth.uid() IS NOT NULL THEN
            NEW.owner_id := auth.uid();
        END IF;
        NEW.owner_name := public.resolve_owner_name(NEW.owner_id);
    ELSE
        IF COALESCE(current_setting('app.cascade', true), '') = 'on' THEN
            NEW.owner_name := public.resolve_owner_name(NEW.owner_id);
            RETURN NEW;
        END IF;
        IF NEW.owner_id IS DISTINCT FROM OLD.owner_id THEN
            RAISE EXCEPTION '不能转移反馈的归属';
        END IF;
        IF NEW.created_at IS DISTINCT FROM OLD.created_at THEN
            RAISE EXCEPTION '提交时间不能修改';
        END IF;
        IF NEW.owner_name IS DISTINCT FROM OLD.owner_name THEN
            RAISE EXCEPTION '昵称由个人资料自动同步，不能单独修改';
        END IF;
        NEW.updated_at := now();
    END IF;

    RETURN NEW;
END
$function$;


-- ════════════════════════════════════════════════════════════════════
-- 第二部分：触发器（10 个）
-- ════════════════════════════════════════════════════════════════════

-- ─── post ───

DROP TRIGGER IF EXISTS post_before_write ON public.post;
CREATE TRIGGER post_before_write
BEFORE INSERT OR UPDATE ON public.post
FOR EACH ROW
EXECUTE FUNCTION public.post_before_write();

DROP TRIGGER IF EXISTS post_touch_updated_at ON public.post;
CREATE TRIGGER post_touch_updated_at
BEFORE UPDATE ON public.post
FOR EACH ROW
EXECUTE FUNCTION public.touch_updated_at();

-- ─── comment ───

DROP TRIGGER IF EXISTS comment_before_write ON public.comment;
CREATE TRIGGER comment_before_write
BEFORE INSERT OR UPDATE ON public.comment
FOR EACH ROW
EXECUTE FUNCTION public.comment_before_write();

DROP TRIGGER IF EXISTS trg_post_comment_count ON public.comment;
CREATE TRIGGER trg_post_comment_count
AFTER INSERT OR DELETE ON public.comment
FOR EACH ROW
EXECUTE FUNCTION public.sync_post_comment_count();

-- ─── post_like / post_collect ───

DROP TRIGGER IF EXISTS trg_post_like_count ON public.post_like;
CREATE TRIGGER trg_post_like_count
AFTER INSERT OR DELETE ON public.post_like
FOR EACH ROW
EXECUTE FUNCTION public.sync_post_like_count();

DROP TRIGGER IF EXISTS trg_post_collect_count ON public.post_collect;
CREATE TRIGGER trg_post_collect_count
AFTER INSERT OR DELETE ON public.post_collect
FOR EACH ROW
EXECUTE FUNCTION public.sync_post_collect_count();

-- ─── profile ───

DROP TRIGGER IF EXISTS profile_touch_updated_at ON public.profile;
CREATE TRIGGER profile_touch_updated_at
BEFORE UPDATE ON public.profile
FOR EACH ROW
EXECUTE FUNCTION public.touch_updated_at();

-- ─── feedback ───

DROP TRIGGER IF EXISTS feedback_before_write ON public.feedback;
CREATE TRIGGER feedback_before_write
BEFORE INSERT OR UPDATE ON public.feedback
FOR EACH ROW
EXECUTE FUNCTION public.feedback_before_write();

DROP TRIGGER IF EXISTS feedback_touch_updated_at ON public.feedback;
CREATE TRIGGER feedback_touch_updated_at
BEFORE UPDATE ON public.feedback
FOR EACH ROW
EXECUTE FUNCTION public.touch_updated_at();

-- ─── bounty_order ───

DROP TRIGGER IF EXISTS bounty_order_touch_updated_at ON public.bounty_order;
CREATE TRIGGER bounty_order_touch_updated_at
BEFORE UPDATE ON public.bounty_order
FOR EACH ROW
EXECUTE FUNCTION public.touch_updated_at();


-- ════════════════════════════════════════════════════════════════════
-- 第三部分：验证
-- ════════════════════════════════════════════════════════════════════
-- 跑完整套脚本后应该有 19 个触发器（本文件 10 个 + 增量脚本 9 个）：
--
-- SELECT c.relname AS table_name, t.tgname AS trigger_name
--   FROM pg_trigger t
--   JOIN pg_class c ON c.oid = t.tgrelid
--   JOIN pg_namespace n ON n.oid = c.relnamespace
--  WHERE n.nspname = 'public' AND NOT t.tgisinternal
--  ORDER BY c.relname, t.tgname;
--
-- 期望清单（19 个）：
--   bounty_order                bounty_order_touch_updated_at
--   building_detail_suggestion  trg_building_detail_suggestion_before_write
--   comment                     comment_before_write
--   comment                     trg_notify_comment
--   comment                     trg_post_comment_count
--   comment_like                trg_comment_like_count
--   comment_like                trg_notify_comment_like
--   feedback                    feedback_before_write
--   feedback                    feedback_touch_updated_at
--   post                        post_before_write
--   post                        post_check_topics
--   post                        post_touch_updated_at
--   post_collect                trg_post_collect_count
--   post_like                   trg_notify_post_like
--   post_like                   trg_post_like_count
--   profile                     profile_before_write
--   profile                     profile_cascade_owner_name
--   profile                     profile_touch_updated_at
--   report                      trg_report_before_write
--
-- ⚠ 顺序提醒：post_check_topics 触发器由 topic_post_trigger.sql 建，
--   它引用的 check_post_topics() 在 topic_check.sql。两者都在 03 之后，
--   但那个触发器自建自己的函数，所以不影响本文件执行。
