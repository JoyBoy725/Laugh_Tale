-- 道路按学校查（school_map 函数用）。带 IF NOT EXISTS，保证可重复执行。
CREATE INDEX IF NOT EXISTS road_school_id_idx ON public.road (school_id);
