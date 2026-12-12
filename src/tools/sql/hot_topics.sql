-- AI 搜索框的热搜轮播：统计近期已发布帖子里出现频次最高的话题。
-- 数据源就是 post.tags（发帖时只能选系统话题），所以这里出来的词一定能被 AI 检索到。
-- 后续要做「AI 汇总热帖生成话题」时，只要往 topic 表插 source='ai' 的行，发帖选上这些话题，
-- 这个函数不用改就能把它们带进热搜。
-- 与数据库里的实际定义保持一致，重复执行安全。单条执行。

CREATE OR REPLACE FUNCTION public.hot_topics(
    p_school_id bigint DEFAULT NULL,
    p_days      integer DEFAULT 30,
    p_limit     integer DEFAULT 8
)
RETURNS TABLE(name text, post_count bigint)
LANGUAGE sql
STABLE SECURITY DEFINER
SET search_path TO 'public'
AS $function$
    SELECT t.name, count(*)::bigint AS post_count
      FROM public.post p
      CROSS JOIN LATERAL unnest(p.tags) AS t(name)
     WHERE p.status = 'approved'
       AND (p_school_id IS NULL OR p.school_id = p_school_id)
       AND p.created_at >= now() - make_interval(days => GREATEST(1, COALESCE(p_days, 30)))
       AND btrim(t.name) <> ''
       AND NOT public.is_blocked(p.owner_id)
     GROUP BY t.name
     ORDER BY count(*) DESC, max(p.created_at) DESC, t.name
     LIMIT GREATEST(1, LEAST(20, COALESCE(p_limit, 8)))
$function$;

GRANT EXECUTE ON FUNCTION public.hot_topics(bigint, integer, integer) TO authenticated, anon;
