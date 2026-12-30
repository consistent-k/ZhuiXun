// @vitest-environment happy-dom
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { ChatTranscript } from '@/pages/home/components/ChatTranscript';
import { SearchBar } from '@/pages/home/components/ChatTranscript/SearchBar';
import { useMarkdownBlocks } from '@/pages/home/components/StreamingMarkdown/useMarkdownBlocks';

const run = { loading: true, pendingInteractionCount: 0, isCompacting: false, retrying: false };
const messages = [{ id: 'a', role: 'assistant' as const, parts: [{ type: 'text' as const, text: '开场' }] }];
vi.mock('@/pages/home/components/chat-context', () => ({
    useChatMessages: () => messages,
    useChatRun: () => run,
    useChatActions: () => ({ stop: vi.fn() })
}));
vi.mock('@/pages/home/components/MessageList', () => ({ MessageList: () => null }));
vi.mock('@/pages/home/components/ChatTranscript/styles', () => ({ default: () => ({ styles: '', cx: () => '' }) }));
vi.mock('@/hooks/useReducedMotion', () => ({ useReducedMotion: () => true }));
vi.mock('@/stores/workspacePanelStore', () => ({ useWorkspacePanelStore: () => undefined }));
vi.mock('use-stick-to-bottom', () => ({
    useStickToBottom: () => ({
        isAtBottom: true,
        scrollToBottom: vi.fn(),
        stopScroll: vi.fn(),
        scrollRef: { current: null }
    })
}));
vi.mock('antd', () => ({
    Button: ({ onClick, children, 'aria-label': label }: React.ComponentProps<'button'>) =>
        createElement('button', { onClick, 'aria-label': label }, children),
    Input: () => null
}));

let host: HTMLDivElement;
let root: Root;
beforeEach(() => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    host = document.createElement('div');
    root = createRoot(host);
});
afterEach(() => {
    act(() => root.unmount());
    vi.useRealTimers();
    vi.unstubAllGlobals();
});
it.each([true, false])('首条是助手、后续有用户问题=%s，跳到开头不受问题导航覆盖', (hasUser) => {
    const jump = vi.fn();
    const rows = hasUser ? [...messages, { id: 'u', role: 'user' as const, parts: [] }] : messages;
    act(() =>
        root.render(
            createElement(SearchBar, {
                messages: rows,
                jump,
                close: vi.fn(),
                initial: { query: '开场', messageId: 'a' }
            })
        )
    );
    jump.mockClear();
    const click = (label: string) =>
        act(() => host.querySelector<HTMLButtonElement>(`[aria-label="${label}"]`)!.click());
    click('跳到开头');
    expect(jump.mock.calls).toEqual([[0, '']]);
    if (hasUser) {
        click('下一个问题');
        expect(jump).toHaveBeenLastCalledWith(1, '');
        click('跳到开头');
        expect(jump).toHaveBeenLastCalledWith(0, '');
    }
});

it.each([
    { pendingInteractionCount: 1 },
    { pendingInteractionCount: 1, loading: false },
    { isCompacting: true },
    { retrying: true }
])('同轮中途 %j 保留计时及停止按钮，新轮重计', (state) => {
    vi.useFakeTimers();
    const render = (changes: Partial<typeof run> = {}) => {
        Object.assign(
            run,
            { loading: true, pendingInteractionCount: 0, isCompacting: false, retrying: false },
            changes
        );
        act(() => root.render(createElement(ChatTranscript, { closeSearch: vi.fn() })));
    };
    render();
    act(() => {
        vi.advanceTimersByTime(28000);
    });
    expect(host.textContent).toContain('0:28');
    render(state);
    expect(host.querySelector('[role=timer]')).toBeNull();
    act(() => {
        vi.advanceTimersByTime(4000);
    });
    render();
    expect(host.textContent).toContain('0:32');
    expect(host.textContent).toContain('停止生成');
    render({ loading: false });
    render();
    expect(host.textContent).toContain('0:00');
    expect(host.textContent).not.toContain('停止生成');
});

it('历史正文整段渲染，进入流式后保留分块和已结束段落的节点', () => {
    function Body({ streaming }: { streaming: boolean }) {
        const blocks = useMarkdownBlocks('第一段\n\n第二段', streaming);
        return blocks.map(({ key, raw }) => createElement('article', { key }, raw));
    }
    const render = (streaming: boolean) => act(() => root.render(createElement(Body, { streaming })));
    render(false);
    expect(host.children).toHaveLength(1);
    expect(host.textContent).toBe('第一段\n\n第二段');
    render(true);
    expect(host.children).toHaveLength(2);
    const tail = host.lastElementChild;
    render(false);
    expect(host.lastElementChild).toBe(tail);
});
