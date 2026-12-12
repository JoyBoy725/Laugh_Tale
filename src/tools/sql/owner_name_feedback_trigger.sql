-- 反馈写入归一化（补上昵称快照 + 级联早退）：
-- owner_name 一律由服务端按 owner_id 从个人资料解析；发布后只有级联同步能改。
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
