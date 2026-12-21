import { expect, it } from 'vitest';

import { delegationSummary } from '@/pages/home/components/activity/delegation';
import { buildTimeline } from '@/pages/home/components/activity/model';

it('按角色展示子任务，不为旧记录补造 Token 用量', () => {
    expect(delegationSummary({}, {})).toEqual({ kindLabel: '子任务 · 调研', secondary: undefined });
    expect(delegationSummary({ subagent_type: 'writer' }, {}).kindLabel).toContain('撰稿');
    expect(delegationSummary({}, { role: 'reviewer', steps: 2, tokens: 1234 })).toEqual({
        kindLabel: '子任务 · 复核',
        secondary: '2 步 · 1,234 Token'
    });
});

it('旧错误、空结论和预算终止不显示为成功', () => {
    for (const output of [
        { error: 'failed' },
        { result: '' },
        { ok: false, error: '达到步数上限' },
        { result: 'ok' }
    ]) {
        const [node] = buildTimeline([
            { type: 'tool-Task', toolCallId: 'test', state: 'output-available', input: {}, output }
        ]);
        expect(node).toMatchObject({
            kind: 'work',
            items: [{ status: output.result === 'ok' ? 'success' : 'warning' }]
        });
    }
});
