// @vitest-environment happy-dom
import { createElement, act } from 'react';
import { createRoot } from 'react-dom/client';
import { it, expect, vi } from 'vitest';

import { useSessionEvents } from '@/hooks/useSessionEvents';
import { chatRegistry } from '@/stores/chatRegistry';
import { useChatStore } from '@/stores/chatStore';
import { useSessionRuntimeStore } from '@/stores/sessionRuntimeStore';

const api = vi.hoisted(() => ({
    fetchJobsApi: vi.fn(),
    fetchGoalApi: vi.fn(),
    fetchConversationsApi: vi.fn(),
    fetchConversationApi: vi.fn()
}));
vi.mock('@/services', async () => ({ ...(await import('@/services/session')), ...api }));
vi.mock('@/utils/request', () => ({
    default: {},
    API_BASE_URL: 'http://mock.invalid',
    authHeaders: () => ({ token: 'test' })
}));
vi.mock('@/stores/appConfigStore', () => ({ useAppConfigStore: { getState: () => ({}) } }));
vi.mock('@/stores/projectStore', () => ({ useProjectStore: { getState: () => ({}) } }));

it('鉴权事件流重连后补拉列表、当前历史和已知目标，首次连接不重复读取', async () => {
    vi.useFakeTimers();
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    const stream = new TransformStream();
    const fetch = vi
        .fn()
        .mockResolvedValueOnce(new Response(stream.readable))
        .mockResolvedValueOnce(new Response(new TransformStream().readable));
    vi.stubGlobal('fetch', fetch);
    api.fetchJobsApi.mockResolvedValue({ code: 0, data: [] });
    api.fetchGoalApi.mockResolvedValue({ code: 0, data: null });
    const rows = ['a', 'b'].map((id) => ({ id, title: id, createdAt: 1, updatedAt: 1 }));
    useChatStore.setState({ conversations: rows, currentConversationId: 'a', listLoaded: true });
    const store = useChatStore.getState();
    api.fetchConversationApi.mockImplementation(async (id: string) => ({ code: 0, data: { id, messages: [] } }));
    for (const row of rows) {
        await store.loadMessages(row.id);
        chatRegistry.acquire(row.id);
    }
    useSessionRuntimeStore.getState().setGoal({
        sessionId: 'b',
        goal: 'g',
        status: 'running',
        createdAt: 1,
        rounds: [],
        roundsStarted: 1,
        maxRounds: 5,
        executionId: 'x',
        revision: 1
    });
    const root = createRoot(document.createElement('div'));
    function Probe() {
        useSessionEvents(() => {}, store.refreshList, chatRegistry.reloadConversation);
        return null;
    }
    try {
        await act(async () => root.render(createElement(Probe)));
        expect(api.fetchJobsApi).toHaveBeenCalledOnce();
        expect(api.fetchConversationsApi).not.toHaveBeenCalled();
        await stream.writable.close();
        api.fetchConversationsApi.mockResolvedValue({ code: 0, data: rows.map((r) => ({ ...r, updatedAt: 2 })) });
        api.fetchConversationApi.mockResolvedValue({
            code: 0,
            data: { id: 'a', messages: [{ id: 'new', role: 'assistant', content: 'reply' }] }
        });
        await vi.advanceTimersByTimeAsync(3000);
        expect(fetch).toHaveBeenCalledTimes(2);
        expect(api.fetchConversationsApi).toHaveBeenCalledOnce();
        expect(useChatStore.getState().messagesById.b).toBeUndefined();
        expect(chatRegistry.acquire('a').messages[0]?.id).toBe('new');
        expect(useSessionRuntimeStore.getState().goals.b).toBeUndefined();
        expect(api.fetchGoalApi.mock.calls.map(([id]) => id).sort()).toEqual(['a', 'b']);
    } finally {
        await act(async () => root.unmount());
        vi.useRealTimers();
        vi.unstubAllGlobals();
    }
});
