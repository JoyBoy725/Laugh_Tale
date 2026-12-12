-- 道路只读：所有人可读，写入一律走 admin_replace_roads()。
-- 带 DROP POLICY IF EXISTS，保证可重复执行。
DROP POLICY IF EXISTS road_read_all ON public.road;
CREATE POLICY road_read_all ON public.road
    FOR SELECT TO anon, authenticated USING (true);
