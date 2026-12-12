// 全局常量：板块、排序、状态文案。页面与组件都从这里取，避免各处硬编码。

// 社区流顶部的板块切换条（含「全部」）
const SECTIONS = [
    { key: 'all', name: '全部' },
    { key: 'food', name: '美食' },
    { key: 'study', name: '学习' },
    { key: 'admin', name: '行政' },
    { key: 'life', name: '生活' },
    { key: 'outside', name: '校外' },
];

const SECTION_NAMES = {
    food: '美食',
    study: '学习',
    admin: '行政',
    life: '生活',
    outside: '校外',
};

// 地图建筑面板只展示校内四个板块；「校外」只在社区流里出现
const MAP_SECTIONS = ['food', 'study', 'admin', 'life'];

// 建筑面板末尾的「赏金榜」是筛选视图：按建筑列出全部赏金任务（不区分板块）。
// 它不是 post.section 的合法取值，所以不能进 SECTION_NAMES，否则会被当成可配置板块写进数据库。
const BOUNTY_TAB = 'bounty';
const BOUNTY_TAB_NAME = '赏金榜';

// 建筑面板最前面的「详情」板块：开发者维护的建筑介绍（侧边分类 + 条目）。
// 它也不是 post.section 的合法取值 —— 和赏金榜一样是独立视图，不能进 SECTION_NAMES。
const DETAIL_TAB = 'detail';
const DETAIL_TAB_NAME = '详情';

const EMPTY_SECTION_TEXT = '前面的区域以后再来探索吧';

const SORTS = [
    { key: 'latest', name: '最新' },
    { key: 'hot', name: '最热' },
    { key: 'bounty', name: '赏金榜' },
];

const POST_STATUS_NAMES = {
    pending: '待审核',
    approved: '已发布',
    rejected: '未通过',
};

const FEEDBACK_STATUS_NAMES = {
    received: '开发者待接收',
    in_developer: '在开发者',
    processing: '开发者处理中',
    done: '处理完成',
};

const FEEDBACK_CATEGORIES = [
    { key: 'bug', name: '问题反馈' },
    { key: 'suggestion', name: '功能建议' },
    { key: 'other', name: '其他' },
];

// 举报理由：与数据库 report.reason 的 CHECK 约束一一对应，改这里要同步改 report.sql
const REPORT_REASONS = [
    { key: 'abuse', name: '辱骂或不友善' },
    { key: 'spam', name: '广告或刷屏' },
    { key: 'privacy', name: '泄露他人隐私' },
    { key: 'illegal', name: '违法或违规内容' },
    { key: 'other', name: '其他' },
];

const REPORT_STATUS_NAMES = {
    pending: '待处理',
    removed: '已删除内容',
    dismissed: '已驳回',
};

const ROLE_NAMES = {
    user: '普通用户',
    reviewer: '审查员',
    developer: '开发者',
};

const BOUNTY_STATUS_NAMES = {
    none: '',
    open: '待接单',
    accepted: '进行中',
    submitted: '待确认',
    done: '已完成',
    cancelled: '已取消',
};

const PAYMENT_STATUS_NAMES = {
    unpaid: '未支付',
    demo_paid: '演示支付（未真实扣款）',
    paid: '已支付',
};

const EMPTY_TEXT = '还没有内容';

function sectionName(key) {
    return SECTION_NAMES[key] || key || '';
}

module.exports = {
    SECTIONS,
    SECTION_NAMES,
    MAP_SECTIONS,
    BOUNTY_TAB,
    BOUNTY_TAB_NAME,
    DETAIL_TAB,
    DETAIL_TAB_NAME,
    EMPTY_SECTION_TEXT,
    SORTS,
    POST_STATUS_NAMES,
    FEEDBACK_STATUS_NAMES,
    FEEDBACK_CATEGORIES,
    REPORT_REASONS,
    REPORT_STATUS_NAMES,
    ROLE_NAMES,
    BOUNTY_STATUS_NAMES,
    PAYMENT_STATUS_NAMES,
    EMPTY_TEXT,
    sectionName,
};
