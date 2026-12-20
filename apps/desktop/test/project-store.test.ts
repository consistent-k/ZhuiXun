import { beforeEach, expect, it, vi } from 'vitest';

import type { ProjectMeta } from '../src/types/project';

const api = vi.hoisted(() => ({
    fetchProjectsApi: vi.fn(),
    createProjectApi: vi.fn(),
    updateProjectApi: vi.fn(),
    deleteProjectApi: vi.fn(),
    restoreProjectApi: vi.fn(),
    trustProjectApi: vi.fn()
}));
vi.mock('@/services', () => api);
beforeEach(() => {
    vi.resetModules();
    vi.resetAllMocks();
});
function deferred<T>() {
    let resolve!: (value: T) => void;
    const promise = new Promise<T>((yes) => {
        resolve = yes;
    });
    return { resolve, promise };
}
const existing: ProjectMeta = { id: 'existing', name: 'Existing', createdAt: 1, updatedAt: 1 };
const added: ProjectMeta = { ...existing, id: 'added', name: 'Added' };

it('keeps a created project and untouched members when the initial GET arrives after creation', async () => {
    const old = deferred<{ code: number; data: ProjectMeta[] }>();
    api.fetchProjectsApi.mockReturnValueOnce(old.promise).mockResolvedValueOnce({ code: 0, data: [added, existing] });
    api.createProjectApi.mockResolvedValue({ code: 0, data: added });
    const { useProjectStore } = await import('../src/stores/projectStore');
    const initial = useProjectStore.getState().hydrate();
    expect(useProjectStore.getState().hydrate()).toBe(initial);
    expect(await useProjectStore.getState().createProject({ name: added.name })).toBe(added.id);
    old.resolve({ code: 0, data: [existing] });
    await initial;
    expect(useProjectStore.getState().projects).toEqual([added, existing]);
    expect(useProjectStore.getState().currentProjectId).toBe(added.id);
    expect(useProjectStore.getState().hydrate()).toBe(initial);
});

it.each(['soft', 'hard'] as const)(
    'does not resurrect a %s deleted project and clears only its selection',
    async (mode) => {
        const old = deferred<{ code: number; data: ProjectMeta[] }>();
        api.fetchProjectsApi.mockReturnValueOnce(old.promise).mockResolvedValueOnce({ code: 0, data: [added] });
        api.deleteProjectApi.mockResolvedValue({ code: 0 });
        const { useProjectStore } = await import('../src/stores/projectStore');
        const initial = useProjectStore.getState().hydrate();
        useProjectStore.getState().setCurrentProject(existing.id);
        const success =
            mode === 'soft'
                ? await useProjectStore.getState().deleteProject(existing.id)
                : await useProjectStore.getState().hardDeleteProject(existing.id, true);
        expect(success).toBe(true);
        expect(useProjectStore.getState().currentProjectId).toBeNull();
        old.resolve({ code: 0, data: [existing, added] });
        await initial;
        expect(useProjectStore.getState().projects).toEqual([added]);
        if (mode === 'hard')
            expect(api.deleteProjectApi).toHaveBeenCalledWith(existing.id, { hard: true, cascade: true });
    }
);

it('keeps data and selection when any mutation fails', async () => {
    for (const request of [
        api.createProjectApi,
        api.updateProjectApi,
        api.deleteProjectApi,
        api.restoreProjectApi,
        api.trustProjectApi
    ])
        request.mockResolvedValue({ code: 1 });
    const { useProjectStore } = await import('../src/stores/projectStore');
    useProjectStore.setState({ projects: [existing], currentProjectId: existing.id });
    expect(await useProjectStore.getState().createProject({ name: 'No' })).toBeNull();
    expect(await useProjectStore.getState().updateProject(existing.id, { name: 'No' })).toBe(false);
    expect(await useProjectStore.getState().deleteProject(existing.id)).toBe(false);
    expect(await useProjectStore.getState().hardDeleteProject(existing.id)).toBe(false);
    expect(await useProjectStore.getState().restoreProject(existing.id)).toBe(false);
    expect(await useProjectStore.getState().trustProject(existing.id, false)).toBe(false);
    expect(useProjectStore.getState().projects).toEqual([existing]);
    expect(useProjectStore.getState().currentProjectId).toBe(existing.id);
    expect(api.fetchProjectsApi).not.toHaveBeenCalled();
});

it('keeps hydration single-shot on a failure but recovers the complete list after a later write', async () => {
    api.fetchProjectsApi
        .mockResolvedValueOnce({ code: -1 })
        .mockResolvedValueOnce({ code: 0, data: [added, existing] });
    api.createProjectApi.mockResolvedValue({ code: 0, data: added });
    const { useProjectStore } = await import('../src/stores/projectStore');
    const initial = useProjectStore.getState().hydrate();
    await initial;
    expect(useProjectStore.getState().hydrate()).toBe(initial);
    expect(await useProjectStore.getState().createProject({ name: added.name })).toBe(added.id);
    expect(useProjectStore.getState().projects).toEqual([added, existing]);
    expect(useProjectStore.getState().currentProjectId).toBe(added.id);
    expect(api.fetchProjectsApi).toHaveBeenCalledTimes(2);
});

it('retains another selected project when deleting and preserves the hard-delete default flags', async () => {
    api.deleteProjectApi.mockResolvedValue({ code: 0 });
    api.fetchProjectsApi.mockResolvedValue({ code: 0, data: [added] });
    const { useProjectStore } = await import('../src/stores/projectStore');
    useProjectStore.setState({ projects: [existing, added], currentProjectId: added.id });
    expect(await useProjectStore.getState().hardDeleteProject(existing.id)).toBe(true);
    expect(api.deleteProjectApi).toHaveBeenCalledWith(existing.id, { hard: true, cascade: false });
    expect(useProjectStore.getState().currentProjectId).toBe(added.id);
});

it('retains last known data on a failed write refresh without undoing confirmed selection changes', async () => {
    api.fetchProjectsApi.mockResolvedValue({ code: -1 });
    api.createProjectApi.mockResolvedValue({ code: 0, data: added });
    api.deleteProjectApi.mockResolvedValue({ code: 0 });
    const { useProjectStore } = await import('../src/stores/projectStore');
    useProjectStore.setState({ projects: [existing] });
    expect(await useProjectStore.getState().createProject({ name: added.name })).toBe(added.id);
    expect(useProjectStore.getState().currentProjectId).toBe(added.id);
    expect(useProjectStore.getState().projects).toEqual([existing]);
    expect(await useProjectStore.getState().deleteProject(added.id)).toBe(true);
    expect(useProjectStore.getState().currentProjectId).toBeNull();
    expect(useProjectStore.getState().projects).toEqual([existing]);
});

it('preserves the existing logged exception policy and allows a later write to recover', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
        api.fetchProjectsApi
            .mockRejectedValueOnce(new Error('unexpected adapter failure'))
            .mockResolvedValueOnce({ code: 0, data: [added, existing] });
        api.restoreProjectApi.mockResolvedValue({ code: 0, data: added });
        const { useProjectStore } = await import('../src/stores/projectStore');
        await expect(useProjectStore.getState().hydrate()).resolves.toBeUndefined();
        expect(log).toHaveBeenCalledWith('[projectStore] 加载项目列表失败:', expect.any(Error));
        expect(await useProjectStore.getState().restoreProject(added.id)).toBe(true);
        expect(useProjectStore.getState().projects).toEqual([added, existing]);
    } finally {
        log.mockRestore();
    }
});

it.each(['update', 'trust', 'restore'] as const)(
    'uses the full canonical list after %s during startup without changing selection',
    async (operation) => {
        const old = deferred<{ code: number; data: ProjectMeta[] }>();
        const saved = { ...existing, name: 'Saved', trusted: true };
        api.fetchProjectsApi.mockReturnValueOnce(old.promise).mockResolvedValueOnce({ code: 0, data: [saved, added] });
        for (const request of [api.updateProjectApi, api.trustProjectApi, api.restoreProjectApi])
            request.mockResolvedValue({ code: 0, data: saved });
        const { useProjectStore } = await import('../src/stores/projectStore');
        const initial = useProjectStore.getState().hydrate();
        useProjectStore.getState().setCurrentProject(added.id);
        if (operation === 'update')
            expect(await useProjectStore.getState().updateProject(existing.id, { name: 'Saved' })).toBe(true);
        if (operation === 'trust') expect(await useProjectStore.getState().trustProject(existing.id, true)).toBe(true);
        if (operation === 'restore') expect(await useProjectStore.getState().restoreProject(existing.id)).toBe(true);
        old.resolve({ code: 0, data: operation === 'restore' ? [added] : [existing, added] });
        await initial;
        expect(useProjectStore.getState().projects).toEqual([saved, added]);
        expect(useProjectStore.getState().currentProjectId).toBe(added.id);
    }
);

it('does not publish an older update response over the current backend list', async () => {
    const old = deferred<{ code: number; data: ProjectMeta }>();
    const current = { ...existing, name: 'Latest' };
    api.updateProjectApi.mockReturnValueOnce(old.promise).mockResolvedValueOnce({ code: 0, data: current });
    api.fetchProjectsApi.mockResolvedValue({ code: 0, data: [current, added] });
    const { useProjectStore } = await import('../src/stores/projectStore');
    useProjectStore.setState({ projects: [existing, added] });
    const earlier = useProjectStore.getState().updateProject(existing.id, { name: 'Earlier' });
    await useProjectStore.getState().updateProject(existing.id, { name: 'Latest' });
    old.resolve({ code: 0, data: { ...existing, name: 'Earlier' } });
    await earlier;
    expect(useProjectStore.getState().projects).toEqual([current, added]);
});

it('焦点刷新失败保留当前项目，成功后移除其他窗口已删除的项目', async () => {
    const { useProjectStore } = await import('../src/stores/projectStore');
    useProjectStore.setState({ currentProjectId: existing.id, projects: [existing] });
    api.fetchProjectsApi.mockResolvedValueOnce({ code: 500 }).mockResolvedValueOnce({ code: 0, data: [added] });
    await useProjectStore.getState().refresh();
    expect(useProjectStore.getState().currentProjectId).toBe(existing.id);
    await useProjectStore.getState().refresh();
    expect(useProjectStore.getState().currentProjectId).toBeNull();
    expect(useProjectStore.getState().projects).toEqual([added]);
});

it('项目列表首读失败允许重试，过期失败不能覆盖恢复状态', async () => {
    const slow = deferred<{ code: number }>();
    api.fetchProjectsApi
        .mockResolvedValueOnce({ code: 503 })
        .mockReturnValueOnce(slow.promise)
        .mockResolvedValueOnce({ code: 0, data: [existing] });
    const { useProjectStore: store } = await import('../src/stores/projectStore');
    await store.getState().hydrate();
    expect(store.getState().projectStatus).toBe('error');
    const retry = store.getState().refresh();
    expect(store.getState().projectStatus).toBe('retrying');
    await store.getState().refresh();
    slow.resolve({ code: 503 });
    await retry;
    expect(store.getState()).toMatchObject({ projectStatus: 'ready', projects: [existing] });
});
