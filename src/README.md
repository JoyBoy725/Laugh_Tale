# 实现说明

本文说明这个项目**是怎么做出来的**：架构分层、数据模型、权限模型，以及几个关键设计取舍背后的理由。

产品需求在 `product/README.md`；为什么这个项目不能直接本地部署，见仓库根目录的 `README.md`。

---

## 代码规模

| 类型 | 文件数 | 行数 |
|---|---|---|
| JS | 66 | 11,105 |
| WXML | 33 | 2,284 |
| WXSS | 34 | 2,592 |
| JSON | 39 | 380 |
| SQL | 41 | 5,595 |

28 个页面、5 个自定义组件、28 张数据表、68 个数据库函数、19 个触发器。

---

## 一、架构：把业务规则放进数据库

### 分层

```
pages/*  components/*        界面：只负责展示和收集输入
        ↓
utils/data/*.js              数据访问层：每个业务域一个文件
        ↓
utils/cloud.js               云服务客户端（全工程唯一实例）
        ↓
PostgreSQL                   表 + RLS 策略 + 函数 + 触发器
```

页面**不直接接触** `cloud.database`，只调用 `utils/data/` 导出的接口。这一层做了三件事：

1. **统一返回结构**：所有函数返回 `{ data, error }`，页面不用 try/catch。
2. **错误文案分级**（`utils/data/core.js`）：界面上只出现「用户能看懂、且不泄漏内部信息」的话。四级回落——
   - 数据层自己写的提示 → 直接显示
   - 数据库函数 `RAISE EXCEPTION` 抛出的业务提示 → **只有白名单里的原文**才显示
   - PostgreSQL 错误码 → 按错误码翻译成中文
   - 其余（SDK / 平台 / 网络 / SQL 内部报错）→ 一律通用文案，原文只进 `console.error`

   第 4 条是重点：SDK 的报错里会带接口名、字段名甚至 SQL 片段，直接显示给用户既影响体验，也可能把内部结构暴露出去。

3. **封装 SQL 细节**：页面不需要知道哪张表、哪个字段。

### 为什么不用独立后端

小程序 + 云数据库 + RLS 的组合能覆盖这个项目的全部需求，而且少了一层部署和运维。

更关键的是**安全边界的位置**：

| 方案 | 权限规则写在哪 | 绕过前端的后果 |
|---|---|---|
| 独立后端 | 后端代码 | 改不了（要攻破服务器） |
| 前端直连数据库 | 前端代码 | 灾难（改前端就能读全部数据） |
| **本项目** | **数据库的 RLS 策略** | 改不了（策略在服务端执行） |

本项目的权限规则**全部**写在 RLS 策略和 `SECURITY DEFINER` 函数里。前端只是个视图——即使有人反编译小程序、伪造请求，也改不了别人的数据。

### 三道门的顺序

建表 + RLS 是**两道独立**的门：

1. **GRANT**（表级权限）：平台建表时会自动给 `authenticated` 表级 `SELECT/INSERT/UPDATE/DELETE`，给 `anon` 表级 `SELECT`。**不能靠 GRANT 收口。**
2. **RLS 策略**（行级权限）：没有对应策略的操作 = **静默 0 行**（不是报错）。
3. **触发器**（字段级规则）：即使策略放行，触发器也能强制改写或拒绝字段。

一个反直觉的坑：**表级 SELECT 会覆盖列级 REVOKE**。要让某几列只有本人能读，必须先撤表级再 GRANT 列级（`user_follow` 的备注字段就是这么做的）。

---

## 二、数据模型

### 核心：建筑是「实体 + 版本」

```
school
  └── building              只存稳定编号（code）和状态，永不删除
        └── building_version   名称 / 类型 / 轮廓 / 板块 / 描述
                               valid_to IS NULL = 当前版本
```

**为什么拆成两张表。** 校园建筑会改名、装修、换用途。学生看两年前的帖子时，应该看到「当时那栋楼叫什么」而不是现在的名字。`building` 是空间上的钉子，`building_version` 是它占用过的身份——历史版本保留，新版本追加。

同理，帖子里的 `building_name_snapshot` 冗余存了发帖时的建筑名：建筑改名后，历史帖仍显示旧名，不会出现「点进帖子发现楼名对不上」。

### 建筑详情：三层结构

```
building_detail_group      楼层 / 窗口 / 常见问题
  └── building_detail_item     办公室 / 菜品 / 器材
        └── building_detail_suggestion   用户提交的补充或纠错
```

食堂和行政楼的组织方式不同：行政楼是「楼层 → 办公室 → 可办业务」，食堂是「窗口 → 菜品 + 价格」（侧边栏是窗口而不是楼层）。同一套三层结构都能表达。

「常见问题」分类固定 `sort_order = -1` 排第一，开发者不能删改。

### 内容与审核

```
post ──→ comment ──→ comment_like
  │        └── parent_id（缩进层级）+ reply_to_id（实际 @ 谁）
  ├── post_like / post_collect
  ├── review_log        审核记录
  └── bounty_order      赏金订单
```

`comment` 有两个「指向」字段，这是踩过坑之后的修正：

- `parent_id` = 挂在哪条**一级**评论下（决定缩进层级）
- `reply_to_id` = 实际回复的是**哪条**评论（决定 @ 谁）

前端拼评论树时把「回复二级评论」也挂在根评论下（`parent_id` 始终指向一级评论），结果三级和二级长得一模一样，用户分不清发给谁。加 `reply_to_id` 之后才有「回复 @某人」。

### 权限模型

| 表 | 谁能读 | 谁能写 |
|---|---|---|
| `school` / `building` / `building_version` / `building_type_config` | 所有人 | 只能走 `admin_*` 函数 |
| `profile` | 所有人 | 只能建自己的；改资料走 `update_my_profile()` |
| `post` / `comment` | 已过审的 + 自己的 + 审查员的；被拉黑者的不可见 | 只能写自己的待审帖 |
| `post_collect` | **只有本人** | 只能改自己的 |
| `user_follow` | 行人人可读；`remark` / `is_special` 两列**只有本人** | 走 `set_follow_mark()` |
| `user_block` | **只有本人**（被拉黑的人看不到谁拉黑了他） | 走 `set_block()` |
| `review_log` / `comment_spot_check` / `sensitive_word` | 审查员 / 开发者 | 走对应函数 |
| `notification` | 只有本人，且被拉黑者产生的不见 | 只能改 `read_at` |

几个设计要点：

- **帖子只能改「待审」状态**。过审后正文不能改，否则先审后发形同虚设。
- **计数和审核字段客户端写不了**。`post_insert_own` 的 `WITH CHECK` 里显式要求 `like_count = 0`、`reviewed_by IS NULL` 等——即使绕过前端也塞不进假数据。
- **拉黑是双向的**。拉黑后对方不能关注你，你的通知列表里也不显示他。
- **敏感词表对普通用户不可见**。用户能调用 `check_sensitive_words()` 函数，但 `sensitive_word` 表只有开发者能读——否则等于给了绕过指南。

### 内容审核：三层防线

| 层 | 时机 | 机制 |
|---|---|---|
| 1. 敏感词 | 实时（触发器） | `block` 拒发，`flag` 放行但进待抽检队列 |
| 2. AI 抽检 | 事后（审查员手动触发） | AI 只给结论，删不删由人定 |
| 3. 举报 | 用户主动 | 审查员处理 |

**为什么 AI 抽检只能手动触发。** 平台的 `pg_cron` 可用（实测每分钟稳定执行），但库里没有 `pg_net` / `http` 扩展——数据库发不出 HTTP 请求，也就调不了大模型。所以「定时跑 SQL」做得到，「定时跑 AI」做不到。

抽检的打标记走一条特殊通道：`comment` 表没有 UPDATE 的 RLS 策略，触发器也主动拦「审核标记不能修改」。`spot_check_save()` 是 `SECURITY DEFINER` 函数，它把 `app.spot_check` 设为 `on` 让触发器放行，并且**只放行 `ai_checked_at` 一列，其余列强制还原成旧值**——即使函数写错也不会改坏评论。

### 成就：读时计算

`achievement_def` 只存定义（`code` / `metric` / `threshold` / 徽章文案），`achievement_claim` 存领取记录。是否达成由 `my_achievements()` **每次查询时计算**，不落「是否达成」字段。

好处是加新成就只需插一条记录，不用改代码、不用回填历史数据。`metric` 对应函数里的 CASE 分支。

---

## 三、几个值得说明的实现细节

### 地图：微信 map 的三个坑

**1. 颜色只认十六进制。** 微信 map 组件的颜色**真机不认 `rgba()`**，必须用 6 位或 8 位十六进制（8 位时后两位是 alpha）。开发者工具的 Chromium 内核容错好，`rgba()` 能正常显示——所以「电脑上正常、手机上全黑」。所有透明度走 `withAlpha()` 转成 8 位十六进制。

**2. polygons 没有点击事件。** 用 `bind:tap` 拿到经纬度后自己做**射线法**命中判断（`utils/geo.js`）。同时在每栋建筑中心放一个只带文字标签的 marker 作为点击兜底和名称标注。

**3. 坐标系。** 微信 map 用 GCJ-02，不是 WGS-84。演示学校的建筑坐标是直接按 GCJ-02 写的示例点。

### 输入框：内置高度改不掉

`wx-input` 内置 `height: 1.4rem`（恒为 52.5rpx），常规写法压不下去。要改高度必须：

- 同时写 `height` 和 `min-height`
- 上下 padding 归零
- **不写 `line-height`**（写了会被内置值覆盖）
- 内容区高度 ≥ 52.5rpx

### 字体：两条路兜底

英文和数字用 Libre Caslon Text 衬线体。`app.wxss` 里写了 `@font-face` 指向本地 ttf，但这个写法在真机上是否生效社区说法不一（有人反馈模拟器正常、真机静默回退）。

`wx.loadFontFace` 是官方明确支持的通道（基础库 3.7.9 起 `source` 接受 Data URL）。`app.js` 里两条路都走，哪条先成就用哪条，都不成也只是回退到系统字体。

用 Data URL 而不是网络地址，是因为网络地址要求 HTTPS + CORS + 域名备案，小程序还在本地演示阶段没有域名。代价是体积：两个子集各 24.7KB，base64 后合计 64KB。

### 零依赖

前端**没有用任何第三方 UI 库或状态管理**。全部是微信原生组件 + 手写样式。极简工具风（黑白灰、细线、大留白）本身就适合手写 CSS，引入组件库反而要花更多力气覆盖默认样式。

唯一的依赖是两个 SDK：`@tencent-ai/workbuddy-cloud-sdk`（数据库 / 认证 / 存储 / 模型）和 `@tencent-ai/workbuddy-analytics`（埋点）。

### 通知：触发器写入

平台没有服务端 worker，所以通知一律由触发器写入（客户端无法伪造）。三个通知函数都做了同一组检查：

- 自己赞自己、自己回自己不产生通知（CHECK 约束 + 触发器双重保险）
- 删除评论 / 取消点赞会清掉对应通知
- 被拉黑的人产生的通知读不到（RLS 策略里走 `is_blocked()`）

### 昵称：冗余快照 + 级联同步

`post` / `comment` / `feedback` 都有 `owner_name` 冗余字段，取值一律由服务端 `resolve_owner_name()` 从 `profile` 解析，**客户端传值会被触发器覆盖**。

好处是列表查询不用 JOIN；代价是改昵称要同步历史数据——`cascade_owner_name()` 触发器做这件事，并通过 `app.cascade = 'on'` 开关让 `touch_updated_at()` 保持 `updated_at` 原值，避免用户改个昵称把所有历史帖子顶到「最新」最前面。

---

## 四、目录导览

```
src/
├── app.js / app.json / app.wxss      入口、页面注册、全局样式
├── project.config.json               开发者工具配置（appid 已脱敏）
├── package.json                      两个 SDK 依赖
│
├── pages/                            28 个页面
│   ├── map/           地图（建筑多边形 + 点击命中 + 板块面板）
│   ├── community/     社区（帖子流）
│   ├── me/            我的（资料、认证、收藏、关注、消息、反馈、成就）
│   ├── post/          发帖 / 帖子详情
│   ├── building/      建筑详情条目 / 提交补充
│   ├── bounty/        赏金热榜
│   ├── school/        切换学校
│   ├── user/          别人的主页
│   ├── review/        审查台
│   └── admin/         9 个管理页（建筑、详情、反馈、举报、抽检、敏感词、用户权限）
│
├── components/                       5 个自定义组件
│   ├── post-card/      帖子卡片
│   ├── section-panel/  建筑板块面板
│   ├── login-panel/    登录面板
│   ├── report-sheet/   举报弹窗
│   └── ai-ask/         AI 问答
│
├── utils/
│   ├── cloud.js           云服务客户端（全工程唯一实例）
│   ├── public-config.js   云服务凭据（⚠️ 已脱敏成占位符）
│   ├── data/              数据访问层（19 个业务域）
│   ├── constants.js       板块定义、文案常量
│   ├── geo.js             射线法点面命中判断
│   ├── decorate.js        帖子列表装饰（补昵称、格式化）
│   ├── format.js          金额、时间格式化
│   ├── font-data.js       字体 base64
│   └── workbuddy-cloud-diagnostics.js   wx 接口诊断包装
│
├── assets/
│   ├── fonts/             Libre Caslon Text（OFL 许可）
│   └── marker-dot.png     地图标记
│
└── tools/
    ├── sql/               41 个数据库脚本
    └── check.js           代码静态检查
```

### 数据库脚本导览

| 文件 | 内容 |
|---|---|
| `00_core_schema.sql` | 20 张核心表 + 索引 + 授权 |
| `01_core_functions.sql` | 31 个基础函数 |
| `02_core_rls.sql` | 核心表 RLS 策略 |
| `03_core_triggers.sql` | 10 个触发器 + 触发器函数 |
| `04_core_seed.sql` | 建筑类型、成就、配置、演示学校 |
| `building_detail.sql` | 建筑详情三层表 + 6 个管理函数 |
| `comment_*.sql` | 回复对象、敏感词、点赞、AI 抽检 |
| `notification.sql` | 通知表 + 3 个通知触发器 |
| `report.sql` | 举报表 + 处理函数 |
| `topic_*.sql` | 话题表、校验、种子、分类 |
| `user_block.sql` | 拉黑 + 内容过滤策略 |
| `follow_remark.sql` | 关注备注 + 列级权限收口 |
| `seed_building_detail.sql` | 5 栋楼的详情演示数据 |

**关于脚本的历史。** 增量脚本是开发过程中逐步积累的，命名和顺序反映的是功能加入的时间线，不是依赖关系。`00`~`04` 五个文件补齐了原先只在控制台手工建的表、函数、策略和触发器。增量脚本保持原样（都带幂等保护），所以整套脚本可以按文件名顺序重复执行。

---

## 五、测试与验证

项目**没有自动化测试**。验证方式是：

- `tools/check.js`：静态检查（页面注册完整性、`require` 路径、JSON 语法、常见反模式）
- 数据库层：直接用 SQL 验证权限边界（用 `anon` / `authenticated` 角色查数据，看**数据有没有变**而不是看有没有报错——RLS 对 UPDATE/DELETE 是静默 0 行）
- 界面：微信开发者工具模拟器

**未验证的部分**（如实说明）：

- 14 项 UI 细节只在模拟器验证过，真机未验证（地图颜色、输入框高度、字体加载、手势、键盘）
