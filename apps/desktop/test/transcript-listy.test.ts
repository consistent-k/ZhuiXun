// @vitest-environment happy-dom
import type { UIMessage } from 'ai';
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, expect, it, vi } from 'vitest';

import { useTranscriptScroll } from '@/pages/home/components/ChatTranscript/useTranscriptScroll';
import { MessageList } from '@/pages/home/components/MessageList';

const rows: UIMessage[] = Array.from({ length: 100 }, (_, i) => ({
    id: 'm' + i,
    role: i % 2 ? 'assistant' : 'user',
    parts: [{ type: 'text', text: '示例' + i }]
}));
vi.mock('@/pages/home/components/chat-context', () => ({
    useChatMessages: () => rows,
    useChatRun: () => ({ loading: false, error: null, pendingInteractionCount: 0 })
}));
vi.mock('@/pages/home/components/MessageItem', () => ({
    MessageRow: ({ message }: { message: UIMessage }) => createElement('span', null, '示例' + message.id)
}));
vi.mock('@/pages/home/components/CompactionDivider', () => ({ CompactionDivider: () => null }));
vi.mock('@/stores', () => ({ useChatStore: vi.fn() }));
vi.mock('@/stores/composerDraftStore', () => ({ useComposerDraftStore: vi.fn() }));
vi.mock('@/pages/home/components/MessageList/styles', () => ({
    default: () => ({ styles: '', cx: (name: string) => name })
}));

afterEach(() => {
    vi.restoreAllMocks();
    Reflect.deleteProperty(HTMLElement.prototype, 'offsetParent');
    vi.unstubAllGlobals();
    vi.useRealTimers();
});

it('真实 Listy 接入滚动观察，查找命中随虚拟行卸载和重挂恢复', async () => {
    vi.useFakeTimers();
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    const marks = new Map<string, Set<Range>>();
    vi.stubGlobal('Highlight', Set);
    vi.stubGlobal('CSS', Object.assign(Object.create(CSS), { highlights: marks }));
    const resize = new Set<() => void>();
    vi.stubGlobal(
        'ResizeObserver',
        class {
            private cb: () => void;
            constructor(cb: (entries: ResizeObserverEntry[]) => void) {
                this.cb = () => cb([]);
            }
            observe() {
                resize.add(this.cb);
            }
            disconnect() {
                resize.delete(this.cb);
            }
            unobserve() {}
        }
    );
    Object.defineProperty(HTMLElement.prototype, 'offsetParent', {
        configurable: true,
        get() {
            return this.parentElement;
        }
    });
    vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockReturnValue(46);
    vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(300);
    vi.spyOn(HTMLElement.prototype, 'scrollHeight', 'get').mockReturnValue(4600);
    const container = document.createElement('div');
    document.body.append(container);
    const root = createRoot(container);
    const turns = rows.map((_, i) => Math.floor(i / 2));
    const prompts = rows.flatMap((_, i) => (i % 2 ? [] : [i]));
    function Test() {
        const { host, height, listRef, overflow } = useTranscriptScroll('real', rows, true);
        return createElement(
            'div',
            { ref: host, 'data-overflow': overflow },
            createElement(MessageList, {
                height,
                listRef,
                turns,
                prompts,
                location: { id: 'm0', query: '示例' },
                children: null
            })
        );
    }
    try {
        await act(async () => root.render(createElement(Test)));
        act(() => {
            resize.forEach((cb) => cb());
            vi.advanceTimersByTime(32);
        });
        expect(container.querySelector('[data-overflow=true]')).toBeTruthy();
        const viewport = container.querySelector<HTMLElement>('.message-list')!.firstElementChild as HTMLElement;
        expect(viewport.scrollTop).toBeGreaterThan(0);
        const move = (top: number) =>
            act(() => {
                viewport.scrollTop = top;
                viewport.dispatchEvent(new Event('scroll'));
            });
        move(0);
        const first = container.querySelector('[data-row-id=m0]')!;
        expect(first).toBeTruthy();
        move(3000);
        expect(first.isConnected).toBe(false);
        expect(marks.has('chat-result')).toBe(false);
        move(0);
        const hit = container.querySelector('.search-hit[data-row-id=m0]');
        expect(hit).toBeTruthy();
        const range = Array.from(marks.get('chat-result')!)[0];
        expect(hit?.contains(range.startContainer)).toBe(true);
        expect(range.toString()).toBe('示例');
    } finally {
        act(() => root.unmount());
        container.remove();
        expect(marks.has('chat-result')).toBe(false);
    }
});
