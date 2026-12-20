import { expect, it } from 'vitest';

import { beginFileOpen, endFileOpen, isCurrentFileOpen } from '@/pages/home/components/WorkspacePanel/file-opening';
import { pdfSize } from '@/pages/home/components/WorkspacePanel/pdf-size';
import { readingPosition, rememberPosition } from '@/pages/home/components/WorkspacePanel/reading-state';
import { textBlocks } from '@/pages/home/components/WorkspacePanel/text-blocks';

it('长文件分段保留全部正文、行号与目标行', () => {
    const lines = Array.from({ length: 20000 }, (_, i) => 'line ' + (i + 1));
    const blocks = textBlocks(lines.join('\n'), 15000);
    expect(blocks.length).toBeLessThan(82);
    expect(blocks.find((b) => b.line === 15000)).toEqual({ line: 15000, numbers: '15000', body: 'line 15000' });
    expect(blocks.map((b) => b.body).join('\n')).toBe(lines.join('\n'));
    expect(blocks.map((b) => b.numbers).join('\n')).toBe(lines.map((_, i) => i + 1).join('\n'));
});

it('处理混合换行、空行及超出范围的行链接', () => {
    const text = 'first\r\n\rthird\n';
    for (const target of [1, 2, 4, 999, 0, -1, 1.5]) {
        const blocks = textBlocks(text, target);
        expect(blocks.map((b) => b.body).join('\n')).toBe('first\n\nthird\n');
        expect(blocks.map((b) => b.numbers).join('\n')).toBe('1\n2\n3\n4');
    }
});

it('新操作使旧的文件解析失效，其他会话不受影响', () => {
    const old = beginFileOpen('a');
    const other = beginFileOpen('b');
    const current = beginFileOpen('a');
    expect(isCurrentFileOpen('a', old)).toBe(false);
    expect(isCurrentFileOpen('a', current)).toBe(true);
    expect(isCurrentFileOpen('b', other)).toBe(true);
});

it('PDF 显示宽度随分栏变化，高分屏提高位图分辨率', () => {
    expect(pdfSize(400, 1200, 388, 2)).toEqual({ display: 388, scale: 1.94 });
    expect(pdfSize(400, 1200, 280, 1)).toEqual({ display: 280, scale: 0.7 });
    expect(() => pdfSize(0, 400, 280, 2)).toThrow('尺寸无效');
});

it('PDF 放大以适宽为基准，清晰度仍受位图上限约束', () => {
    expect(pdfSize(600, 800, 300, 2, 1.5)).toEqual({ display: 450, scale: 1.5 });
    expect(pdfSize(600, 800, 600, 3, 3).scale).toBeLessThan(9);
    expect(() => pdfSize(600, 800, 300, 2, 0)).toThrow('尺寸无效');
});

it('超长 PDF 页受画布边长和总像素限制', () => {
    for (const [w, h] of [
        [10, 100000],
        [500, 7500],
        [500, 500]
    ]) {
        const { scale } = pdfSize(w, h, 720, 4);
        expect(Math.max(w, h) * scale).toBeLessThanOrEqual(16384);
        expect(Math.floor(w * scale) * Math.floor(h * scale)).toBeLessThanOrEqual(8000000);
    }
});

it('媒体阅读位置独立保留页码、缩放和双向滚动位置，缓存不超过 100 项', () => {
    rememberPosition('image', { scale: 1.5 });
    rememberPosition('image', { scroll: 340, left: 120 });
    rememberPosition('pdf', { scroll: 160, page: 2 });
    expect(readingPosition('image')).toEqual({ scale: 1.5, scroll: 340, left: 120 });
    for (let i = 0; i < 99; i++) rememberPosition('test-' + i, { page: i });
    expect(readingPosition('image')).toEqual({});
    expect(readingPosition('pdf')).toEqual({ scroll: 160, page: 2 });
});

it('离开重返同一会话，旧解析返回不能覆盖或清理新请求', () => {
    const previous = beginFileOpen('return');
    endFileOpen('return');
    const current = beginFileOpen('return');
    endFileOpen('return', previous);
    expect(isCurrentFileOpen('return', previous)).toBe(false);
    expect(isCurrentFileOpen('return', current)).toBe(true);
    endFileOpen('return', current);
    expect(isCurrentFileOpen('return', current)).toBe(false);
});
