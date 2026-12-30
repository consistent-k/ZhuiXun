import { strToU8, zipSync } from 'fflate';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, it, expect, vi } from 'vitest';

import { originalRange } from '@/components/WorkspaceFiles/version-text';
import { columnName, parseOffice } from '@/pages/home/components/WorkspacePanel/office';
import { normalizedOffset } from '@/pages/home/components/WorkspacePanel/selection';
import { sourceIndex, splitSyntax } from '@/pages/home/components/WorkspacePanel/source';
import { syntaxRanges } from '@/pages/home/components/WorkspacePanel/syntax';
import { PreviewType, WebPreview } from '@/pages/home/components/WorkspacePanel/WebPreview';

describe('静态文档预览', () => {
    it('HTML 正文仅在隔离容器加载后交付，主文档不含原始标签或脚本', () => {
        const text = '<script>secret()</script><img src="https://example.invalid">';
        vi.stubGlobal('location', { protocol: 'app:' });
        try {
            const output = renderToStaticMarkup(createElement(WebPreview, { text }));
            expect(output).toContain('app://preview/preview-host.html');
            expect(output).toContain('sandbox="allow-scripts"');
            expect(output).toContain('autoplay &#x27;none&#x27;');
            expect(output).not.toMatch(/secret|example.invalid|allow-same-origin|allow-popups|srcDoc/i);
        } finally {
            vi.unstubAllGlobals();
        }
    });

    it('DOCX 只处理文档正文，保留标题、换行、加粗和斜体', () => {
        const body =
            '<w:p><w:pStyle w:val="Heading2"/><w:r><w:b/><w:t>标题 &amp; 内容</w:t></w:r><w:r><w:i/><w:br/><w:t>小节</w:t></w:r></w:p>';
        const bytes = zipSync({ 'word/document.xml': strToU8(body), 'word/header.xml': strToU8('不应读取') });
        expect(parseOffice(bytes, 'docx')).toEqual({
            paragraphs: [
                {
                    heading: 2,
                    runs: [
                        { text: '标题 & 内容', bold: true, italic: false },
                        { text: '\n小节', bold: false, italic: true }
                    ]
                }
            ]
        });
    });

    it('XLSX 按关系表读取多工作表、稀疏列、缓存结果和共享字符串，忽略外链', () => {
        const bytes = zipSync({
            'xl/workbook.xml': strToU8(
                '<sheets><sheet name="一" r:id="a"/><sheet r:id="b"/><sheet r:id="c"/></sheets>'
            ),
            'xl/_rels/workbook.xml.rels': strToU8(
                '<Relationships><Relationship Id="a" Target="/xl/worksheets/sheet2.xml"/><Relationship Id="b" Target="worksheets/sheet1.xml"/><Relationship Id="c" Target="worksheets/sheet3.xml" TargetMode="External"/></Relationships>'
            ),
            'xl/sharedStrings.xml': strToU8('<sst><si><t>名称</t></si></sst>'),
            'xl/worksheets/sheet2.xml': strToU8(
                '<row r="7"><c t="s"><v>0</v></c><c r="AA7"><f>1+1</f><v>2</v></c></row>'
            ),
            'xl/worksheets/sheet1.xml': strToU8(
                '<row><c t="inlineStr"><is><t>第二张</t></is></c><c><f>1+2</f></c></row>'
            )
        });
        const result = parseOffice(bytes, 'xlsx');
        if (!('sheets' in result)) throw new Error('缺少表格');
        expect(result.sheets).toHaveLength(2);
        const [a, b] = result.sheets;
        expect(a.columns).toBe(27);
        expect(columnName(a.columns - 1)).toBe('AA');
        expect(a.rows[0].values[0]).toBe('名称');
        expect(a.rows[0].values[26]).toBe('2');
        expect(b.rows[0].values).toEqual(['第二张', '=1+2']);
    });

    it('拒绝缺失文档、异常深度和解压超限的文档', () => {
        expect(() => parseOffice(new Uint8Array(), 'docx')).toThrow();
        expect(() => parseOffice(zipSync({ other: strToU8('empty') }), 'xlsx')).toThrow();
        expect(() => parseOffice(zipSync({ 'word/document.xml': strToU8('<w:p>'.repeat(101)) }), 'docx')).toThrow(
            '过大'
        );
        const big = new Uint8Array(16 * 1024 ** 2 + 1);
        expect(() => parseOffice(zipSync({ 'word/document.xml': big }, { level: 1 }), 'docx')).toThrow('过大');
    });

    it('源码着色不修改正文，目录和搜索行号保留原始行号', () => {
        const raw = 'export function demo(){\r\n  return "demo"; // DEMO\n}';
        const ranges = syntaxRanges(raw, 'demo.ts');
        expect(ranges.find((r) => r.kind === 'function')).toMatchObject({ start: 16, end: 20 });
        expect(ranges.map((r) => raw.slice(r.start, r.end))).toContain('// DEMO');
        expect(sourceIndex(raw, 'demo', false)).toEqual({
            matches: [1, 2],
            outline: [{ value: 1, label: '1 · export function demo(){' }]
        });
        expect(sourceIndex('# 一级\n### 二级\r#末尾', '', true).outline.map((h) => h.value)).toEqual([1, 2]);
    });
});

it('Markdown 目录忽略围栏内的伪标题，但代码仍可搜索', () => {
    const text = ['# 起始', '~~~python', '# 注释', '~~~', '## 结束'].join('\r\n');
    const { outline, matches } = sourceIndex(text, '注释', true);
    expect(outline.map((h) => h.value)).toEqual([1, 5]);
    expect(matches).toEqual([3]);
});

it('跨块混合换行选区定位重复文字，仅指向第二次出现的原文', () => {
    const text = '相同文本\r\n中间\r空行\n\r\n相同文本';
    const start = normalizedOffset(text, 4, 0);
    const range = originalRange(text, start, start + 4);
    expect(range.start).toBe(text.lastIndexOf('相同文本'));
    expect(text.slice(range.start, range.end)).toBe('相同文本');
});

it('HTML 标签、属性及内部样式和脚本按各自语法着色', () => {
    const text = '<style>body { color: red; }</style>\n<p id="test">标题</p>\n<script>const x = 42;</script>';
    const ranges = syntaxRanges(text, 'page.HTML');
    const tags = ranges.map((r) => [r.kind, text.slice(r.start, r.end)]);
    expect(tags).toEqual(
        expect.arrayContaining([
            ['tag', 'p'],
            ['attr-name', 'id'],
            ['property', 'color'],
            ['keyword', 'const'],
            ['number', '42']
        ])
    );
});
it('跨行注释拆块保留位置，普通文本不猜测语言', () => {
    const text = '/* a\nb */';
    expect(splitSyntax([{ body: '/* a' }, { body: 'b */' }], syntaxRanges(text, 'demo.ts'))).toEqual([
        [{ kind: 'comment', start: 0, end: 4 }],
        [{ kind: 'comment', start: 0, end: 4 }]
    ]);
    expect(syntaxRanges(text, 'demo.txt')).toEqual([]);
});

it('压缩脚本不产生大量高亮节点', () => {
    expect(syntaxRanges('const x=1;'.repeat(10000), 'bundle.js').length).toBe(0);
    expect(syntaxRanges('const x=1;\n'.repeat(4000), 'large.js')).toHaveLength(0);
});

it('工具栏标识别名掩盖的网页和矢量图类型', () => {
    const badge = (name: string, extension: string) =>
        renderToStaticMarkup(createElement(PreviewType, { name, extension }));
    expect(badge('alias.txt', '.html')).toContain('>HTML<');
    expect(badge('alias.png', '.svg')).toContain('>SVG<');
    expect(badge('index.HTML', '.htm')).toBe('');
    expect(badge('alias.html', '.txt')).toBe('');
});
