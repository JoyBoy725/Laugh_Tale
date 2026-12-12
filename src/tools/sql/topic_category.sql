-- 话题分类：仅用于前端分组展示，不参与校验。
ALTER TABLE public.topic ADD COLUMN IF NOT EXISTS category TEXT NOT NULL DEFAULT '通用';

UPDATE public.topic SET category = '美食' WHERE name IN ('食堂','麻辣烫','排队','套餐','省钱','教工餐厅','早餐','夜宵','美食','带饭');
UPDATE public.topic SET category = '学习' WHERE name IN ('自习','图书馆','期末','研讨间','选课','教务','借书','仪器','电镜','科研');
UPDATE public.topic SET category = '行政' WHERE name IN ('盖章','党务','流程','报销','财务','校医院','体检');
UPDATE public.topic SET category = '生活' WHERE name IN ('宿舍','洗衣机','羽毛球','运动','预约','拼车','出行');
UPDATE public.topic SET category = '通用' WHERE name IN ('求助','急','经验','避坑','校外');
