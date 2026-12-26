import { expect, it } from 'vitest';

import { delegationSummary } from '@/pages/home/components/activity/delegation';
import { processRanges, buildTimeline } from '@/pages/home/components/activity/model';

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

it('清单按回复使用最新快照，保留阻塞记录和批量更新的部分失败', () => {
    const create = {
        type: 'tool-TaskCreate' as const,
        toolCallId: 'a',
        state: 'output-available' as const,
        input: {},
        output: { ok: true, tasks: [{ id: '1', status: 'pending' }] }
    };
    const update = { ...create, type: 'tool-TaskUpdate' as const, toolCallId: 'b' };
    const timeline = buildTimeline([
        create,
        { ...update, output: { ok: false, message: '依赖未完成' } },
        {
            ...update,
            toolCallId: 'c',
            output: {
                ok: true,
                tasks: [{ id: '1', status: 'completed' }],
                failed: [{ taskId: '2', message: '任务不存在' }]
            }
        }
    ]);
    expect(timeline).toMatchObject([
        { kind: 'task', key: 'a', part: { output: { tasks: [{ status: 'completed' }] } } },
        { kind: 'task', part: { output: { message: '依赖未完成' } } },
        { kind: 'task', part: { output: { message: '任务不存在' } } }
    ]);
    expect(create.output.tasks[0].status).toBe('pending');
});
it('连续的历史思考合并展示，流式思考、正文和工具调用保持独立', () => {
    const thought = { type: 'reasoning' as const, text: '记录', state: 'done' as const };
    const nodes = buildTimeline([
        thought,
        { type: 'step-start' },
        thought,
        { ...thought, state: 'streaming' },
        { type: 'text', text: '回答' },
        thought,
        { type: 'tool-Read', toolCallId: 'a', input: {}, state: 'output-available', output: {} },
        thought
    ]);
    expect(nodes.map((n) => n.kind)).toEqual(['reasoning', 'reasoning', 'text', 'reasoning', 'work', 'reasoning']);
    expect(nodes[0]).toMatchObject({ count: 2, part: { text: '记录\n\n---\n\n记录' } });
    expect(thought.text).toBe('记录');
});

it('收起碎片过程但保留报告和最终答复，摘要标出异常', () => {
    const nodes = buildTimeline([
        ...[1, 2, 3].flatMap((i) => [
            { type: 'text' as const, text: '准备查询\n' },
            {
                type: 'tool-Bash' as const,
                toolCallId: String(i),
                state: 'output-available' as const,
                input: {},
                output: { exitCode: i === 2 ? 1 : 0 }
            }
        ]),
        { type: 'text', text: '# 报告' },
        { type: 'text', text: '结论' }
    ]);
    expect([...processRanges(nodes)]).toEqual([[0, { end: 6, count: 3, issues: 1 }]]);
    expect(delegationSummary({}, { successfulTools: ['Read'] }).secondary).toContain('Read');
    expect(delegationSummary({}, { successfulTools: [], allowedTools: [] }).secondary).toContain('仅分析材料');
});
