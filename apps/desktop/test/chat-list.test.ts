import { beforeEach, expect, it, vi } from 'vitest';

const fetchList = vi.hoisted(() => vi.fn());
vi.mock('@/services', () => ({ fetchConversationsApi: fetchList }));
vi.mock('@/stores/workspacePanelStore', () => ({ useWorkspacePanelStore: {} }));
beforeEach(() => {
    vi.resetModules();
    fetchList.mockReset();
});
const rows = [{ id: 'test', title: '示例', createdAt: 1, updatedAt: 2 }];

it('首次加载失败不激活空草稿，重试后才能判定真实空列表', async () => {
    fetchList.mockResolvedValueOnce({ code: 1 }).mockResolvedValueOnce({ code: 0, data: [] });
    const { useChatStore: store } = await import('@/stores/chatStore');
    const initial = store.getState().hydrate();
    expect(store.getState().hydrate()).toBe(initial);
    expect(store.getState().listStatus).toBe('loading');
    await initial;
    expect(store.getState()).toMatchObject({ listLoaded: false, listStatus: 'error' });
    const retry = store.getState().refreshList();
    expect(store.getState().listStatus).toBe('retrying');
    await retry;
    expect(store.getState()).toMatchObject({ listLoaded: true, listStatus: 'ready', conversations: [] });
});

it('后台刷新失败保留旧列表，恢复后清除错误', async () => {
    fetchList
        .mockResolvedValueOnce({ code: 0, data: rows })
        .mockRejectedValueOnce(new Error('offline'))
        .mockResolvedValueOnce({ code: 0, data: [] });
    const { useChatStore: store } = await import('@/stores/chatStore');
    await store.getState().hydrate();
    await store.getState().refreshList();
    expect(store.getState()).toMatchObject({ listLoaded: true, listStatus: 'error', conversations: rows });
    await store.getState().refreshList();
    expect(store.getState()).toMatchObject({ listLoaded: true, listStatus: 'ready', conversations: [] });
});

it.each([{ code: 1 }, { code: 0, data: [] }])('延迟返回的首次请求不能覆盖新结果 %j', async (stale) => {
    let resolve!: (value: unknown) => void;
    const pending = new Promise<unknown>((done) => {
        resolve = done;
    });
    fetchList.mockReturnValueOnce(pending).mockResolvedValueOnce({ code: 0, data: rows });
    const { useChatStore: store } = await import('@/stores/chatStore');
    const first = store.getState().hydrate();
    await store.getState().refreshList();
    resolve(stale);
    await first;
    expect(store.getState()).toMatchObject({ listLoaded: true, listStatus: 'ready', conversations: rows });
});
