// 模型调用：AI 问答（关键词检索式 RAG）、发帖预审、审查员批量审核。
// 只支持流式；每次调用都必须带 system 消息。
const { cloud, rpc, report } = require('./core');
const { ok, fail } = require('./core');

const SECTION_LABELS = {
    food: '美食',
    study: '学习',
    admin: '行政',
    life: '生活',
    outside: '校外',
};

let cachedModelId = null;
let lastAskAt = 0;
const ASK_MIN_INTERVAL = 3000;

// 取一个可用模型。列表为空或全部禁用时明确报错，不硬编码模型 id。
async function pickModel() {
    if (cachedModelId) {
        return ok(cachedModelId);
    }
    try {
        const models = await cloud.llm.models.list();
        const list = Array.isArray(models) ? models : [];
        const usable = list.find((item) => item && item.disabled !== true && item.enabled !== false);
        if (!usable) {
            return fail('当前没有可用的模型，请稍后再试');
        }
        cachedModelId = usable.id;
        return ok(cachedModelId);
    } catch (error) {
        return fail('读取模型列表失败，请稍后再试');
    }
}

// AI 报错按错误码翻译成用户能看懂的话；原始错误只进控制台。
function errorMessage(error) {
    report('AI 调用失败', error);
    const code = error && error.error ? error.error.code : (error && error.code);
    if (code === 'capability_disabled') return 'AI 功能尚未开启';
    if (code === 'login_required') return '请先登录后再使用 AI';
    if (code === 'model_not_granted') return '所选模型未开通，请换一个模型';
    if (code === 'quota_rate_limited') return '调用过于频繁，请稍后再试';
    if (code === 'gateway_stream_interrupted') return '回答中断了，可以重新提问';
    if (code && String(code).indexOf('gateway_') === 0) return '模型服务暂时不可用，请稍后重试';
    if (code && String(code).indexOf('request_') === 0) return '请求参数有误';
    return 'AI 调用失败，请稍后重试';
}

// 一次性任务：收集完整文本后返回。
async function collectOnce({ system, user, json }) {
    const model = await pickModel();
    if (model.error) {
        return model;
    }
    let answer = '';
    try {
        const options = {
            model: model.data,
            messages: [
                { role: 'system', content: system },
                { role: 'user', content: user },
            ],
            stream: true,
            temperature: 0.2,
        };
        if (json) {
            options.response_format = { type: 'json_object' };
        }
        for await (const chunk of cloud.llm.chat.completions.create(options)) {
            const delta = chunk.choices && chunk.choices[0] && chunk.choices[0].delta;
            if (delta && delta.content) {
                answer += delta.content;
            }
        }
    } catch (error) {
        return fail(errorMessage(error));
    }
    return ok(answer);
}

function parseJson(text) {
    if (!text) {
        return null;
    }
    const trimmed = text.trim().replace(/^```json/i, '').replace(/^```/, '').replace(/```$/, '').trim();
    try {
        return JSON.parse(trimmed);
    } catch (error) {
        const start = trimmed.indexOf('{');
        const end = trimmed.lastIndexOf('}');
        if (start >= 0 && end > start) {
            try {
                return JSON.parse(trimmed.slice(start, end + 1));
            } catch (inner) {
                return null;
            }
        }
        return null;
    }
}

function buildingLines(buildings) {
    return (buildings || [])
        .slice(0, 60)
        .map((b) => `- id=${b.buildingId} 名称=${b.name} 类型=${b.typeName}`)
        .join('\n');
}

const REVIEW_SCHEMA = '{"violation":true或false,"violation_reason":"字符串","section_fit":true或false,"section_reason":"字符串","suggest_section":"food|study|admin|life|outside 或 null","suggest_building_id":数字或null,"confidence":"high|medium|low","needs_manual":true或false,"summary":"一句话结论"}';

function reviewSystemPrompt(section) {
    const label = SECTION_LABELS[section] || section;
    return `你是校园社区的「${label}」板块内容审核员。请审查用户提交的帖子，只输出一个 JSON 对象，不要输出任何其他文字。
审查维度：
1. 是否违规：涉黄、涉暴、辱骂、隐私泄露、违法信息、诱导站外交易。
2. 是否符合「${label}」板块定位。
3. 若帖子没有关联建筑，判断它最可能与哪一栋建筑相关；无法判断时填 null。
4. confidence 表示你的把握程度；拿不准时把 needs_manual 设为 true，交由人工审查员处理。
输出 JSON 结构：${REVIEW_SCHEMA}`;
}

function reviewUserPrompt({ post, buildings }) {
    const parts = [
        `标题：${post.title || ''}`,
        `正文：${(post.content || '').slice(0, 1500)}`,
        `标签：${(post.tags || []).join('、') || '无'}`,
        `板块：${SECTION_LABELS[post.section] || post.section}`,
        `已关联建筑：${post.building_name_snapshot || post.buildingName || '未关联'}`,
        `可选建筑列表：\n${buildingLines(buildings) || '（暂无）'}`,
    ];
    return parts.join('\n');
}

// 发帖预审（发帖者本人手机发起）：只给建议，不产生发布效力。
async function precheckPost({ post, buildings }) {
    const result = await collectOnce({
        system: reviewSystemPrompt(post.section),
        user: reviewUserPrompt({ post, buildings }),
        json: true,
    });
    if (result.error) {
        return result;
    }
    const parsed = parseJson(result.data);
    if (!parsed) {
        return ok({ confidence: 'low', needs_manual: true, summary: 'AI 预审结果无法解析，请人工判断' });
    }
    return ok(parsed);
}

// 审查员批量审核：权威判定，结果写回数据库。
async function reviewPost({ post, buildings }) {
    const result = await collectOnce({
        system: reviewSystemPrompt(post.section),
        user: reviewUserPrompt({ post, buildings }),
        json: true,
    });
    if (result.error) {
        return result;
    }
    const parsed = parseJson(result.data);
    if (!parsed) {
        return ok({ confidence: 'low', needs_manual: true, summary: 'AI 结论无法解析，需人工判断' });
    }
    return ok(parsed);
}

// —— 评论抽检 ——
// 评论没有板块归属，也不关联建筑，判定维度比帖子少：只看是否违规。
// 抽检是事后抽查，AI 只给结论，删不删由审查员决定。
const COMMENT_SCHEMA = '{"violation":true或false,"violation_reason":"字符串","confidence":"high|medium|low","summary":"一句话结论"}';

function commentSystemPrompt() {
    return `你是校园社区的评论审核员。请审查用户发表的评论，只输出一个 JSON 对象，不要输出任何其他文字。
审查维度：
1. 是否违规：涉黄、涉暴、辱骂人身攻击、泄露他人隐私（真实姓名、手机号、宿舍门牌号等）、违法信息、诱导站外交易、广告刷屏。
2. 评论是短文本，缺少上下文时容易误判 —— 拿不准就把 violation 设为 false、confidence 设为 low，不要为了显得严格而乱判。
3. 只有明确违规才把 violation 设为 true。
输出 JSON 结构：${COMMENT_SCHEMA}`;
}

function commentUserPrompt({ content, postTitle, replyToName }) {
    const parts = [
        `所在帖子的标题：${postTitle || '（未知）'}`,
        `评论内容：${(content || '').slice(0, 800)}`,
    ];
    if (replyToName) {
        parts.push(`这条评论是在回复用户「${replyToName}」`);
    }
    return parts.join('\n');
}

async function reviewComment({ content, postTitle, replyToName }) {
    const result = await collectOnce({
        system: commentSystemPrompt(),
        user: commentUserPrompt({ content, postTitle, replyToName }),
        json: true,
    });
    if (result.error) {
        return result;
    }
    const parsed = parseJson(result.data);
    if (!parsed) {
        // 解析不出来就当作「没发现违规」，不能因为 AI 抽风就把人叫来审
        return ok({ violation: false, confidence: 'low', summary: 'AI 结论无法解析，请人工判断' });
    }
    return ok(parsed);
}

// 从问题里抽检索词，用于数据库侧检索。检索不是向量检索，平台没有 embedding 端点。
//
// 【为什么不能只按空格切】中文没有空格，「饺子窗口有哪些饺子」整句会被当成一个词，
// 拿去 ILIKE '%饺子窗口有哪些饺子%' 必然 0 行 —— 这是改造前检索完全失效的根因。
//
// 做法分三步：
//   1. 抠掉疑问虚词（有哪些 / 怎么 / 请问 …），剩下的就是实词块
//   2. 按「字符类型边界」切：中文连续段、字母段、数字段各自成段
//      —— 「行政楼101学工办」切成 行政楼 / 101 / 学工办，不会切出「楼1」「1学」这种跨类型垃圾
//   3. 中文段太长（>=3 字）时补它的 2-gram，否则「饺子窗口」这种 4 字词组
//      只能整串匹配，库里写「饺子窗口」才命中，写「饺子」就漏了
//
// 【已知取舍】2-gram 会带来同词不同义的噪声：「预约」会命中「拔智齿」的预约流程。
//   这类命中本身不算错（都是真实存在的校园预约需求），排序靠 hits（命中 gram 数）
//   把真相关的顶到前面。数据库侧 p_limit 兜底，最多 6 条进 prompt。
const STOP_WORDS = [
    '请问', '想问', '问一下', '想知道', '告诉我', '帮我', '麻烦',
    '有哪些', '有什么', '哪里有', '哪个', '哪家', '哪个好', '哪些',
    '怎么', '怎样', '如何', '为什么', '为啥', '咋',
    '是不是', '能不能', '可以吗', '行不行', '好不好', '有没有',
    '在哪里', '在哪儿', '在哪', '哪里', '哪儿', '什么地方',
    '多少', '多少钱', '几点', '什么时候', '多久',
    '是什么', '什么是', '是怎么样的', '怎么样',
    '的', '了', '吗', '呢', '吧', '啊', '呀', '哦', '嘛',
];

// 数据库侧最多吃 8 个 gram（rag_lookup 里 LIMIT 8），前端也按这个数收口
const MAX_KEYWORDS = 8;
// 中文段长度达到这个数才补 2-gram（两字段本身就是一个 gram，不用再切）
const NGRAM_MIN_LEN = 3;

function isStopWord(text) {
    return STOP_WORDS.indexOf(text) >= 0;
}

// 抠掉停用词。长词先抠（避免「有哪些」被「有」提前切碎），单字最后抠。
function stripStopWords(text) {
    let rest = text;
    for (const stop of STOP_WORDS) {
        if (stop.length >= 2) {
            rest = rest.split(stop).join(' ');
        }
    }
    for (const stop of STOP_WORDS) {
        if (stop.length === 1) {
            rest = rest.split(stop).join('');
        }
    }
    return rest;
}

// 一个中文段 → 它的 2-gram 列表（不含整段本身）。
// 英文 / 数字段不切：HUST 切成 HU/US/ST 纯是垃圾，2024 切成 20/02/24 也没有检索意义。
function bigramsOf(segment) {
    const grams = [];
    if (segment.length < NGRAM_MIN_LEN || !/^[\u4e00-\u9fa5]+$/.test(segment)) {
        return grams;
    }
    for (let i = 0; i + 2 <= segment.length; i += 1) {
        const gram = segment.slice(i, i + 2);
        if (!isStopWord(gram) && grams.indexOf(gram) < 0) {
            grams.push(gram);
        }
    }
    return grams;
}

function extractKeywords(question) {
    const source = String(question || '').trim();
    if (!source) {
        return [];
    }

    // 标点 / 空白 / 括号 先当分隔符
    const clauses = source.split(/[，。？！、,.?!；;：:；\s~～·\-—()（）【】\[\]「」“”"']+/).filter(Boolean);

    // 每段按字符类型边界切：中文连续段 | 字母段 | 数字段
    const segments = [];
    for (const clause of clauses) {
        const stripped = stripStopWords(clause);
        const parts = stripped.match(/[\u4e00-\u9fa5]+|[a-zA-Z]+|[0-9]+/g) || [];
        for (const part of parts) {
            if (part.length >= 2 && !isStopWord(part)) {
                segments.push(part);
            }
        }
    }

    const keywords = [];
    const push = (word) => {
        if (word && word.length >= 2 && keywords.indexOf(word) < 0 && keywords.length < MAX_KEYWORDS) {
            keywords.push(word);
        }
    };

    // 整段优先 —— 信息最完整，命中权重也最高（数据库按命中数排序）
    for (const segment of segments) {
        push(segment);
    }
    // 整段没占满 8 个才补 2-gram。轮流从各段取，避免长句一口气占满名额
    // （「行政楼101学工办」有 5 个 2-gram，轮流取才能让「学工办」的 gram 也进来）
    const pools = segments.map(bigramsOf).filter((grams) => grams.length > 0);
    let cursor = 0;
    while (keywords.length < MAX_KEYWORDS && pools.some((pool) => pool.length > 0)) {
        const pool = pools[cursor % pools.length];
        if (pool.length > 0) {
            push(pool.shift());
        }
        cursor += 1;
        if (cursor > 100) {
            break;
        }
    }

    // 全被停用词吃掉了（问的是「有哪些？」这种纯疑问句）—— 退回整句前 12 字
    if (!keywords.length) {
        push(source.slice(0, 12));
    }
    return keywords;
}

async function retrieve(schoolId, question) {
    const keywords = extractKeywords(question);
    // 一次性把全部检索词交给数据库（空格分隔），让它按命中 gram 数排序。
    // 【为什么合并成一次调用】改造前是每个词调一次 RPC 再在前端去重拼接 ——
    // 那样既慢（几次串行往返）又丢掉排序依据（数据库不知道别的词命中了同一条）。
    // 现在数据库自己算 hits 排序，一次往返拿齐。
    const result = await rpc('rag_lookup', {
        p_school_id: schoolId,
        p_keyword: keywords.join(' '),
        p_limit: 6,
    });
    if (result.error) {
        return { keywords, posts: [], buildings: [], details: [] };
    }
    const payload = result.data || {};
    return {
        keywords,
        details: (payload.details || []).slice(0, 6),
        posts: (payload.posts || []).slice(0, 6),
        buildings: (payload.buildings || []).slice(0, 4),
    };
}

// 属性表 [{label, value}] → 「房间号=101；办公时间=工作日 8:30」这种紧凑写法。
// 压成一行是为了省 token —— 属性表原样塞进 prompt 会把回答挤得没地方写。
function attrsText(attrs) {
    if (!Array.isArray(attrs)) {
        return '';
    }
    const parts = [];
    for (const row of attrs) {
        if (row && row.label && row.value) {
            parts.push(`${row.label}=${row.value}`);
        }
    }
    return parts.join('；');
}

function detailLine(d) {
    const parts = [`- [详情#${d.id}] ${d.building_name} / ${d.group_name} / ${d.name}`];
    if (d.price !== null && d.price !== undefined && d.price !== '') {
        parts.push(`价格=¥${Number(d.price)}`);
    }
    if (d.summary) {
        parts.push(`简介=${d.summary}`);
    }
    const attrs = attrsText(d.attrs);
    if (attrs) {
        parts.push(`属性=${attrs}`);
    }
    if (d.group_note) {
        parts.push(`分类说明=${d.group_note}`);
    }
    if (d.snippet) {
        parts.push(`正文=${String(d.snippet).replace(/\s+/g, ' ').slice(0, 240)}`);
    }
    return parts.join(' ');
}

function ragSystemPrompt(schoolName, context) {
    const postLines = context.posts.map((p) => `- [帖子#${p.id}] 板块=${SECTION_LABELS[p.section] || p.section} 建筑=${p.building_name || '未关联'} 标题=${p.title} 摘要=${p.snippet}`).join('\n');
    const buildingLinesText = context.buildings.map((b) => `- [建筑#${b.building_id}] ${b.name}（${b.description || '暂无简介'}）`).join('\n');
    const detailLines = context.details.map(detailLine).join('\n');
    return `你是「${schoolName || '校园'}」开源社区的检索助手。你的回答只能基于下面检索到的站内内容，不要编造。

内容可信度（重要）：
- 「详情」是学校官方维护的建筑知识库（办公室业务、科室、菜品价格、器材预约方式等），准确度最高，**优先采用**。
- 「帖子」是学生分享的个人经验，可能过时或有主观偏差。详情和帖子冲突时以详情为准，可以补充「有同学说……」。
- 详情里的价格、时间都是官方登记的参考值，回答时照实引用，不要自己换算或推测。

回答要求：
1. 先直接回答用户问题。
2. 引用内容时写成 [详情#数字]、[帖子#数字] 或 [建筑#数字]，方便用户点击查看。
3. 如果检索到的内容不足以回答，请直接说「站内暂时没有相关内容」。
4. 语气简洁，不超过 200 字。

检索到的建筑：
${buildingLinesText || '（无）'}

检索到的详情（官方知识库）：
${detailLines || '（无）'}

检索到的帖子（学生经验）：
${postLines || '（无）'}`;
}

// AI 问答：流式输出。onDelta 收到增量文本；返回引用来源列表。
async function ask({ question, schoolId, schoolName, history, onDelta, signal }) {
    const now = Date.now();
    if (now - lastAskAt < ASK_MIN_INTERVAL) {
        return fail('提问太快了，稍等一下再试');
    }
    lastAskAt = now;

    const model = await pickModel();
    if (model.error) {
        return model;
    }
    const context = await retrieve(schoolId, question);
    const messages = [
        { role: 'system', content: ragSystemPrompt(schoolName, context) },
    ];
    for (const turn of (history || []).slice(-6)) {
        if (turn && turn.role && turn.content) {
            messages.push({ role: turn.role, content: turn.content });
        }
    }
    messages.push({ role: 'user', content: question });

    try {
        for await (const chunk of cloud.llm.chat.completions.create({
            model: model.data,
            messages,
            stream: true,
            temperature: 0.3,
            signal,
        })) {
            const delta = chunk.choices && chunk.choices[0] && chunk.choices[0].delta;
            if (delta && delta.content && onDelta) {
                onDelta(delta.content);
            }
        }
    } catch (error) {
        return fail(errorMessage(error));
    }
    return ok({
        keywords: context.keywords,
        details: context.details,
        posts: context.posts,
        buildings: context.buildings,
    });
}

module.exports = { pickModel, precheckPost, reviewPost, reviewComment, ask, extractKeywords };
