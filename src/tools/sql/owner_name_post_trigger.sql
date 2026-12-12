-- 帖子写入归一化（补上昵称快照 + 级联早退）：
-- 1) INSERT 时 owner_name 一律由服务端按 owner_id 从个人资料解析，忽略客户端传值；
-- 2) UPDATE 时除级联同步（app.cascade = 'on'）外不允许改 owner_name；
-- 3) 级联同步只改 owner_name，直接早退，避免触发赏金状态重算和 updated_at 刷新。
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
