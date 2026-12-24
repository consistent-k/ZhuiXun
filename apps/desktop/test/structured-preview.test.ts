import { expect, it } from 'vitest';

import { csvRows, jsonTree, matchingTree } from '@/pages/home/components/WorkspacePanel/structured-data';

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
    expect(result[0].children?.[0].children).toEqual([{ key: '4', title: '"1" · "Hello"' }]);
    expect(matchingTree(nodes, 'missing')).toEqual([]);
    expect(() => jsonTree('['.repeat(50) + ']'.repeat(50))).toThrow();
});
it('大整数保留全部位数', () => expect(jsonTree('9007199254740993')[0].title).toContain('9007199254740993'));
