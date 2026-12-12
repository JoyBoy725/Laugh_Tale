-- 评论 @ 回复对象：让三级及以后的回复也能看出是发给谁的。
--
-- 背景：comment 只有 parent_id，而前端拼树时把「回复二级评论」也挂在根评论下
-- （parent_id 始终指向一级评论），结果三级和二级长得一模一样，用户无法区分发给谁。
--
-- 方案：加 reply_to_id / reply_to_name 记录「真正被回复的那条评论」。
--   parent_id   = 挂在哪条一级评论下（决定缩进层级）
--   reply_to_id = 实际回复的是哪条评论（决定 @ 谁）
-- 一级评论两者都为 NULL；二级及以后 reply_to_id 必有值。
--
-- 昵称一律由服务端 resolve_owner_name() 解析，客户端传值会被覆盖，不能伪造 @ 对象。
-- 与数据库里的实际定义保持一致，重复执行安全。单条执行（本工具一次只支持一条语句）。

ALTER TABLE public.comment ADD COLUMN IF NOT EXISTS reply_to_id bigint;
ALTER TABLE public.comment ADD COLUMN IF NOT EXISTS reply_to_name text;

GRANT SELECT (reply_to_id, reply_to_name) ON public.comment TO anon, authenticated;

-- ⚠️ comment_before_write() 的定义已移到 03_core_triggers.sql，本文件不再重复定义。
--
-- 原因：这个函数在 4 个脚本里各定义过一次（owner_name_comment_trigger →
-- comment_reply_to → sensitive_word → comment_spot_check），是「每次加功能
-- 就覆盖一次」的链。本文件（comment_reply_to.sql）字典序排在 03 **之后**，
-- 按文件名顺序执行会把 03 里的最终版覆盖成这个旧版 ——
-- 结果是敏感词和抽检通道静默失效。
--
-- 现在唯一定义在 03_core_triggers.sql（= 线上最终版，含敏感词 + reply_to
-- + 抽检通道）。本文件保留它引入的列和列级授权。
--
-- 当时这一版做的事（现已并入最终版）：
--   INSERT 时校验 parent_id 指向的评论必须属于同一个 post_id；
--   客户端只传 reply_to_id，不传就默认回复 parent（正常的二级回复）；
--   reply_to_id 指向楼中楼某一条时，必须同属这个帖子；
--   reply_to_name 一律由服务端 resolve_owner_name() 解析，
--   客户端传值会被覆盖，不能伪造 @ 对象；
--   UPDATE 时禁止改 post_id / parent_id / owner_id / created_at / owner_name
--   / reply_to_id / reply_to_name。
