// @vitest-environment happy-dom
import { act, createElement, useImperativeHandle } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { ChatTranscript } from '@/pages/home/components/ChatTranscript';
import { MessageNavigator } from '@/pages/home/components/ChatTranscript/MessageNavigator';
import { SearchBar } from '@/pages/home/components/ChatTranscript/SearchBar';
import { useTranscriptScroll } from '@/pages/home/components/ChatTranscript/useTranscriptScroll';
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
    expect(jump.mock.calls).toEqual([['a', '']]);
    if (hasUser) {
        click('下一个问题');
        expect(jump).toHaveBeenLastCalledWith('u', '');
        click('跳到开头');
        expect(jump).toHaveBeenLastCalledWith('a', '');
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

it('导航按可见刻度计数，满十个刻度才每五格标记一次', () => {
    const rows = Array.from({ length: 30 }, (_, i) => ({ id: String(i), role: 'user' as const, parts: [] }));
    const render = (height: number) => {
        act(() =>
            root.render(
                createElement(MessageNavigator, {
                    height,
                    prompts: rows.map((_, i) => i),
                    messages: rows,
                    current: 2,
                    jump: vi.fn()
                })
            )
        );
        return Array.from(host.querySelectorAll('.tick'), (tick, i) =>
            tick.classList.contains('tick-major') ? i + 1 : 0
        ).filter(Boolean);
    };
    expect(render(223)).toEqual([]);
    expect(render(224)).toEqual([5, 10]);
});

it('合并刻度内可直接选择任一提问，跳转后收起列表', () => {
    const jump = vi.fn();
    const rows = Array.from({ length: 9 }, (_, i) => ({
        id: String(i),
        role: 'user' as const,
        parts: [{ type: 'text' as const, text: '问题' + i }]
    }));
    act(() =>
        root.render(
            createElement(MessageNavigator, {
                height: 140,
                prompts: rows.map((_, i) => i),
                messages: rows,
                current: 4,
                jump
            })
        )
    );
    const ticks = host.querySelectorAll<HTMLButtonElement>('.tick');
    expect(ticks).toHaveLength(3);
    expect(ticks[1].getAttribute('aria-current')).toBe('location');
    act(() => ticks[1].click());
    const buttons = host.querySelectorAll<HTMLButtonElement>('.prompt-preview button');
    expect(buttons).toHaveLength(3);
    act(() => buttons[2].click());
    expect(jump).toHaveBeenCalledWith('5');
    expect(host.querySelector('.prompt-preview')).toBeNull();
});

it('末行增高仅在跟随时追底，键盘翻页暂停，End 恢复，卸载解除观察', () => {
    vi.useFakeTimers();
    const observers = new Set<() => void>();
    vi.stubGlobal(
        'ResizeObserver',
        class {
            private readonly callback: () => void;
            constructor(callback: () => void) {
                this.callback = callback;
            }
            observe() {
                observers.add(this.callback);
            }
            disconnect() {
                observers.delete(this.callback);
            }
        }
    );
    const scrollTo = vi.fn();
    function Harness() {
        const { host: region, listRef } = useTranscriptScroll('scroll-test', messages, true);
        useImperativeHandle(listRef, () => ({ scrollTo }), []);
        return createElement(
            'div',
            { ref: region },
            createElement(
                'div',
                { className: 'message-list' },
                createElement('div', { className: 'test-holder' }, createElement('div'))
            )
        );
    }
    act(() => root.render(createElement(Harness)));
    const region = host.firstElementChild as HTMLElement;
    const viewport = host.querySelector<HTMLElement>('.test-holder')!;
    Object.defineProperty(region, 'clientHeight', { value: 500 });
    Object.defineProperty(viewport, 'clientHeight', { value: 500 });
    let height = 1500;
    Object.defineProperty(viewport, 'scrollHeight', { get: () => height });
    const resize = () =>
        act(() => {
            observers.forEach((cb) => cb());
            vi.advanceTimersByTime(32);
        });
    resize();
    resize();
    expect(scrollTo).toHaveBeenLastCalledWith(1000);
    viewport.scrollTop = 1000;
    act(() => {
        region.dispatchEvent(new KeyboardEvent('keydown', { key: 'PageUp' }));
    });
    expect(scrollTo).toHaveBeenLastCalledWith(550);
    height += 1600;
    scrollTo.mockClear();
    resize();
    expect(scrollTo).not.toHaveBeenCalled();
    act(() => {
        region.dispatchEvent(new KeyboardEvent('keydown', { key: 'End' }));
    });
    expect(scrollTo).toHaveBeenLastCalledWith({ key: 'a', align: 'bottom' });
    resize();
    expect(scrollTo).toHaveBeenLastCalledWith(2600);
    act(() => root.render(null));
    expect(observers.size).toBe(0);
});
