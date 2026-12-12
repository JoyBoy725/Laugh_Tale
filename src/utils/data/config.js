// 运行时配置：app_config 表。新增配置项只需往表里插一条记录。
const { from, run } = require('./core');

function listAll() {
    return run(() => from('app_config').select('key, value, description'));
}

// 读取数值型配置；缺失或解析失败时返回兜底值，不抛错。
async function getNumber(key, fallback) {
    const result = await run(() => from('app_config').select('value').eq('key', key).maybeSingle());
    if (result.error || !result.data) {
        return fallback;
    }
    const value = Number(result.data.value);
    return Number.isFinite(value) ? value : fallback;
}

// 读取布尔型配置；jsonb 的 true/false、"true"/"false"、1/0 都认。
async function getBoolean(key, fallback) {
    const result = await run(() => from('app_config').select('value').eq('key', key).maybeSingle());
    if (result.error || !result.data) {
        return fallback;
    }
    const value = result.data.value;
    if (value === true || value === 'true' || value === 1 || value === '1') {
        return true;
    }
    if (value === false || value === 'false' || value === 0 || value === '0') {
        return false;
    }
    return fallback;
}

module.exports = { listAll, getNumber, getBoolean };
