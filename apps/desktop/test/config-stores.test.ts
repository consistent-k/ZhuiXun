import { beforeEach, expect, it, vi } from 'vitest';

const api = vi.hoisted(() => ({ fetchAppSettingsApi: vi.fn(), fetchPersonasApi: vi.fn() }));
vi.mock('@/services', () => api);
beforeEach(() => {
    vi.resetModules();
    vi.resetAllMocks();
});

it('keeps the saved agent mode when startup finishes late', async () => {
    let resolve!: (value: unknown) => void;
    api.fetchAppSettingsApi.mockReturnValue(
        new Promise((yes) => {
            resolve = yes;
        })
    );
    const { useAppConfigStore } = await import('../src/stores/appConfigStore');
    const initial = useAppConfigStore.getState().hydrate();
    useAppConfigStore.getState().setDefaultAgentMode('progressive');
    resolve({ code: 0, data: { defaultAgentMode: 'routed' } });
    await initial;
    expect(useAppConfigStore.getState().defaultAgentMode).toBe('progressive');
});

it('keeps the saved persona when a settings read finishes late', async () => {
    let resolve!: (value: unknown) => void;
    api.fetchPersonasApi.mockReturnValue(
        new Promise((yes) => {
            resolve = yes;
        })
    );
    const { usePersonaStore } = await import('../src/stores/personaStore');
    const read = usePersonaStore.getState().refresh();
    usePersonaStore.getState().applyConfig({ defaultId: 'saved', items: [] });
    resolve({ code: 0, data: { defaultId: 'old', items: [] } });
    await read;
    expect(usePersonaStore.getState().defaultId).toBe('saved');
});

it('refreshes the agent mode through the same mirror after an import', async () => {
    api.fetchAppSettingsApi.mockResolvedValueOnce({ code: 0, data: { defaultAgentMode: 'progressive' } });
    const { useAppConfigStore } = await import('../src/stores/appConfigStore');
    await useAppConfigStore.getState().refresh();
    expect(useAppConfigStore.getState().defaultAgentMode).toBe('progressive');
    api.fetchAppSettingsApi.mockResolvedValueOnce({ code: 1 });
    await useAppConfigStore.getState().refresh();
    expect(useAppConfigStore.getState().defaultAgentMode).toBe('progressive');
});

it('shares persona hydration and refreshes the full configuration without replacing actions', async () => {
    api.fetchPersonasApi.mockResolvedValue({ code: 0, data: { defaultId: 'new', items: [] } });
    const { usePersonaStore } = await import('../src/stores/personaStore');
    const initial = usePersonaStore.getState().hydrate();
    expect(usePersonaStore.getState().hydrate()).toBe(initial);
    await initial;
    expect(api.fetchPersonasApi).toHaveBeenCalledTimes(1);
    expect(usePersonaStore.getState().defaultId).toBe('new');
    expect(usePersonaStore.getState().refresh).toBeTypeOf('function');
});
