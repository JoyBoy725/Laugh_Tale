-- AI 检索：把建筑「详情」板块（开发者维护的知识库）纳入检索范围。
--
-- 改造前的问题（实测）：
--   1. 完全不查 building_detail_item / building_detail_group —— 问「饺子窗口有哪些饺子」
--      返回全空，而库里明明有饺子窗口 6 条菜品。
--   2. p_keyword 只能传一个词，中文没有空格，前端把整句当成一个词去 ILIKE → 必然匹配不到。
--      「校医院怎么挂号」拿去 ILIKE '%校医院怎么挂号%' 必然 0 行。
--
-- 改造后：
--   · p_keyword 接受空格分隔的多个 gram，每个 gram 各算一次命中，按命中数降序排序。
--     命中数相同时：详情优先于帖子（详情是官方维护信息），常见问题再优先。
--   · 新增 details 返回：条目名 / 简介 / 正文 / 属性表 / 所属分类名 / 分类说明 / 所在建筑名
--     全部参与匹配 —— 属性表里的「房间号 101」「办公时间」这类信息也能被搜到。
--
-- 为什么不用全文检索 / 向量：平台没有 embedding 端点，pg_trgm 也没装（只有 plpgsql + pg_cron）。
--   ILIKE + n-gram 命中计数是当前条件下的低成本方案，代价是数据量大了会慢
--   （现在 92 条目 + 17 帖子毫无压力；上到几万条要换方案）。
--
-- 幂等：CREATE OR REPLACE，签名不变（仍是 3 个参数），不影响现有调用方。
--   ⚠ 签名不能改 —— 加参数会让旧签名与新签名同名共存，RPC 报
--     `DATABASE_42725 function ... is not unique`。要改签名必须先 DROP FUNCTION 旧的。

CREATE OR REPLACE FUNCTION public.rag_lookup(
    p_school_id bigint,
    p_keyword text,
    p_limit integer DEFAULT 8
)
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
WITH kw AS (
    -- 空格分隔的 gram；空串 / NULL 过滤掉，最多取 8 个防止 SQL 变长
    SELECT DISTINCT lower(btrim(g)) AS gram
    FROM regexp_split_to_table(COALESCE(p_keyword, ''), '\s+') AS g
    WHERE btrim(g) <> ''
    LIMIT 8
),
-- ── 详情条目：开发者维护的官方信息 ──
detail_hits AS (
    SELECT
        i.id,
        i.name,
        i.summary,
        left(COALESCE(i.content, ''), 400) AS snippet,
        i.price,
        i.attrs,
        g.name AS group_name,
        g.kind AS group_kind,
        g.note AS group_note,
        b.id AS building_id,
        bv.name AS building_name,
        -- 命中几个 gram：每个 gram 在「条目名/简介/正文/属性/分类名/分类说明/建筑名」任一处出现就算一次
        (
            SELECT count(*) FROM kw
            WHERE i.name ILIKE '%' || kw.gram || '%'
               OR COALESCE(i.summary, '') ILIKE '%' || kw.gram || '%'
               OR COALESCE(i.content, '') ILIKE '%' || kw.gram || '%'
               OR i.attrs::text ILIKE '%' || kw.gram || '%'
               OR g.name ILIKE '%' || kw.gram || '%'
               OR COALESCE(g.note, '') ILIKE '%' || kw.gram || '%'
               OR bv.name ILIKE '%' || kw.gram || '%'
        ) AS hits
    FROM public.building_detail_item i
    JOIN public.building_detail_group g ON g.id = i.group_id
    JOIN public.building b ON b.id = i.building_id
    JOIN public.building_version bv ON bv.building_id = b.id AND bv.valid_to IS NULL
    WHERE b.status = 'active'
      AND b.merged_into IS NULL
      AND (p_school_id IS NULL OR b.school_id = p_school_id)
      AND EXISTS (SELECT 1 FROM kw)
),
-- ── 帖子：用户经验 ──
post_hits AS (
    SELECT
        p.id,
        p.title,
        p.section,
        p.building_id,
        p.building_name_snapshot,
        p.tags,
        left(p.content, 160) AS snippet,
        p.like_count,
        p.created_at,
        (
            SELECT count(*) FROM kw
            WHERE p.title ILIKE '%' || kw.gram || '%'
               OR p.content ILIKE '%' || kw.gram || '%'
               OR array_to_string(p.tags, ' ') ILIKE '%' || kw.gram || '%'
               OR COALESCE(p.building_name_snapshot, '') ILIKE '%' || kw.gram || '%'
        ) AS hits
    FROM public.post p
    WHERE p.status = 'approved'
      AND (p_school_id IS NULL OR p.school_id = p_school_id)
      AND EXISTS (SELECT 1 FROM kw)
),
-- ── 建筑：命中建筑名/简介（详情条目已经带建筑名，这里给「这栋楼本身」的引用）──
building_hits AS (
    SELECT
        b.id AS building_id,
        bv.name,
        bv.type_key,
        bv.sections,
        bv.description,
        (
            SELECT count(*) FROM kw
            WHERE bv.name ILIKE '%' || kw.gram || '%'
               OR COALESCE(bv.description, '') ILIKE '%' || kw.gram || '%'
        ) AS hits
    FROM public.building b
    JOIN public.building_version bv ON bv.building_id = b.id AND bv.valid_to IS NULL
    WHERE b.status = 'active'
      AND b.merged_into IS NULL
      AND (p_school_id IS NULL OR b.school_id = p_school_id)
      AND EXISTS (SELECT 1 FROM kw)
)
-- ⚠ LIMIT 必须写在子查询里再 jsonb_agg，不能反过来。
--   jsonb_agg 是聚合函数、不带 GROUP BY 时只产出一行 —— 把 LIMIT 放在 jsonb_agg 外面
--   是在「已经聚合成一行之后」再限行数，等于空转。实测 p_limit=2 和 6 都返回 45 条。
--   正确写法：先 (SELECT ... ORDER BY ... LIMIT n) 取出前 n 行，外层再 jsonb_agg 包起来。
SELECT jsonb_build_object(
    'details', COALESCE((
        SELECT jsonb_agg(row_to_json(t)) FROM (
            SELECT d.id, d.name, d.summary, d.snippet, d.price, d.attrs,
                   d.group_name, d.group_kind, d.group_note, d.building_id, d.building_name, d.hits
            FROM detail_hits d
            WHERE d.hits > 0
            ORDER BY d.hits DESC, (d.group_kind = 'faq') DESC, d.id
            LIMIT p_limit
        ) t
    ), '[]'::jsonb),
    'posts', COALESCE((
        SELECT jsonb_agg(row_to_json(t)) FROM (
            SELECT p.id, p.title, p.section, p.building_id, p.building_name_snapshot AS building_name,
                   p.tags, p.snippet, p.like_count, p.created_at, p.hits
            FROM post_hits p
            WHERE p.hits > 0
            ORDER BY p.hits DESC, p.like_count DESC, p.created_at DESC
            LIMIT p_limit
        ) t
    ), '[]'::jsonb),
    'buildings', COALESCE((
        SELECT jsonb_agg(row_to_json(t)) FROM (
            SELECT b.building_id, b.name, b.type_key, b.sections, b.description, b.hits
            FROM building_hits b
            WHERE b.hits > 0
            ORDER BY b.hits DESC, b.building_id
            LIMIT p_limit
        ) t
    ), '[]'::jsonb)
);
$function$;
