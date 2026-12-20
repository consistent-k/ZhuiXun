import { beforeEach, expect, it, vi } from 'vitest';

import type { AutomationView } from '../src/types/automation';

const api = vi.hoisted(() => ({
    fetchAutomationsApi: vi.fn(),
    createAutomationApi: vi.fn(),
    deleteAutomationApi: vi.fn(),
    updateAutomationApi: vi.fn(),
    setAutomationEnabledApi: vi.fn()
}));
vi.mock('@/services', () => api);
beforeEach(() => {
    vi.resetModules();
    vi.resetAllMocks();
});
function deferred<T>() {
    let resolve!: (data: T) => void;
    const promise = new Promise<T>((yes) => {
        resolve = yes;
    });
    return { promise, resolve };
}
const row: AutomationView = {
    id: 'one',
    title: 'Original',
    prompt: '',
    enabled: false,
    lifecycleStatus: 'active',
    dispatchStatus: 'idle',
    schedule: { kind: 'every', everySeconds: 86400 },
    createdAt: 0,
    updatedAt: 0
};
const other: AutomationView = { ...row, id: 'other' };

it.each(['delete', 'update', 'enable'] as const)(
    'refreshes the authoritative list after %s and ignores the older read',
    async (operation) => {
        const old = deferred<{ code: number; data: AutomationView[] }>();
        const updated = { ...row, title: 'Saved', enabled: true };
        const current = operation === 'delete' ? [other] : [updated, other];
        api.fetchAutomationsApi.mockReturnValueOnce(old.promise).mockResolvedValueOnce({ code: 0, data: current });
        api.deleteAutomationApi.mockResolvedValue({ code: 0 });
        api.updateAutomationApi.mockResolvedValue({ code: 0, data: updated });
        api.setAutomationEnabledApi.mockResolvedValue({ code: 0, data: updated });
        const { useAutomationStore } = await import('../src/stores/automationStore');
        // Initial list still pending: dropping it must not lose untouched records.
        const read = useAutomationStore.getState().refresh();
        if (operation === 'delete') expect(await useAutomationStore.getState().remove(row.id)).toBe(true);
        if (operation === 'update')
            expect(await useAutomationStore.getState().update(row.id, { title: 'Saved' })).toBe(true);
        if (operation === 'enable') await useAutomationStore.getState().setEnabled(row.id, true);
        old.resolve({ code: 0, data: [row, other] });
        await read;
        expect(useAutomationStore.getState().automations).toEqual(current);
        expect(api.fetchAutomationsApi).toHaveBeenCalledTimes(2);
        expect(useAutomationStore.getState().loading).toBe(false);
    }
);

it('uses the current filter after editing enabled membership', async () => {
    api.updateAutomationApi.mockResolvedValue({ code: 0, data: { ...row, enabled: true } });
    api.fetchAutomationsApi.mockResolvedValue({ code: 0, data: [] });
    const { useAutomationStore } = await import('../src/stores/automationStore');
    useAutomationStore.setState({ filter: 'inactive', automations: [row] });
    expect(await useAutomationStore.getState().update(row.id, { enabled: true })).toBe(true);
    expect(api.fetchAutomationsApi).toHaveBeenCalledWith('inactive');
    expect(useAutomationStore.getState().automations).toEqual([]);
});

it('does not publish an old write response over a later server state', async () => {
    const old = deferred<{ code: number; data: AutomationView }>();
    const current = { ...row, title: 'Latest' };
    api.updateAutomationApi.mockReturnValueOnce(old.promise).mockResolvedValueOnce({ code: 0, data: current });
    api.fetchAutomationsApi.mockResolvedValue({ code: 0, data: [current, other] });
    const { useAutomationStore } = await import('../src/stores/automationStore');
    useAutomationStore.setState({ automations: [row, other] });
    const earlier = useAutomationStore.getState().update(row.id, { title: 'Earlier' });
    await useAutomationStore.getState().update(row.id, { title: 'Latest' });
    old.resolve({ code: 0, data: { ...row, title: 'Earlier' } });
    await earlier;
    expect(useAutomationStore.getState().automations).toEqual([current, other]);
});

it('keeps write success separate from a failed list refresh and allows explicit recovery', async () => {
    api.deleteAutomationApi.mockResolvedValue({ code: 0 });
    api.fetchAutomationsApi.mockResolvedValueOnce({ code: -1 }).mockResolvedValueOnce({ code: 0, data: [other] });
    const { useAutomationStore } = await import('../src/stores/automationStore');
    useAutomationStore.setState({ automations: [row, other] });
    expect(await useAutomationStore.getState().remove(row.id)).toBe(true);
    expect(useAutomationStore.getState().loading).toBe(false);
    expect(useAutomationStore.getState().automations).toEqual([row, other]);
    await useAutomationStore.getState().refresh();
    expect(useAutomationStore.getState().automations).toEqual([other]);
});

it('does not read or change the mirror after rejected mutations', async () => {
    for (const request of [
        api.createAutomationApi,
        api.updateAutomationApi,
        api.deleteAutomationApi,
        api.setAutomationEnabledApi
    ])
        request.mockResolvedValue({ code: 1 });
    const { useAutomationStore } = await import('../src/stores/automationStore');
    useAutomationStore.setState({ automations: [row] });
    expect(await useAutomationStore.getState().create({ title: row.title, prompt: '', schedule: row.schedule })).toBe(
        false
    );
    expect(await useAutomationStore.getState().update(row.id, { title: 'Rejected' })).toBe(false);
    expect(await useAutomationStore.getState().remove(row.id)).toBe(false);
    await useAutomationStore.getState().setEnabled(row.id, true);
    expect(api.fetchAutomationsApi).not.toHaveBeenCalled();
    expect(useAutomationStore.getState().automations).toEqual([row]);
});

it('创建成功后重读断网仍返回成功，保留同筛选旧列表并提示重试', async () => {
    api.createAutomationApi.mockResolvedValue({ code: 0, data: row });
    api.fetchAutomationsApi.mockRejectedValue(new Error('offline'));
    const { useAutomationStore: store } = await import('../src/stores/automationStore');
    store.setState({ automations: [row] });
    expect(await store.getState().create({ title: 'New', prompt: 'Test', schedule: row.schedule })).toBe(true);
    expect(store.getState()).toMatchObject({ loadFailed: true, automations: [row], loading: false });
    expect(api.createAutomationApi).toHaveBeenCalledTimes(1);
});
