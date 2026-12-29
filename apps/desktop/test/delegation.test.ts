import type { AgentProgressEvent } from '@zhuixun/shared';
import { expect, it } from 'vitest';

import { delegationSummary } from '@/pages/home/components/activity/delegation';
import {
    transcriptSegments,
    buildTimeline,
    replyText,
    summarizeWork,
    activityLabel
} from '@/pages/home/components/activity/model';
import { panelPhase, useAgentProgressStore } from '@/stores/agentProgressStore';

it('按动态名称展示子任务，不为旧记录补造 Token 用量', () => {
    expect(delegationSummary({}, {})).toEqual({ kindLabel: '子任务 · 助手', secondary: undefined });
    expect(delegationSummary({ name: '撰稿' }, {}).kindLabel).toContain('撰稿');
    expect(delegationSummary({}, { agentName: '复核', steps: 2, tokens: 1234 })).toEqual({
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
            { type: 'tool-wait_agent', toolCallId: 'test', state: 'output-available', input: {}, output }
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
            { type: 'text' as const, text: '准备查询\n', providerMetadata: { openai: { phase: 'commentary' } } },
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
    const segments = transcriptSegments(nodes);
    expect(segments.map((s) => s.kind)).toEqual(['activity', 'text', 'text']);
    const group = segments[0];
    if (group.kind !== 'activity') throw Error('缺少过程');
    expect(group.steps).toHaveLength(6);
    expect(summarizeWork(group.items).warningCount).toBe(1);
    expect(replyText(nodes)).toBe('# 报告\n\n结论');
    expect(delegationSummary({}, { successfulTools: ['Read'] }).secondary).toContain('Read');
    expect(delegationSummary({}, { successfulTools: [], allowedTools: [] }).secondary).toContain('仅分析材料');
});

const read = (id: string, path: string) => ({
    type: 'tool-Read' as const,
    toolCallId: id,
    state: 'output-available' as const,
    input: { path },
    output: {}
});
it('读取按路径去重，失败与缺少路径时不声称已读成功', () => {
    const label = (...parts: NonNullable<Parameters<typeof buildTimeline>[0]>) => {
        const [node] = buildTimeline(parts);
        if (node.kind !== 'work') throw Error();
        return activityLabel(node.items, summarizeWork(node.items));
    };
    expect(label(read('a', 'x/a.md'), read('b', 'x/a.md'))).toBe('已读取 a.md');
    expect(label(read('a', 'x/a.md'), read('b', 'y/a.md'))).toBe('已读取 2 个文件');
    expect(label(read('a', ''))).toBe('读取 1 次');
    expect(label({ ...read('a', 'x'), output: { ok: false } })).toBe('读取 1 次');
});
it('没有阶段标记的短结论、阶段性答复和附件不折叠，流式追加保留过程标识', () => {
    const note = { type: 'text' as const, text: '正在读取', providerMetadata: { openai: { phase: 'commentary' } } };
    const legacy = { type: 'text' as const, text: '不建议发布' };
    const partial = {
        type: 'text' as const,
        text: '核对完成',
        providerMetadata: { openai: { phase: 'partial_answer' } }
    };
    const nodes = buildTimeline([
        note,
        read('a', 'a'),
        note,
        read('b', 'b'),
        legacy,
        read('c', 'c'),
        partial,
        { type: 'file', mediaType: 'text/plain', url: 'file' }
    ]);
    const segments = transcriptSegments(nodes);
    expect(segments.map((s) => s.kind)).toEqual(['activity', 'text', 'activity', 'text', 'file']);
    expect(segments[0].key).toBe(transcriptSegments(nodes.slice(0, 2))[0].key);
    expect(replyText(nodes)).toBe('不建议发布\n\n核对完成');
    expect(replyText(buildTimeline([note]))).toBe('正在读取');
});

const step = { type: 'step-start' as const };
const thoughtPart = { type: 'reasoning' as const, state: 'done' as const, text: '分析' };
const plain = (text: string) => ({ type: 'text' as const, text });

it('无阶段标记时，工具前后的长短正文均可见且可复制', () => {
    const report = '我来整理结果。' + '内容'.repeat(100);
    const nodes = buildTimeline([
        step,
        thoughtPart,
        plain('我先看看文件'),
        read('a', 'a'),
        step,
        thoughtPart,
        plain('改用备用数据源。'),
        read('b', 'b'),
        step,
        thoughtPart,
        plain(report),
        read('c', 'c'),
        step,
        thoughtPart,
        plain('完成')
    ]);
    const segments = transcriptSegments(nodes);
    const expected = ['我先看看文件', '改用备用数据源。', report, '完成'];
    expect(segments.filter((node) => node.kind === 'text').map((node) => node.part.text)).toEqual(expected);
    expect(segments.map((node) => node.kind)).toEqual([
        'reasoning',
        'text',
        'activity',
        'text',
        'activity',
        'text',
        'activity',
        'text'
    ]);
    expect(replyText(nodes)).toBe(expected.join('\n\n'));
});

it('保留跨步骤短句、无步骤记录、明确答案、结构化正文和仍在生成的思考', () => {
    const note = plain('我先核实');
    for (const parts of [
        [note, read('a', 'a')],
        [step, note, step, read('a', 'a')],
        [step, plain('字'.repeat(121)), read('a', 'a')],
        [step, { ...note, state: 'streaming' as const }, read('a', 'a')],
        [step, plain('我先核实\n- 清单'), read('a', 'a')],
        [step, { ...note, providerMetadata: { openai: { phase: 'final_answer' } } }, read('a', 'a')]
    ])
        expect(transcriptSegments(buildTimeline(parts))[0].kind).toBe('text');
    const nodes = buildTimeline([step, note, read('a', 'a'), step, { ...thoughtPart, state: 'streaming' }]);
    expect(transcriptSegments(nodes).map((s) => s.kind)).toEqual(['text', 'activity', 'reasoning']);
    expect(replyText(nodes)).toBe(note.text);
});

it('无标记的短结论不能因同一步有后续工具被隐藏', () => {
    for (const text of ['备用方案', '不建议发布', '字'.repeat(120)]) {
        const nodes = buildTimeline([step, plain(text), thoughtPart, read('a', 'a'), plain('我先核实')]);
        expect(transcriptSegments(nodes).map((node) => node.kind)).toEqual(['text', 'activity', 'text']);
        expect(replyText(nodes)).toBe(text + '\n\n我先核实');
    }
});

it('提问及其说明不随前后工具折叠', () => {
    const nodes = buildTimeline([
        step,
        read('a', 'a'),
        plain('请选择主题'),
        { type: 'tool-askUserQuestion', state: 'input-available', toolCallId: 'q', input: {} },
        read('b', 'b')
    ]);
    expect(transcriptSegments(nodes).map((node) => node.kind)).toEqual(['activity', 'text', 'question', 'activity']);
});

it('进度按会话隔离，回放不重复，续聊后旧运行的终态不能覆盖新运行', () => {
    const { receive, clear } = useAgentProgressStore.getState();
    const rows = (id: string) => useAgentProgressStore.getState().sessions.get(id);
    const row: AgentProgressEvent = {
        agentId: 'a',
        id: '1',
        name: '核对',
        description: '核对文档',
        createdAt: 1,
        state: 'queued',
        steps: 0
    };
    receive('s', row);
    receive('other', row);
    receive('s', row);
    receive('s', { ...row, state: 'running', lastTool: 'Read' });
    expect(rows('s')).toMatchObject([{ state: 'running', lastTool: 'Read' }]);
    receive('s', { ...row, id: '2' });
    receive('s', { ...row, state: 'completed' });
    expect(rows('s')).toEqual([{ ...row, id: '2' }]);
    clear('s');
    expect(rows('s')).toBeUndefined();
    expect(rows('other')).toEqual([row]);
    clear('other');
});

it.each([
    ['wait_agent', { ok: true, pending: true }, 'success'],
    [
        'wait_agent',
        {
            results: [
                { ok: true, result: 'ok' },
                { ok: true, result: 'ok' }
            ]
        },
        'success'
    ],
    ['wait_agent', { results: [{ ok: true, result: '  ' }] }, 'warning'],
    ['wait_agent', { results: [{ ok: true }] }, 'warning'],
    ['wait_agent', { ok: true, result: '已领取', results: [{ ok: true }, { ok: false, error: '失败' }] }, 'warning'],
    ['spawn_agent', { accepted: 1, results: [{ ok: true }, { ok: false }] }, 'warning'],
    ['spawn_agent', { accepted: {}, results: [null] }, 'warning']
] as const)('委派批次按实际结果判定 %s %j', (toolName, output, status) => {
    expect(
        buildTimeline([
            { type: 'dynamic-tool', toolName, toolCallId: 't', state: 'output-available', input: {}, output }
        ])[0]
    ).toMatchObject({ items: [{ status }] });
});

it('新运行可从任意首帧恢复，旧事件和终态回退无效', () => {
    const { receive, clear } = useAgentProgressStore.getState();
    const current = () => useAgentProgressStore.getState().sessions.get('replay')?.[0];
    const row: AgentProgressEvent = {
        id: 'old',
        agentId: 'a',
        name: '分析',
        description: '材料',
        createdAt: 1,
        state: 'completed',
        steps: 1,
        endedAt: 2
    };
    receive('replay', row);
    receive('replay', { ...row, id: 'next', state: 'running', createdAt: 3, endedAt: undefined });
    expect(current()?.id).toBe('next');
    receive('replay', { ...row, id: 'last', createdAt: 4, endedAt: 5 });
    receive('replay', { ...row, id: 'last', state: 'running', createdAt: 4, endedAt: undefined });
    receive('replay', { ...row, state: 'queued' });
    expect(current()).toMatchObject({ id: 'last', state: 'completed' });
    clear('replay');
});

it('面板运行中展开，终态收起，允许重开，新运行及应用阶段恢复展开', () => {
    const row = {
        id: 'r',
        agentId: 'a',
        name: 'a',
        description: 'd',
        steps: 0,
        createdAt: 1,
        state: 'running' as const
    };
    expect(panelPhase([row]).expanded).toBe(true);
    const complete = { ...row, state: 'completed' as const };
    const phase = panelPhase([complete]);
    expect(phase.expanded).toBe(false);
    expect(panelPhase([complete], { key: phase.key, open: true }).expanded).toBe(true);
    expect(panelPhase([complete, { ...row, id: 's', state: 'queued' }], { key: phase.key, open: false }).expanded).toBe(
        true
    );
    expect(panelPhase([{ ...row, state: 'applying' }]).active).toBe(true);
});

it('畸形进度帧不能污染正常序号，单会话限 32 行', () => {
    const { receive, clear } = useAgentProgressStore.getState();
    const row = {
        id: 'id',
        agentId: 'a',
        state: 'running',
        steps: 1,
        seq: 1,
        createdAt: 10,
        name: '校对',
        description: '核对'
    };
    const rows = () => useAgentProgressStore.getState().sessions.get('bounds');
    for (const bad of [
        { steps: -1 },
        { steps: 99999 },
        { seq: Number.MAX_SAFE_INTEGER },
        { seq: 0 },
        { createdAt: Number.MAX_SAFE_INTEGER },
        { endedAt: 2 },
        { name: '  ' },
        { description: '' },
        { result: 'a'.repeat(100000) }
    ]) {
        receive('bounds', { ...row, state: 'completed', ...bad });
        expect(rows()).toBeUndefined();
    }
    receive('bounds', row);
    expect(rows()).toEqual([row]);
    for (let i = 0; i < 40; i++) receive('bounds', { ...row, id: String(i), agentId: String(i) });
    expect(rows()).toHaveLength(32);
    clear('bounds');
});
