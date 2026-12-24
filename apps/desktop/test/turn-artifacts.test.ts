import { expect, it } from 'vitest';

import { registeredFiles } from '@/pages/home/components/MessageList/turn-artifacts';

const file = { kind: 'workspace' as const, name: '报告', path: '/report.md', turnId: 'turn' };
const summary = { conversationId: 'chat', turnId: 'turn', artifacts: [file] };

it('重载轮次摘要时仅保留去重的正式登记文件，不传递授权或文件临时标识', () => {
    const restored = JSON.parse(
        JSON.stringify({
            ...summary,
            artifacts: [
                file,
                { ...file, fileId: 'old', approved: true },
                { kind: 'attachment', attachmentId: 'a', name: '附件' }
            ]
        })
    );
    expect(registeredFiles(restored, 'chat', 'turn')).toEqual([file]);
});
it('缺失登记摘要、跨会话、跨轮次及异常引用均不显示成果卡', () => {
    expect(registeredFiles(undefined, 'chat', 'turn')).toEqual([]);
    expect(registeredFiles(summary, 'other', 'turn')).toEqual([]);
    expect(registeredFiles(summary, 'chat', 'other')).toEqual([]);
    expect(
        registeredFiles(
            {
                ...summary,
                artifacts: [
                    { ...file, turnId: 'other' },
                    { ...file, path: '' },
                    { ...file, name: ' ' }
                ]
            },
            'chat',
            'turn'
        )
    ).toEqual([]);
});
