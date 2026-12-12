// 敏感词表（仅开发者）：增删词、切换拦截档位。
// 词表只给开发者读写；普通用户能「用」（评论触发器会调用检查函数），但读不到词表内容。
// 增删改一律走数据库函数，前端隐藏入口不构成安全边界。
const { from, rpc, run } = require('./core');

const COLUMNS = 'id, word, level, created_at';

// 拦截档位：与数据库 sensitive_word.level 的 CHECK 约束一一对应
const LEVELS = [
    { key: 'block', name: '直接拒发' },
    { key: 'flag', name: '放行待抽检' },
];

function listWords() {
    return run(() => from('sensitive_word').select(COLUMNS).order('level', { ascending: true }).order('word', { ascending: true }));
}

// 加词。同一个词已存在时改档位（数据库按小写去重）。
function addWord({ word, level }) {
    return rpc('sensitive_word_add', { p_word: word, p_level: level || 'flag' });
}

function setLevel({ id, level }) {
    return rpc('sensitive_word_set_level', { p_id: id, p_level: level });
}

function removeWord(id) {
    return rpc('sensitive_word_remove', { p_id: id });
}

module.exports = { LEVELS, listWords, addWord, setLevel, removeWord };
