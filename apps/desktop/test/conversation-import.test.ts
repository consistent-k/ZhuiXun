import { expect, it } from 'vitest';

import { parseConversationImport } from '@/layouts/Sidebar/conversation-import';

it('侧栏导出的单个会话可原样导回，保留消息和来源', () => {
    const row = { id: 's', title: '会话', messages: [{ role: 'user', content: '内容' }], origin: { kind: 'app' } };
    expect(parseConversationImport('\uFEFF' + JSON.stringify(row))).toEqual([row]);
});

it('整包和数组保留所有记录，供服务端逐条导入并统计跳过数', () => {
    const rows = [{ id: 's', title: '空对话', messages: [] }, null];
    expect(parseConversationImport(JSON.stringify({ conversations: rows }))).toEqual(rows);
    expect(parseConversationImport(JSON.stringify(rows))).toEqual(rows);
});

it('区分语法错误与没有会话的文件', () => {
    expect(() => parseConversationImport('{')).toThrow(SyntaxError);
    for (const text of ['null', '{}', '[]', '{"conversations":{}}', '{"messages":[]}']) {
        expect(parseConversationImport(text)).toEqual([]);
    }
});
