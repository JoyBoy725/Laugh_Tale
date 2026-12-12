// 数据访问层公共部分：统一 { data, error } 返回、统一错误文案。
// 页面只调用这里导出的接口，不直接接触 cloud.database。
//
// 异常处理原则（界面上永远只出现「用户能看懂、且不会泄漏内部信息」的话）：
//   1. 数据层自己写的提示（fail('…') 传字符串）—— 直接显示。
//   2. 数据库函数用 RAISE EXCEPTION 抛出的业务提示 —— 只有白名单里的原文才显示。
//   3. PostgreSQL 错误码 —— 按错误码翻译成中文。
//   4. 其余（SDK / 平台 / 网络 / SQL 内部报错）—— 一律回落到通用文案，
//      原文只进 console.error，不进界面。
// 第 4 条是重点：SDK 的报错里会带接口名、字段名甚至 SQL 片段，直接显示给用户
// 既影响体验，也可能把项目的内部结构暴露出去。
const { cloud } = require('../cloud');

// 界面可见文案的最大长度，防止整段 SQL 或堆栈挤进提示框。
const MAX_MESSAGE = 60;

const GENERIC_MESSAGE = '操作失败，请稍后重试';

// PostgreSQL / PostgREST 错误码 -> 用户能看懂的话。
const PG_MESSAGES = {
    '42501': '没有权限执行该操作',
    '23505': '已经存在，不能重复添加',
    '23503': '关联的数据不存在',
    '42P01': '数据表尚未创建',
    '23514': '提交的数据不符合规则',
    '23502': '有必填项没有填写',
    '22P02': '提交的数据格式不正确',
    '57014': '操作超时，请重试',
    'PGRST116': '没有找到对应的数据',
    'PGRST301': '登录已过期，请重新登录',
};

// 数据库函数用 RAISE EXCEPTION 抛出的业务提示原文。
// 只有列在这里的才显示；新增业务提示时记得同步加进来，否则会被回落成通用文案。
const DB_MESSAGES = new Set([
    // 登录与资料
    '需要先登录',
    '用户资料不存在',
    '用户不存在',
    '系统已有开发者，请让现有开发者在「用户与权限」里给你开通',
    '昵称不能为空',
    '昵称不能超过 20 个字',
    '自我介绍不能超过 200 个字',
    '个人签名不能超过 40 个字',
    // 身份认证
    '需要先完成邮箱验证码校验',
    '邮箱格式不正确',
    '该邮箱尚未通过验证码校验，或已被其他账号使用',
    // 帖子
    '帖子不存在',
    '帖子不存在或已被删除',
    '帖子尚未通过审核',
    '不能转移帖子的归属',
    '不能把帖子移动到其他学校',
    '发布时间不能修改',
    '昵称由个人资料自动同步，不能单独修改',
    '关联的建筑不存在或已停用',
    '关联的建筑不属于当前学校',
    '赏金金额超出范围',
    '非赏金帖子不能填写金额',
    '最多选择 5 个话题',
    // 评论
    '回复的评论不存在或不属于该帖子',
    '评论发布后不能修改归属',
    '评论包含不允许的内容',
    '审核标记不能修改',
    '回复对象发布后不能修改',
    // 评论抽检
    '仅审查员可抽检评论',
    '仅审查员可处理抽检结果',
    '待抽检的评论不存在或已被删除',
    '抽检记录不存在',
    '这条抽检记录已经处理过了',
    // 敏感词
    '仅开发者可维护敏感词',
    '敏感词不能为空',
    '敏感词不能超过 30 个字',
    '敏感词不能包含空格或换行',
    '无效的拦截档位',
    '敏感词不存在',
    // 反馈
    '反馈不存在',
    '不能转移反馈的归属',
    '提交时间不能修改',
    // 举报
    '被举报的帖子不存在或已被删除',
    '被举报的评论不存在或已被删除',
    '被举报的评论不属于该帖子',
    '不能举报自己的内容',
    '补充说明不能超过 200 个字',
    '仅审查员可处理举报',
    '无效的处理动作',
    '举报记录不存在',
    '这条举报已经处理过了',
    // 赏金
    '该帖子不是赏金任务',
    '该赏金任务已被接单或已结束',
    '不能接自己发布的赏金任务',
    '没有可取消的赏金任务',
    '只有发布者或接单人可以取消',
    '没有待确认的赏金任务',
    '只有发布者可以确认完成',
    '没有进行中的赏金任务',
    '只有接单人可以提交完成',
    // 关注
    '还没有关注这个人',
    '备注不能超过 20 个字',
    // 拉黑
    '不能拉黑自己',
    // 审核
    '仅审查员可审核帖子',
    '仅审查员可写入 AI 审核结论',
    '无效的审核结论',
    // 管理
    '仅开发者可维护建筑数据',
    '仅开发者可维护建筑类型',
    '仅开发者可维护学校数据',
    '仅开发者可维护道路数据',
    '仅开发者可维护热榜',
    '仅开发者可处理反馈',
    '仅开发者可修改配置',
    '仅开发者可设置角色',
    '建筑名称不能为空',
    '建筑轮廓至少需要 3 个顶点',
    '道路至少需要 2 个点',
    '不能与自身合并',
    '无效状态',
    '无效角色',
    // 建筑详情
    '仅开发者可维护建筑详情',
    '仅开发者可处理详情申请',
    '建筑不存在',
    '分类名称不能为空',
    '分类名称不能超过 20 个字',
    '分类说明不能超过 100 个字',
    '分类不存在',
    '分类不属于这栋建筑',
    '常见问题分类不能修改',
    '常见问题分类不能删除',
    '条目名称不能为空',
    '条目名称不能超过 40 个字',
    '简要介绍不能超过 200 个字',
    '正文不能超过 5000 个字',
    '属性表格式不正确',
    '属性最多 20 项',
    '价格不能为负数',
    '价格最多两位小数',
    '条目不存在',
    '条目不属于这栋建筑',
    '条目不存在或已被删除',
    '补充内容不能为空',
    '补充内容不能超过 1000 个字',
    '申请记录不存在',
    '这条申请已经处理过了',
]);

// 带一个变量的业务提示（话题名由数据库填进来）。
const DB_MESSAGE_PATTERNS = [
    /^话题「.+」不在可选范围内$/,
];

// 数据层内部已经映射过的安全文案（AI 模块按错误码翻译的结果）。
const SAFE_MESSAGES = new Set([
    'AI 功能尚未开启',
    '请先登录后再使用 AI',
    '所选模型未开通，请换一个模型',
    '调用过于频繁，请稍后再试',
    '回答中断了，可以重新提问',
    '模型服务暂时不可用，请稍后重试',
    '请求参数有误',
    'AI 调用失败，请稍后重试',
]);

function field(error, name) {
    if (!error) {
        return '';
    }
    const direct = error[name];
    if (direct !== undefined && direct !== null && direct !== '') {
        return direct;
    }
    const nested = error.error && error.error[name];
    if (nested !== undefined && nested !== null && nested !== '') {
        return nested;
    }
    return '';
}

function clip(text) {
    const value = String(text || '').trim();
    return value.length > MAX_MESSAGE ? `${value.slice(0, MAX_MESSAGE)}…` : value;
}

// 把原始错误记进控制台（只记摘要，不记请求体、凭据和完整响应）。
// 界面报错时开发者在这里能看到真实原因，用户看不到。
function report(stage, error) {
    try {
        console.error(`[数据层] ${stage}`, JSON.stringify({
            name: String(field(error, 'name') || ''),
            code: String(field(error, 'code') || ''),
            status: String(field(error, 'status') || ''),
            message: clip(field(error, 'message')).slice(0, 300),
        }));
    } catch (_) {
        // 记录本身失败不能影响业务流程
    }
}

function friendly(error) {
    if (!error) {
        return null;
    }
    const code = String(field(error, 'code') || '');
    const raw = String(field(error, 'message') || '');

    if (PG_MESSAGES[code]) {
        return { code, message: PG_MESSAGES[code] };
    }
    if (DB_MESSAGES.has(raw) || SAFE_MESSAGES.has(raw) || DB_MESSAGE_PATTERNS.some((re) => re.test(raw))) {
        return { code: code || 'BUSINESS', message: clip(raw) };
    }

    report('未映射的错误', error);
    return { code: code || 'UNKNOWN', message: GENERIC_MESSAGE };
}

function ok(data) {
    return { data, error: null };
}

// 传字符串：数据层自己写的提示，原样显示。
// 传对象：原始错误，按上面的规则翻译。
function fail(input) {
    if (typeof input === 'string') {
        return { data: null, error: { code: 'LOCAL', message: clip(input) } };
    }
    return { data: null, error: friendly(input) };
}

// 执行一次查询构造器，捕获同步/异步异常并统一错误。
async function run(build) {
    try {
        const result = await build();
        if (result && result.error) {
            return fail(result.error);
        }
        return ok(result ? result.data : null);
    } catch (error) {
        return fail(error);
    }
}

function from(table) {
    return cloud.database.from(table);
}

// 只取行数（head 模式，不返回数据）。
// run() 只保留 data，count 会被丢掉，所以计数单独走这里。
async function count(build) {
    try {
        const result = await build();
        if (result && result.error) {
            return fail(result.error);
        }
        return ok(Number(result && result.count) || 0);
    } catch (error) {
        return fail(error);
    }
}

function rpc(name, params) {
    return run(() => cloud.database.rpc(name, params || {}));
}

// 把数据库行里的 images（存储路径数组）保留原样，URL 由 upload 模块解析。
function asArray(value) {
    return Array.isArray(value) ? value : [];
}

module.exports = {
    cloud, from, rpc, run, count, ok, fail, friendly, report, asArray,
    GENERIC_MESSAGE,
};
