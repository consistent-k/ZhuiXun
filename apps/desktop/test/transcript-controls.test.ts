// @vitest-environment happy-dom
import { act, createElement, useImperativeHandle } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { ChatTranscript } from '@/pages/home/components/ChatTranscript';
import { savePosition } from '@/pages/home/components/ChatTranscript/history';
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
    document.body.append(host);
    root = createRoot(host);
});
afterEach(() => {
    act(() => root.unmount());
    host.remove();
    savePosition('scroll-test');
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

it('矮视口预览有界，能直达中间组末项', () => {
    const rows = Array.from({ length: 5000 }, (_, i) => ({ id: String(i), role: 'user' as const, parts: [] }));
    const jump = vi.fn();
    act(() =>
        root.render(
            createElement(MessageNavigator, {
                height: 140,
                prompts: rows.map((_, i) => i),
                messages: rows,
                current: 0,
                jump
            })
        )
    );
    act(() => host.querySelectorAll<HTMLButtonElement>('.tick')[1].click());
    expect(host.querySelectorAll('.prompt-preview button').length).toBeLessThanOrEqual(14);
    const tail = host.querySelector<HTMLButtonElement>('[aria-label="最后一页"]')!;
    act(() => {
        tail.focus();
        tail.click();
    });
    expect(tail.disabled).toBe(false);
    expect(tail.getAttribute('aria-disabled')).toBe('true');
    expect(document.activeElement).toBe(tail);
    const last = Array.from(host.querySelectorAll<HTMLButtonElement>('.prompt-preview button')).at(-1)!;
    expect(last.textContent).toContain('3333');
    act(() => last.click());
    expect(jump).toHaveBeenCalledWith('3332');
});

function mountScroll(className = 'test-holder') {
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
    let control: ReturnType<typeof useTranscriptScroll>;
    function Harness({ motion }: { motion: boolean }) {
        const scroll = useTranscriptScroll('scroll-test', messages, motion);
        const { host: region, listRef } = scroll;
        useImperativeHandle(
            (value: ReturnType<typeof useTranscriptScroll> | null) => {
                if (value) control = value;
            },
            () => scroll
        );
        useImperativeHandle(listRef, () => ({ scrollTo }), []);
        return createElement(
            'div',
            { ref: region },
            createElement(
                'div',
                { className: 'message-list' },
                createElement(
                    'div',
                    { className },
                    createElement('div', null, createElement('div', { 'data-row-id': 'a', 'data-turn': 0 }))
                )
            )
        );
    }
    const render = (motion = true) => act(() => root.render(createElement(Harness, { motion })));
    render();
    const region = host.firstElementChild as HTMLElement;
    const viewport = host.querySelector<HTMLElement>('.message-list > div')!;
    let size = 500;
    Object.defineProperty(region, 'clientHeight', { get: () => size });
    Object.defineProperty(viewport, 'clientHeight', { get: () => size });
    viewport.querySelector<HTMLElement>('[data-row-id]')!.getBoundingClientRect = () => new DOMRect(0, -30, 100, 300);
    let height = 1500;
    Object.defineProperty(viewport, 'scrollHeight', { get: () => (size ? height : 0) });
    const resize = () =>
        act(() => {
            observers.forEach((cb) => cb());
            vi.advanceTimersByTime(32);
        });
    resize();
    resize();
    const move = (top: number) =>
        act(() => {
            viewport.scrollTop = top;
            viewport.dispatchEvent(new Event('scroll'));
        });
    const wheel = (deltaY: number, target: HTMLElement = viewport, ctrlKey = false) =>
        act(() => {
            // happy-dom 的 WheelEvent 只从初始化参数读取 delta 系列字段。
            const event = new WheelEvent('wheel', { deltaY, bubbles: true, cancelable: true });
            Object.defineProperty(event, 'ctrlKey', { value: ctrlKey });
            target.dispatchEvent(event);
        });
    const grow = (by = 1600) => {
        scrollTo.mockClear();
        height += by;
        resize();
    };
    return {
        scrollTo,
        region,
        viewport,
        render,
        move,
        wheel,
        grow,
        observers,
        resize,
        stop: () => control.stopScroll(),
        setSize: (n: number) => {
            size = n;
            resize();
        }
    };
}

it('末行增高仅在跟随时追底，键盘翻页暂停，End 恢复，卸载解除观察', () => {
    const { scrollTo, viewport, region, grow, observers, resize } = mountScroll();
    expect(scrollTo).toHaveBeenLastCalledWith(1000);
    viewport.scrollTop = 1000;
    act(() => {
        region.dispatchEvent(new KeyboardEvent('keydown', { key: 'PageUp' }));
    });
    expect(scrollTo).toHaveBeenLastCalledWith(550);
    grow();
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

it('定位被钳制到底部仍暂停，主动向下滚回底部后重新跟随', () => {
    const h = mountScroll();
    h.stop();
    h.move(1000);
    h.grow();
    expect(h.scrollTo).not.toHaveBeenCalled();
    h.wheel(1800);
    h.move(2600);
    h.grow();
    expect(h.scrollTo).toHaveBeenLastCalledWith(4200);
});

it('恢复锚点到末尾不会恢复跟随，已在底部时下滚也可主动恢复', () => {
    savePosition('scroll-test', { anchorId: 'a', offset: -30 });
    const h = mountScroll();
    h.move(1000);
    h.grow(50);
    expect(h.scrollTo).not.toHaveBeenCalled();
    h.stop();
    h.move(1050);
    h.wheel(40);
    h.grow();
    expect(h.scrollTo).toHaveBeenLastCalledWith(2650);
});

it.each(['nested', 'ctrl', 'viewport'])('向上滚轮只在对话滚动时解除跟随 %s', (kind) => {
    const h = mountScroll();
    h.move(1000);
    const inner = document.createElement('div');
    h.viewport.firstElementChild!.append(inner);
    inner.style.overflowY = 'auto';
    Object.defineProperty(inner, 'scrollHeight', { value: 400 });
    Object.defineProperty(inner, 'clientHeight', { value: 100 });
    inner.scrollTop = 40;
    h.wheel(-10, kind === 'nested' ? inner : h.viewport, kind === 'ctrl');
    h.grow();
    if (kind === 'viewport') expect(h.scrollTo).not.toHaveBeenCalled();
    else expect(h.scrollTo).toHaveBeenLastCalledWith(2600);
});

it('holder 带附加类时仍连接滚动观察', () => {
    const h = mountScroll('test-holder extra');
    expect(h.scrollTo).toHaveBeenLastCalledWith(1000);
});

it('高度为零前保留最后可见行，恢复不跳底', () => {
    const h = mountScroll();
    h.move(1000);
    h.wheel(-100);
    h.move(900);
    h.setSize(0);
    h.scrollTo.mockClear();
    h.setSize(500);
    expect(h.scrollTo).toHaveBeenCalledWith({ key: 'a', align: 'top', offset: 0 });
});

it('跟随中切换减少动画选项不会重建定位', () => {
    const h = mountScroll();
    h.move(1000);
    h.render(false);
    h.grow(120);
    h.render(true);
    h.grow();
    expect(h.scrollTo).toHaveBeenLastCalledWith(2720);
});

it('延迟挂载 holder 后重试绑定', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const h = mountScroll('pending');
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('Listy'));
    warn.mockRestore();
    await act(async () => {
        h.viewport.className = 'test-holder extra';
        await vi.advanceTimersByTimeAsync(32);
    });
    h.grow();
    expect(h.scrollTo).toHaveBeenLastCalledWith(2600);
});

it.each(['PageDown', 'drag'])('主动翻页或拖动滚动条到底恢复跟随 %s', (kind) => {
    const h = mountScroll();
    h.stop();
    h.move(800);
    if (kind === 'PageDown') h.region.dispatchEvent(new KeyboardEvent('keydown', { key: kind }));
    else {
        const bar = document.createElement('div');
        bar.className = 'test-scrollbar-vertical';
        h.region.append(bar);
        bar.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }));
        window.dispatchEvent(new PointerEvent('pointerup'));
    }
    h.move(1000);
    h.grow();
    expect(h.scrollTo).toHaveBeenLastCalledWith(2600);
});
