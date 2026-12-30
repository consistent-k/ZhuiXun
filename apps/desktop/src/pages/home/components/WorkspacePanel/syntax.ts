import Prism from 'prismjs';
import 'prismjs/components/prism-bash.js';
import 'prismjs/components/prism-c.js';
import 'prismjs/components/prism-cpp.js';
import 'prismjs/components/prism-csv.js';
import 'prismjs/components/prism-go.js';
import 'prismjs/components/prism-ini.js';
import 'prismjs/components/prism-java.js';
import 'prismjs/components/prism-json.js';
import 'prismjs/components/prism-jsx.js';
import 'prismjs/components/prism-latex.js';
import 'prismjs/components/prism-less.js';
import 'prismjs/components/prism-markdown.js';
import 'prismjs/components/prism-python.js';
import 'prismjs/components/prism-ruby.js';
import 'prismjs/components/prism-rust.js';
import 'prismjs/components/prism-scss.js';
import 'prismjs/components/prism-sql.js';
import 'prismjs/components/prism-toml.js';
import 'prismjs/components/prism-typescript.js';
import 'prismjs/components/prism-tsx.js';
import 'prismjs/components/prism-yaml.js';

const aliases: Record<string, string> = {
    htm: 'markup',
    html: 'markup',
    svg: 'markup',
    vue: 'markup',
    svelte: 'markup',
    js: 'javascript',
    mjs: 'javascript',
    cjs: 'javascript',
    ts: 'typescript',
    py: 'python',
    rs: 'rust',
    sh: 'bash',
    rb: 'ruby',
    h: 'c',
    tex: 'latex',
    md: 'markdown',
    jsonc: 'json',
    yml: 'yaml',
    conf: 'ini'
};

export type SyntaxRange = { start: number; end: number; kind: string };

const maxRanges = 10000;
const maxLineLength = 16384;

/** 必须整篇分词，否则 HTML 内嵌脚本、样式和跨行注释会丢失语法上下文。只传颜色区间，显示始终取原文。 */
export function syntaxRanges(text: string, filename: string): SyntaxRange[] {
    // 压缩产物的超长行会一次生成数万 DOM 节点，直接展示原文。
    for (let start = 0; start + maxLineLength < text.length;) {
        const end = text.indexOf('\n', start);
        if (end < 0 || end - start > maxLineLength) return [];
        start = end + 1;
    }
    const ext = filename.split('.').pop()?.toLowerCase() ?? '';
    const language = Object.hasOwn(aliases, ext) ? aliases[ext] : ext;
    if (!Object.hasOwn(Prism.languages, language)) return [];
    const grammar = Prism.languages[language];
    if (!grammar || typeof grammar !== 'object') return [];
    const ranges: SyntaxRange[] = [];
    let offset = 0;
    function visit(token: Prism.TokenStream, kind = '') {
        if (typeof token === 'string') {
            const end = offset + token.length;
            if (kind && kind !== 'punctuation' && token.trim()) ranges.push({ start: offset, end, kind });
            offset = end;
        } else if (Array.isArray(token)) {
            for (const item of token) {
                if (ranges.length >= maxRanges) break;
                visit(item, kind);
            }
        } else visit(token.content, token.type);
    }
    visit(Prism.tokenize(text, grammar));
    return ranges.length >= maxRanges ? [] : ranges;
}
