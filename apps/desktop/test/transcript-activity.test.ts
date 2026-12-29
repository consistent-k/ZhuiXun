// @vitest-environment happy-dom
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { ActivityGroup } from '@/pages/home/components/activity/ActivityGroup';
import { buildTimeline, transcriptSegments, type ToolItem } from '@/pages/home/components/activity/model';
import { WebFetchBody } from '@/pages/home/components/activity/presenters/bodies/WebFetchBody';
import { ChatScrollContext } from '@/pages/home/components/chat-scroll-context';

const pending = new Set<string>();
vi.mock('@/hooks/useReducedMotion', () => ({ useReducedMotion: () => true }));
vi.mock('@/pages/home/components/chat-context', () => ({ usePendingApprovalIds: () => pending }));
vi.mock('@/pages/home/components/activity/ActivityGroup/styles', () => ({
    default: () => ({ styles: '', cx: (...names: string[]) => names.filter(Boolean).join(' ') })
}));
vi.mock('@/pages/home/components/StreamingMarkdown', () => ({
    StreamingMarkdown: ({ text }: { text: string }) => text
}));
vi.mock('@/pages/home/components/activity/TimelineToolItem', () => ({
    TimelineToolItem: ({ item }: { item: ToolItem }) =>
        createElement('span', { 'data-step': item.toolCallId }, item.toolName)
}));

const read = (id: string) => ({
    type: 'tool-Read' as const,
    toolCallId: id,
    state: 'output-available' as const,
    input: { path: id },
    output: {}
});
const note = { type: 'text' as const, text: '正在核对明细', providerMetadata: { openai: { phase: 'commentary' } } };
const stopScroll = vi.fn();
const host = document.createElement('div');
let root: ReturnType<typeof createRoot>;
beforeEach(() => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    root = createRoot(host);
});
afterEach(() => {
    act(() => root.unmount());
    vi.unstubAllGlobals();
    pending.clear();
    stopScroll.mockClear();
});
function render(parts: NonNullable<Parameters<typeof buildTimeline>[0]>, streaming = false, searchTerm?: string) {
    const [group, ...rest] = transcriptSegments(buildTimeline(parts));
    if (group.kind !== 'activity') throw Error('未找到过程');
    act(() =>
        root.render(
            createElement(
                ChatScrollContext.Provider,
                { value: { stopScroll } },
                createElement(ActivityGroup, {
                    key: group.key,
                    items: group.items,
                    steps: group.steps,
                    streaming,
                    searchTerm,
                    showProgress: !rest.length
                })
            )
        )
    );
}
const toggle = () => act(() => host.querySelector('button')!.click());
it('执行中展开后追加步骤、最终答复和流结束均不收起，手动收起解除跟随', () => {
    render([note, read('a')], true);
    expect(host.textContent).toContain(note.text);
    expect(host.querySelector('[data-step]')).toBeNull();
    toggle();
    render([note, read('a'), read('b')], true);
    expect(host.querySelectorAll('[data-step]')).toHaveLength(2);
    render([note, read('a'), read('b'), { type: 'text', text: '最终答复' }]);
    expect(host.querySelectorAll('[data-step]')).toHaveLength(2);
    toggle();
    expect(stopScroll).toHaveBeenCalledTimes(2);
    expect(host.textContent).toBe('已读取 2 个文件');
});
it('搜索只临时展开匹配的说明，清空搜索后恢复手动展开偏好', () => {
    const parts = [note, read('a'), { type: 'text' as const, text: '最终答复' }];
    render(parts, false, '核对');
    expect(host.textContent).toContain(note.text);
    render(parts);
    expect(host.textContent).not.toContain(note.text);
    toggle();
    render(parts, false, '核对');
    render(parts);
    expect(host.textContent).toContain(note.text);
});
it('收起时仅暴露本轮待审批入口，审批结束后不展开其它记录', () => {
    pending.add('confirm');
    render([
        read('a'),
        {
            type: 'tool-Bash',
            input: { command: 'echo ok' },
            state: 'approval-requested',
            toolCallId: 'b',
            approval: { id: 'confirm' }
        }
    ]);
    expect(host.querySelectorAll('[data-step]')).toHaveLength(1);
    expect(host.textContent).toContain('1 项待确认');
    pending.clear();
    render([
        read('a'),
        {
            type: 'tool-Bash',
            input: { command: 'echo ok' },
            state: 'output-denied',
            toolCallId: 'b',
            approval: { id: 'confirm', approved: false }
        }
    ]);
    expect(host.querySelector('[data-step]')).toBeNull();
    expect(host.textContent).toContain('已拒绝 1');
});

it('明确标记的进度说明可搜索，收起已结束的工具错误并保留异常数量', () => {
    const parts = [
        { type: 'step-start' as const },
        { type: 'reasoning' as const, text: '分析', state: 'done' as const },
        { ...note, text: '我先读取文件' },
        read('ok'),
        {
            type: 'tool-Read' as const,
            toolCallId: 'failed',
            input: {},
            state: 'output-error' as const,
            errorText: '失败'
        },
        { type: 'text' as const, text: '回答' }
    ];
    render(parts);
    expect(host.querySelector('[data-step="failed"]')).toBeNull();
    expect(host.textContent).toContain('1 项异常');
    expect(host.querySelector('[data-step="ok"]')).toBeNull();
    render(parts, false, '读取文件');
    expect(host.textContent).toContain('我先读取文件');
    expect(host.querySelectorAll('[data-step]')).toHaveLength(2);
    render(parts);
    expect(host.textContent).not.toContain('我先读取文件');
});

const checklist = (status: string) => ({
    type: 'tool-TaskCreate' as const,
    state: 'output-available' as const,
    toolCallId: 'create',
    input: {},
    output: { ok: true, tasks: [{ id: 'a', status, subject: '核实信息', blockedBy: [] }] }
});
it('长报告前只保留一个摘要，展开后显示最新清单、自动放行和异常详情', () => {
    const parts = [
        { ...read('a'), approval: { id: 'auto', approved: true as const, isAutomatic: true } },
        checklist('completed'),
        { ...read('update'), type: 'tool-TaskUpdate' as const, output: { ok: false, message: '更新失败' } },
        read('b'),
        { type: 'reasoning' as const, text: '分析', state: 'done' as const },
        { type: 'text' as const, text: '长报告' }
    ];
    expect(transcriptSegments(buildTimeline(parts)).map((node) => node.kind)).toEqual(['activity', 'text']);
    render(parts);
    expect(host.textContent).toBe('已完成 1 项任务 · 2 次操作 1 项异常');
    toggle();
    expect(host.textContent).toContain('自动放行 1 次');
    expect(host.textContent).toContain('更新失败');
    expect(host.querySelector('.task-list-card-progress')?.textContent).toBe('1/1');
    expect(host.querySelectorAll('[data-step]')).toHaveLength(2);
});
it('执行中和未完成的清单保持可见，结束后收起完成的清单', () => {
    render([checklist('in_progress')]);
    expect(host.querySelector('.task-list-card')).not.toBeNull();
    render([checklist('completed')], true);
    expect(host.querySelector('.task-list-card')).not.toBeNull();
    render([checklist('completed')]);
    expect(host.querySelector('.task-list-card')).toBeNull();
});
it('清单工具审批和没有后续回答的终止错误保持可见', () => {
    pending.add('confirm');
    render([
        {
            type: 'tool-TaskUpdate',
            toolCallId: 'a',
            input: {},
            state: 'approval-requested',
            approval: { id: 'confirm' }
        }
    ]);
    expect(host.textContent).toContain('1 项待确认');
    expect(host.querySelector('[data-step="a"]')).not.toBeNull();
    render([{ type: 'tool-Read', toolCallId: 'b', input: {}, state: 'output-error', errorText: '失败' }]);
    expect(host.querySelector('[data-step="b"]')).not.toBeNull();
});

it('网页工具分别展示阅读结论与原文，搜索结果过滤异常行', () => {
    const show = (toolName: string, output: object) => {
        const item = { toolName, part: { state: 'output-available', output } } as ToolItem;
        act(() => root.render(createElement(WebFetchBody, { item })));
    };
    show('WebFetch', { cached: true, answer: '结论甲', content: '摘录乙', unverified: ['日期'] });
    expect(host.textContent).toContain('已缓存');
    expect(host.textContent).toContain('结论甲');
    expect(host.textContent).toContain('日期');
    expect(host.querySelector('blockquote')?.textContent).toBe('摘录乙');
    show('WebFetch', { content: '', answer: '回答', unverified: ['年份'], fallback: '不可核实' });
    for (const text of ['回答', '年份', '不可核实']) expect(host.textContent).toContain(text);
    show('WebSearch', {
        errors: [{ provider: 'Tavily', error: 'HTTP 401' }],
        results: [null, { providers: ['Brave', 'Exa'], url: 'https://example.com', title: '示例', snippet: '摘要' }]
    });
    expect(host.textContent).toContain('摘要');
    expect(host.textContent).toContain('Brave');
    expect(host.textContent).toContain('HTTP 401');
});

it('审批摘要显示将发送的搜索词', async () => {
    const { assessApproval } = await import('@/pages/home/components/approval/risk');
    expect(assessApproval('WebSearch', { query: '测试词' }).scope).toBe('测试词');
});
