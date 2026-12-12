-- ════════════════════════════════════════════════════════════════════
-- 04_core_seed.sql —— 出厂数据 + 演示学校
--
-- ⚠ 放在 03 之后、全部增量脚本之前跑（文件名以 04 开头就是这个原因）：
--   seed_building_detail.sql 依赖这里建出来的楼，按文件名顺序它会先跑，
--   那时楼还不存在，会报外键错误。
--
-- 【为什么需要这个文件】
--   核心表（school / building / building_version / building_type_config /
--   achievement_def / app_config）原先是在云服务控制台手工建的，
--   仓库里只有增量脚本 —— 照着 README 跑完，地图是空的、建筑类型下拉框是空的、
--   成就页是空的、运行时配置全是默认值。
--   本文件把这些「出厂数据」补齐。
--
-- 【⚠️ 全部是演示数据，不是真实校园】
--   校名是「示例大学 / 示例理工大学」，坐标是任意选的示例点，
--   建筑轮廓是围绕中心点展开的演示矩形 —— **不对应任何真实学校的真实建筑**。
--   换成自己的学校：改下面的 v_s1_* / v_s2_* 坐标和校名即可，
--   建筑布局（3×3 网格）是写死的示例，真实轮廓在「建筑管理」页逐栋录入。
--
-- 【执行顺序】00 → 01 → 02 → 03 → **本文件** → 其余增量脚本 → seed_*.sql
--   依赖：building / building_version / building_type_config / achievement_def /
--        app_config 表已存在（00 建的）。
--
-- 【不灌会怎样】建筑类型下拉框是空的、成就页是空的、cfg_bool() 全部兜底 false
--   （「必须认证才能发帖」之类的开关读不到）、地图上没有学校和楼。
--
-- 【幂等】学校已存在就整段跳过，不会插出重复数据。
--   建筑类型 / 成就 / 配置用 ON CONFLICT DO NOTHING，重跑安全。
--   seed_second_school.sql 灌学校 2 的楼时发现已有 3 栋会自动跳过，不会重复。
-- ════════════════════════════════════════════════════════════════════

DO $do$
DECLARE
    -- 示例坐标（GCJ-02，微信 map 组件用的坐标系）。换学校改这里。
    v_s1_lat double precision := 31.283;
    v_s1_lng double precision := 121.501;
    v_s2_lat double precision := 31.236;
    v_s2_lng double precision := 121.480;

    -- 3×3 网格的格距与单栋楼尺寸（示例布局，写死）
    v_dlng   double precision := 0.00126;   -- 东西格距
    v_dlat   double precision := 0.00108;   -- 南北格距
    v_hw     double precision := 0.00021;   -- 楼半宽（经度方向）
    v_hh     double precision := 0.00022;   -- 楼半高（纬度方向）

    v_school_id bigint;
    v_bid       bigint;
    v_lat       double precision;
    v_lng       double precision;
    v_exists    integer;
BEGIN
    -- ═══ 1. 建筑类型（10 类）═══
    --    前端「建筑类型」下拉框和默认板块都读这张表，空表会导致建楼时无类型可选。
    INSERT INTO public.building_type_config (type_key, type_name, default_sections, sort_order)
    VALUES
        ('canteen',   '食堂',       ARRAY['food', 'life'],         1),
        ('shop',      '商铺',       ARRAY['food', 'life'],         2),
        ('lab',       '实验仪器楼', ARRAY['study', 'admin'],       3),
        ('classroom', '教学楼',     ARRAY['study', 'life'],        4),
        ('library',   '图书馆',     ARRAY['study', 'life'],        5),
        ('admin',     '行政楼',     ARRAY['admin', 'life'],        6),
        ('dorm',      '宿舍',       ARRAY['life'],                 7),
        ('sports',    '体育场馆',   ARRAY['life'],                 8),
        ('clinic',    '校医院',     ARRAY['life', 'admin'],        9),
        ('other',     '其他',       ARRAY['life'],                10)
    ON CONFLICT (type_key) DO NOTHING;

    -- ═══ 2. 运行时配置（3 项）═══
    --    cfg_bool() 读不到 key 时兜底 false，所以这几项必须显式灌。
    INSERT INTO public.app_config (key, value, description)
    VALUES
        ('ai_review_enabled',        'true', '审查员批量审核时是否调用 AI'),
        ('bounty_hot_slots',         '7',    '赏金热榜轮播位数量'),
        ('require_certified_to_post', 'false', '仅通过校园邮箱认证的用户可发帖（demo 阶段关闭）')
    ON CONFLICT (key) DO NOTHING;

    -- ═══ 3. 成就定义（8 个）═══
    --    加新成就只需插记录，不用改代码（metric 对应 my_achievements() 里的 CASE）。
    --    reward_amount 是红包奖励的预留字段 —— 涉及交易，demo 阶段不发放。
    INSERT INTO public.achievement_def
        (code, name, description, metric, threshold, badge_text, reward_type, reward_amount, reward_note, sort_order)
    VALUES
        ('first_post',    '初次发声',   '第 1 篇帖子通过审核',      'approved_post_count',  1,  '新芽',   'badge', NULL,  NULL, 1),
        ('post_10',       '经验分享者', '累计 10 篇帖子通过审核',   'approved_post_count', 10,  '常驻',   'badge', NULL,  NULL, 2),
        ('post_50',       '校园活地图', '累计 50 篇帖子通过审核',   'approved_post_count', 50,  '活地图', 'badge', NULL,  NULL, 3),
        ('first_bounty',  '悬赏发起人', '发布第 1 个赏金任务',      'bounty_published',     1,  '悬赏',   'badge', NULL,  NULL, 4),
        ('bounty_done_1', '靠谱接单',   '完成第 1 个赏金任务',      'bounty_done',          1,  '靠谱',   'badge', NULL,  NULL, 5),
        ('bounty_done_5', '校园帮手',   '累计完成 5 个赏金任务',    'bounty_done',          5,  '帮手',   'badge', 5.00,
                                                                                             '红包奖励预留字段，demo 阶段不发放', 6),
        ('comment_10',    '热心评论',   '累计发表 10 条评论',       'comment_count',       10,  '热心',   'badge', NULL,  NULL, 7),
        ('follower_10',   '小有名气',   '获得 10 位用户关注',       'follower_count',      10,  '人气',   'badge', NULL,  NULL, 8)
    ON CONFLICT (code) DO NOTHING;

    -- ═══ 4. 学校与建筑 ═══
    SELECT count(*) INTO v_exists FROM public.school;
    IF v_exists > 0 THEN
        RAISE NOTICE '已有 % 所学校，跳过学校与建筑的演示数据', v_exists;
        RETURN;
    END IF;

    -- ─── 学校 1：示例大学（8 栋楼，3×3 网格占 8 格）───
    INSERT INTO public.school (name, short_name, city, center_lat, center_lng, default_scale, sort_order)
    VALUES ('示例大学（演示数据）', '示例大学', '示例城市', v_s1_lat, v_s1_lng, 17, 1)
    RETURNING id INTO v_school_id;

    -- 逐栋插入。顺序即 building.id 顺序（B01→B08），seed_building_detail.sql
    -- 按 code 查楼，不依赖具体 id。
    FOR i IN 1..8 LOOP
        -- 网格坐标：i=1 中间，2 右中，3 左中，4 中上，5 中下，6 右下，7 左上，8 右上
        v_lng := v_s1_lng + CASE i WHEN 2 THEN v_dlng WHEN 3 THEN -v_dlng
                                   WHEN 6 THEN v_dlng WHEN 7 THEN -v_dlng
                                   WHEN 8 THEN v_dlng ELSE 0 END;
        v_lat := v_s1_lat + CASE i WHEN 4 THEN v_dlat  WHEN 5 THEN -v_dlat
                                   WHEN 6 THEN -v_dlat WHEN 7 THEN v_dlat
                                   WHEN 8 THEN v_dlat ELSE 0 END;

        INSERT INTO public.building (school_id, code, status)
        VALUES (v_school_id, 'B0' || i, 'active')
        RETURNING id INTO v_bid;

        INSERT INTO public.building_version
            (building_id, name, type_key, sections, description, outline, center_lat, center_lng)
        VALUES (
            v_bid,
            (ARRAY['第一食堂', '图书馆', '实验仪器楼', '行政楼',
                   '学生公寓', '体育馆', '校医院', '师生服务中心'])[i],
            (ARRAY['canteen', 'library', 'lab', 'admin',
                   'dorm', 'sports', 'clinic', 'admin'])[i],
            (ARRAY[ARRAY['food','life'], ARRAY['study','life'], ARRAY['study','admin'],
                   ARRAY['admin','life'], ARRAY['life'], ARRAY['life'],
                   ARRAY['life','admin'], ARRAY['admin','life']])[i],
            (ARRAY['一楼大众餐厅，二楼特色窗口，三楼教工餐厅',
                   '自习座位、研讨间预约、借阅与文献传递',
                   '大型仪器共享平台，含学院行政办公室与课题组实验室',
                   '教务、研究生院、财务处、党委盖章',
                   '宿管、快递点、洗衣机房',
                   '羽毛球、篮球、游泳馆预约',
                   '门诊、报销、体检与疫苗接种',
                   '身份证办理、材料自助打印、盖章与资质证明申领'])[i],
            jsonb_build_array(
                jsonb_build_array(v_lng - v_hw, v_lat - v_hh),
                jsonb_build_array(v_lng + v_hw, v_lat - v_hh),
                jsonb_build_array(v_lng + v_hw, v_lat + v_hh),
                jsonb_build_array(v_lng - v_hw, v_lat + v_hh)
            ),
            v_lat, v_lng
        );
    END LOOP;

    -- ─── 学校 2：示例理工大学（3 栋楼，一行排开）───
    INSERT INTO public.school (name, short_name, city, center_lat, center_lng, default_scale, sort_order)
    VALUES ('示例理工大学（演示数据）', '示例理工大学', '示例城市', v_s2_lat, v_s2_lng, 17, 2)
    RETURNING id INTO v_school_id;

    FOR i IN 1..3 LOOP
        v_lng := v_s2_lng + CASE i WHEN 2 THEN 0.00065 WHEN 3 THEN -0.00065 ELSE 0 END;

        INSERT INTO public.building (school_id, code, status)
        VALUES (v_school_id, 'T0' || i, 'active')
        RETURNING id INTO v_bid;

        INSERT INTO public.building_version
            (building_id, name, type_key, sections, description, outline, center_lat, center_lng)
        VALUES (
            v_bid,
            (ARRAY['工科实验楼', '理工图书馆', '第三食堂'])[i],
            (ARRAY['lab', 'library', 'canteen'])[i],
            ARRAY[]::text[],   -- 留空：演示「未配置板块」的样子
            (ARRAY['机械、电子与自动化实验室',
                   '四层，自习座位充足',
                   '清真窗口与夜宵档'])[i],
            jsonb_build_array(
                jsonb_build_array(v_lng - 0.00021, v_s2_lat - 0.00018),
                jsonb_build_array(v_lng + 0.00021, v_s2_lat - 0.00018),
                jsonb_build_array(v_lng + 0.00021, v_s2_lat + 0.00018),
                jsonb_build_array(v_lng - 0.00021, v_s2_lat + 0.00018)
            ),
            v_s2_lat, v_lng
        );
    END LOOP;

    RAISE NOTICE '演示数据灌入完成：2 所学校、11 栋建筑、10 类建筑类型、8 个成就、3 项配置';
END
$do$;


-- ════════════════════════════════════════════════════════════════════
-- 验证
-- ════════════════════════════════════════════════════════════════════
-- SELECT count(*) FROM public.school;                -- 2
-- SELECT count(*) FROM public.building;              -- 11
-- SELECT count(*) FROM public.building_type_config;  -- 10
-- SELECT count(*) FROM public.achievement_def;       -- 8
-- SELECT count(*) FROM public.app_config;            -- 3
-- SELECT count(*) FROM public.topic;                 -- 39（由 topic_seed.sql 灌）
