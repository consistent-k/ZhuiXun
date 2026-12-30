import { expect, it } from 'vitest';

import {
    csvRows,
    jsonTree,
    matchingTree,
    previewAlternative
} from '@/pages/home/components/WorkspacePanel/structured-data';

it('CSV 保留引号内换行、逗号、双引号以及末尾空单元格', () => {
    expect(csvRows('a,b,c\r\n"1,2","x\n""y""",\r\n')).toEqual({
        header: ['a', 'b', 'c'],
        rows: [{ key: 0, values: ['1,2', 'x\n"y"', ''] }]
    });
});
it('不完整或超宽表格回到原文', () => {
    for (const input of ['a,b\nx', '"unclosed', 'a,'.repeat(100)]) expect(() => csvRows(input)).toThrow();
});
it('JSON 搜索保留嵌套路径并过滤无关分支', () => {
    const nodes = jsonTree('{"a":[42,"Hello"],"b":false}');
    const result = matchingTree(nodes, 'hello');
    expect(result[0].children).toHaveLength(1);
    expect(result[0].children?.[0].children).toEqual([{ key: '4', title: '[1] · "Hello"' }]);
    expect(matchingTree(nodes, 'missing')).toEqual([]);
    expect(() => jsonTree('['.repeat(50) + ']'.repeat(50))).toThrow();
});
it('大整数保留全部位数', () => expect(jsonTree('9007199254740993')[0].title).toContain('9007199254740993'));

it('只有具备可浏览层级的 JSON 提供树形，行链接和异常数据始终展示原文', () => {
    for (const text of ['null', '[1,2]', '{"a":1}', '{'])
        expect(previewAlternative('a.json', text, false)).toBeUndefined();
    const nested = '[{"name":"示例"}]';
    expect(previewAlternative('a.JSON', nested, false)?.tree?.[0].children?.[0]).toMatchObject({
        title: '[0] {1}',
        sample: '示例'
    });
    expect(previewAlternative('a.json', nested, false, 3)).toBeUndefined();
    expect(previewAlternative('a.ts', nested, false)).toBeUndefined();
});
it('文档与有效表格提供阅读视图', () => {
    expect(previewAlternative('a.md', '# 标题', true)?.kind).toBe('document');
    expect(previewAlternative('a.svg', '<svg/>', false)?.kind).toBe('document');
    expect(previewAlternative('a.svg', '<svg/>', false, 1)).toBeUndefined();
    expect(previewAlternative('a.html', '<p/>', false)?.kind).toBe('document');
    expect(previewAlternative('a.csv', 'a,b\n1,2', false)?.kind).toBe('table');
    expect(previewAlternative('a.csv', 'a,b\n1', false)).toBeUndefined();
});
