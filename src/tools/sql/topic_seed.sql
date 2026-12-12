-- 系统话题种子：全站通用（school_id 为 NULL）。
-- 覆盖现有帖子用过的全部标签，保证历史帖子仍能通过话题校验。
-- 后续 AI 汇总热帖生成话题时，插入 source='ai' 的行即可。

INSERT INTO public.topic (school_id, name, source, sort_order)
VALUES
    -- 美食
    (NULL, '食堂', 'system', 10),
    (NULL, '麻辣烫', 'system', 11),
    (NULL, '排队', 'system', 12),
    (NULL, '套餐', 'system', 13),
    (NULL, '省钱', 'system', 14),
    (NULL, '教工餐厅', 'system', 15),
    (NULL, '早餐', 'system', 16),
    (NULL, '夜宵', 'system', 17),
    (NULL, '美食', 'system', 18),
    (NULL, '带饭', 'system', 19),
    -- 学习
    (NULL, '自习', 'system', 30),
    (NULL, '图书馆', 'system', 31),
    (NULL, '期末', 'system', 32),
    (NULL, '研讨间', 'system', 33),
    (NULL, '选课', 'system', 34),
    (NULL, '教务', 'system', 35),
    (NULL, '借书', 'system', 36),
    (NULL, '仪器', 'system', 37),
    (NULL, '电镜', 'system', 38),
    (NULL, '科研', 'system', 39),
    -- 行政
    (NULL, '盖章', 'system', 50),
    (NULL, '党务', 'system', 51),
    (NULL, '流程', 'system', 52),
    (NULL, '报销', 'system', 53),
    (NULL, '财务', 'system', 54),
    (NULL, '校医院', 'system', 55),
    (NULL, '体检', 'system', 56),
    -- 生活
    (NULL, '宿舍', 'system', 70),
    (NULL, '洗衣机', 'system', 71),
    (NULL, '羽毛球', 'system', 72),
    (NULL, '运动', 'system', 73),
    (NULL, '预约', 'system', 74),
    (NULL, '拼车', 'system', 75),
    (NULL, '出行', 'system', 76),
    -- 通用
    (NULL, '求助', 'system', 90),
    (NULL, '急', 'system', 91),
    (NULL, '经验', 'system', 92),
    (NULL, '避坑', 'system', 93),
    (NULL, '校外', 'system', 94)
ON CONFLICT DO NOTHING;
