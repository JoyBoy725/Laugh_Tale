-- 敏感词维护页用到的三个函数（仅开发者）。
-- 表结构与匹配逻辑见 sensitive_word.sql；这里只管「维护」动作。
--
-- 词表 RLS 只给开发者读写，但增删改仍走 SECURITY DEFINER 函数，
-- 这样客户端不必直接持有表级写权限，误操作也只落在函数允许的范围内。

-- 1) 加词。同一个词已存在时改成新档位（表上有 lower(word) 唯一索引）。
CREATE OR REPLACE FUNCTION public.sensitive_word_add(p_word text, p_level text DEFAULT 'flag')
RETURNS sensitive_word
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
    v_word text;
    v_row public.sensitive_word;
BEGIN
    IF NOT public.is_developer() THEN
        RAISE EXCEPTION '仅开发者可维护敏感词';
    END IF;
    v_word := btrim(COALESCE(p_word, ''));
    IF v_word = '' THEN
        RAISE EXCEPTION '敏感词不能为空';
    END IF;
    IF char_length(v_word) > 30 THEN
        RAISE EXCEPTION '敏感词不能超过 30 个字';
    END IF;
    -- 词里不能带空白：匹配前会先压掉空白，带空白的词永远命中不了
    IF v_word ~ '\s' THEN
        RAISE EXCEPTION '敏感词不能包含空格或换行';
    END IF;
    IF COALESCE(p_level, 'flag') NOT IN ('block', 'flag') THEN
        RAISE EXCEPTION '无效的拦截档位';
    END IF;

    INSERT INTO public.sensitive_word (word, level) VALUES (v_word, COALESCE(p_level, 'flag'))
    ON CONFLICT (lower(word)) DO UPDATE SET level = EXCLUDED.level
    RETURNING * INTO v_row;

    RETURN v_row;
END
$function$;

GRANT EXECUTE ON FUNCTION public.sensitive_word_add(text, text) TO authenticated;

-- 2) 切换档位：block（直接拒发）⇄ flag（放行待抽检）
CREATE OR REPLACE FUNCTION public.sensitive_word_set_level(p_id bigint, p_level text)
RETURNS sensitive_word
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
    v_row public.sensitive_word;
BEGIN
    IF NOT public.is_developer() THEN
        RAISE EXCEPTION '仅开发者可维护敏感词';
    END IF;
    IF p_level NOT IN ('block', 'flag') THEN
        RAISE EXCEPTION '无效的拦截档位';
    END IF;

    UPDATE public.sensitive_word SET level = p_level WHERE id = p_id RETURNING * INTO v_row;
    IF v_row.id IS NULL THEN
        RAISE EXCEPTION '敏感词不存在';
    END IF;
    RETURN v_row;
END
$function$;

GRANT EXECUTE ON FUNCTION public.sensitive_word_set_level(bigint, text) TO authenticated;

-- 3) 删词。
CREATE OR REPLACE FUNCTION public.sensitive_word_remove(p_id bigint)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
    v_exists boolean;
BEGIN
    IF NOT public.is_developer() THEN
        RAISE EXCEPTION '仅开发者可维护敏感词';
    END IF;
    SELECT EXISTS (SELECT 1 FROM public.sensitive_word WHERE id = p_id) INTO v_exists;
    IF NOT v_exists THEN
        RAISE EXCEPTION '敏感词不存在';
    END IF;
    DELETE FROM public.sensitive_word WHERE id = p_id;
END
$function$;

GRANT EXECUTE ON FUNCTION public.sensitive_word_remove(bigint) TO authenticated;
