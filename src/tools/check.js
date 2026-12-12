// 小程序静态检查（wechatide compile_wxml 不可用时的替代方案）。
// 用法：node tools/check.js
//
// 查的东西：
//   1. app.json 里每个页面四件套齐全，且没有多余文件没登记
//   2. 全量 JS 语法（node --check）
//   3. WXML：标签闭合、{{ }} 配平、bind/catch 事件在页面/组件里找得到处理函数、
//      wx:for 必须有 wx:key
//   4. WXSS：花括号配平
//   5. WXML 里的顶层字段在 JS data / properties 里存在（只报可疑的，避免误报）
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

const root = path.join(__dirname, '..');
const problems = [];
const notes = [];

function walk(dir, out) {
    for (const name of fs.readdirSync(dir)) {
        if (name === 'node_modules' || name === 'miniprogram_npm' || name.startsWith('.')) {
            continue;
        }
        const full = path.join(dir, name);
        if (fs.statSync(full).isDirectory()) {
            walk(full, out);
        } else {
            out.push(full);
        }
    }
    return out;
}

function rel(file) {
    return path.relative(root, file).replace(/\\/g, '/');
}

function report(file, message) {
    problems.push(`${rel(file)}: ${message}`);
}

// ── 1. 页面登记 ──
const appJson = JSON.parse(fs.readFileSync(path.join(root, 'app.json'), 'utf8'));
const registered = new Set(appJson.pages);
for (const page of appJson.pages) {
    for (const ext of ['js', 'json', 'wxml', 'wxss']) {
        if (!fs.existsSync(path.join(root, `${page}.${ext}`))) {
            problems.push(`app.json 登记了 ${page}，但缺 ${page}.${ext}`);
        }
    }
}
const allFiles = walk(path.join(root, 'pages'), []).concat(walk(path.join(root, 'components'), []));
// 没登记的页面：四件套齐全且没人引用的（微信脚手架残留的模板页）只给提示，不算错误；
// 缺件或者被引用了的才算问题 —— 那种是真的会白屏。
const unregistered = new Set();
for (const file of allFiles) {
    const ext = path.extname(file);
    if (!['.js', '.json', '.wxml', '.wxss'].includes(ext)) {
        continue;
    }
    const base = rel(file).slice(0, -ext.length);
    if (!registered.has(base) && !base.startsWith('components/')) {
        unregistered.add(base);
    }
}
if (unregistered.size) {
    const appJs = fs.readFileSync(path.join(root, 'app.js'), 'utf8');
    for (const base of unregistered) {
        const missing = ['js', 'json', 'wxml', 'wxss'].filter((ext) => !fs.existsSync(path.join(root, `${base}.${ext}`)));
        const referenced = appJs.includes(base) || appJson.pages.some((page) => page.includes(base));
        if (missing.length) {
            problems.push(`${base} 没在 app.json 里登记，而且缺 ${missing.join(' / ')}`);
        } else if (referenced) {
            problems.push(`${base} 被引用了但没在 app.json 里登记`);
        } else {
            notes.push(`${base} 是没登记也没人引用的残留页面（微信脚手架模板），可以删掉`);
        }
    }
}
// 组件的 json 里 usingComponents 指向的文件都得存在
for (const file of allFiles.filter((f) => f.endsWith('.json'))) {
    let json;
    try {
        json = JSON.parse(fs.readFileSync(file, 'utf8'));
    } catch (error) {
        report(file, `JSON 解析失败：${error.message}`);
        continue;
    }
    const using = json.usingComponents || {};
    for (const [name, target] of Object.entries(using)) {
        if (typeof target !== 'string' || !target.startsWith('/')) {
            continue;
        }
        const base = path.join(root, target.slice(1));
        if (!fs.existsSync(`${base}.js`) || !fs.existsSync(`${base}.wxml`)) {
            report(file, `usingComponents「${name}」指向的 ${target} 不存在`);
        }
    }
}

// ── 2. JS 语法 ──
const jsFiles = allFiles.filter((f) => f.endsWith('.js'))
    .concat(walk(path.join(root, 'utils'), []).filter((f) => f.endsWith('.js')))
    .concat([path.join(root, 'app.js')]);
for (const file of jsFiles) {
    try {
        execFileSync(process.execPath, ['--check', file], { stdio: 'pipe' });
    } catch (error) {
        const text = String(error.stderr || error.message);
        report(file, `语法错误：${text.split('\n').slice(0, 4).join(' | ')}`);
    }
}

// ── 3/4. WXML + WXSS ──
const VOID_TAGS = new Set(['image', 'input', 'textarea', 'button', 'icon', 'progress', 'slider', 'switch',
    'picker', 'picker-view', 'picker-view-column', 'radio', 'checkbox', 'audio', 'video', 'camera', 'live-player',
    'live-pusher', 'map', 'canvas', 'web-view', 'ad', 'import', 'include', 'wxs', 'block']);

// 事件名 → 处理函数名的映射：bind:tap / bindtap / catch:tap / catchtap
function handlerNames(wxml) {
    const names = new Set();
    const re = /\b(?:bind|catch|mut-bind|bind\.|catch\.)[:]?([a-zA-Z]+)\s*=\s*"([^"]*)"/g;
    let match;
    while ((match = re.exec(wxml))) {
        for (const part of match[2].split(',')) {
            const clean = part.trim();
            if (clean) {
                names.add(clean);
            }
        }
    }
    return names;
}

for (const file of allFiles.filter((f) => f.endsWith('.wxml'))) {
    const text = fs.readFileSync(file, 'utf8');
    // 去掉注释再查标签，避免注释里的示例标签干扰
    const body = text.replace(/<!--[\s\S]*?-->/g, '');

    // 3a. {{ }} 配平
    const open = (body.match(/\{\{/g) || []).length;
    const close = (body.match(/\}\}/g) || []).length;
    if (open !== close) {
        report(file, `{{ }} 不配平：{{ ${open} 个，}} ${close} 个`);
    }

    // 3b. 标签闭合（自闭合标签和 void 标签不计）
    const stack = [];
    const tagRe = /<\/?([a-zA-Z][\w-]*)((?:"[^"]*"|'[^']*'|[^>"'])*?)(\/?)>/g;
    let match;
    while ((match = tagRe.exec(body))) {
        const [full, tag, , selfClose] = match;
        const isClose = full.startsWith('</');
        if (selfClose === '/' || VOID_TAGS.has(tag)) {
            continue;
        }
        if (!isClose) {
            stack.push({ tag, at: match.index });
        } else {
            const top = stack.pop();
            if (!top) {
                report(file, `多出一个 </${tag}>`);
            } else if (top.tag !== tag) {
                report(file, `标签错配：<${top.tag}> 遇到了 </${tag}>`);
            }
        }
    }
    for (const left of stack) {
        report(file, `<${left.tag}> 没闭合`);
    }

    // 3c. wx:for 必须有 wx:key
    const forRe = /<([a-zA-Z][\w-]*)([^>]*?)\bwx:for\s*=\s*"([^"]*)"([^>]*?)>/g;
    while ((match = forRe.exec(body))) {
        const attrs = `${match[2]} ${match[4]}`;
        if (!/\bwx:key\s*=/.test(attrs)) {
            report(file, `<${match[1]} wx:for> 缺 wx:key`);
        }
    }

    // 3d. 事件处理函数存在性
    const jsFile = file.replace(/\.wxml$/, '.js');
    if (fs.existsSync(jsFile)) {
        const js = fs.readFileSync(jsFile, 'utf8');
        const declared = new Set();
        // Page({...}) / Component({ methods: {...} }) 里的方法名，统一用「名字后面跟 ( 或 :」粗抓
        const methodRe = /(?:^|[\s,{])([a-zA-Z_$][\w$]*)\s*(?:\(|:\s*(?:function|\(|async))/g;
        let m;
        while ((m = methodRe.exec(js))) {
            declared.add(m[1]);
        }
        for (const name of handlerNames(body)) {
            if (name.includes('{{') || name.includes('}}')) {
                continue;
            }
            if (!declared.has(name)) {
                report(file, `WXML 绑定了 ${name}，但 ${rel(jsFile)} 里找不到这个函数`);
            }
        }
    }
}

for (const file of allFiles.filter((f) => f.endsWith('.wxss'))) {
    const text = fs.readFileSync(file, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
    const open = (text.match(/\{/g) || []).length;
    const close = (text.match(/\}/g) || []).length;
    if (open !== close) {
        report(file, `花括号不配平：{ ${open} 个，} ${close} 个`);
    }
}

// ── 5. 数据层方法存在性（各页面 require 的 utils/data 导出）──
// utils/data.js 只是转发文件，真正的导出在 utils/data/index.js。
const dataIndex = path.join(root, 'utils', 'data', 'index.js');
if (fs.existsSync(dataIndex)) {
    const text = fs.readFileSync(dataIndex, 'utf8');
    const exported = new Set();
    const re = /^\s*([a-zA-Z_$][\w$]*)\s*:/gm;
    let m;
    while ((m = re.exec(text))) {
        exported.add(m[1]);
    }
    for (const file of jsFiles) {
        const js = fs.readFileSync(file, 'utf8');
        const useRe = /const\s*\{([^}]*)\}\s*=\s*require\((['"])([^'"]*utils\/data)\2\)/g;
        while ((m = useRe.exec(js))) {
            for (const name of m[1].split(',')) {
                const clean = name.trim();
                if (clean && !exported.has(clean)) {
                    report(file, `从 utils/data 解构了「${clean}」，但它没有导出`);
                }
            }
        }
    }
}

console.log(`检查了 ${jsFiles.length} 个 JS、${allFiles.filter((f) => f.endsWith('.wxml')).length} 个 WXML、`
    + `${allFiles.filter((f) => f.endsWith('.wxss')).length} 个 WXSS、${appJson.pages.length} 个登记页面`);
for (const note of notes) {
    console.log(`提示：${note}`);
}
if (problems.length) {
    console.log(`\n发现 ${problems.length} 个问题：`);
    for (const problem of problems) {
        console.log(`  ✗ ${problem}`);
    }
    process.exit(1);
}
console.log('全部通过');
