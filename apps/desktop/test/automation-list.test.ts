import { beforeEach, expect, it, vi } from 'vitest';

import type { AutomationView } from '../src/types/automation';

const api = vi.hoisted(() => ({ fetchAutomationsApi: vi.fn() }));
vi.mock('@/services', () => api);
beforeEach(() => {
    vi.resetModules();
    vi.resetAllMocks();
});
function deferred() {
    let resolve!: (data: { code: number; data?: AutomationView[] }) => void;
    let reject!: (error: Error) => void;
    const promise = new Promise<{ code: number; data?: AutomationView[] }>((yes, no) => {
        resolve = yes;
        reject = no;
    });
    return { promise, resolve, reject };
}
const row: AutomationView = {
    id: 'inactive',
    title: 'Inactive',
    prompt: '',
    enabled: false,
    lifecycleStatus: 'active',
    dispatchStatus: 'idle',
    schedule: { kind: 'every', everySeconds: 86400 },
    createdAt: 0,
    updatedAt: 0
};

it('does not let an old filter response replace the current list', async () => {
    const older = deferred();
    const newer = deferred();
    api.fetchAutomationsApi.mockReturnValueOnce(older.promise).mockReturnValueOnce(newer.promise);
    const { useAutomationStore } = await import('../src/stores/automationStore');
    const first = useAutomationStore.getState().setFilter('all');
    const second = useAutomationStore.getState().setFilter('enabled');
    newer.resolve({ code: 0, data: [] });
    await second;
    older.resolve({ code: 0, data: [row] });
    await first;
    expect(useAutomationStore.getState().filter).toBe('enabled');
    expect(useAutomationStore.getState().automations).toEqual([]);
    expect(api.fetchAutomationsApi.mock.calls).toEqual([['all'], ['enabled']]);
});

it('keeps loading while the current request is pending, including when an older request fails', async () => {
    const older = deferred();
    const newer = deferred();
    api.fetchAutomationsApi.mockReturnValueOnce(older.promise).mockReturnValueOnce(newer.promise);
    const { useAutomationStore } = await import('../src/stores/automationStore');
    const first = useAutomationStore.getState().refresh();
    const failure = expect(first).rejects.toThrow('offline');
    const second = useAutomationStore.getState().refresh();
    older.reject(new Error('offline'));
    await failure;
    expect(useAutomationStore.getState().loading).toBe(true);
    newer.resolve({ code: 0, data: [row] });
    await second;
    expect(useAutomationStore.getState().loading).toBe(false);
    expect(useAutomationStore.getState().automations).toEqual([row]);
});

it('clears loading on a current failure and permits a later successful refresh', async () => {
    api.fetchAutomationsApi.mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce({ code: 0, data: [row] });
    const { useAutomationStore } = await import('../src/stores/automationStore');
    await expect(useAutomationStore.getState().refresh()).rejects.toThrow('offline');
    expect(useAutomationStore.getState().loading).toBe(false);
    await useAutomationStore.getState().refresh();
    expect(useAutomationStore.getState().automations).toEqual([row]);
});

it('orders same-filter SSE refreshes and ignores an older success after a current error response', async () => {
    const older = deferred();
    const newer = deferred();
    api.fetchAutomationsApi.mockReturnValueOnce(older.promise).mockReturnValueOnce(newer.promise);
    const { useAutomationStore } = await import('../src/stores/automationStore');
    useAutomationStore.setState({ automations: [row] });
    const first = useAutomationStore.getState().refresh();
    const second = useAutomationStore.getState().refresh();
    newer.resolve({ code: 1 });
    await second;
    expect(useAutomationStore.getState().loading).toBe(false);
    older.resolve({ code: 0, data: [] });
    await first;
    expect(useAutomationStore.getState().automations).toEqual([row]);
});

it('切换筛选失败时不展示上一组任务，重试成功清除错误', async () => {
    api.fetchAutomationsApi.mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce({ code: 0, data: [] });
    const { useAutomationStore: store } = await import('../src/stores/automationStore');
    store.setState({ automations: [row] });
    await store.getState().setFilter('enabled');
    expect(store.getState()).toMatchObject({ automations: [], loadFailed: true, loading: false });
    await store.getState().refresh();
    expect(store.getState().loadFailed).toBe(false);
});
