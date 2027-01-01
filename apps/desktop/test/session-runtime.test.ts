import { beforeEach, expect, it, vi } from 'vitest';

import { useSessionRuntimeStore as store } from '@/stores/sessionRuntimeStore';

const api = vi.hoisted(() => ({ fetchGoalApi: vi.fn(), fetchJobsApi: vi.fn(), disarmGoalApi: vi.fn() }));
vi.mock('@/services', () => api);
const active = {
    sessionId: 'a',
    goal: '测试',
    status: 'running' as const,
    executionId: 'a3a65981-c698-48b4-ae4f-75fe17520c71',
    revision: 1,
    createdAt: 1,
    rounds: [],
    roundsStarted: 2,
    maxRounds: 5
};
beforeEach(() => {
    vi.resetAllMocks();
    store.getState().reset();
    store.getState().setGoal(active);
});

it('停止失败不报告成功，仍显示正在执行的目标', async () => {
    api.disarmGoalApi.mockResolvedValue({ code: 503 });
    expect(await store.getState().disarmGoal('a')).toBe(false);
    expect(store.getState().goals.a).toEqual(active);
});
it('先发出的慢查询不能把已经停止的目标恢复为运行中', async () => {
    let release!: () => void;
    api.fetchGoalApi.mockReturnValue(
        new Promise((resolve) => {
            release = () => resolve({ code: 0, data: active });
        })
    );
    const read = store.getState().loadGoal('a');
    api.disarmGoalApi.mockResolvedValue({ code: 0, data: { ...active, status: 'disarmed' } });
    expect(await store.getState().disarmGoal('a')).toBe(true);
    release();
    await read;
    expect(store.getState().goals.a.status).toBe('disarmed');
});
it('后端返回空目标才清除旧状态，SSE 优先于旧查询', async () => {
    api.fetchGoalApi.mockResolvedValue({ code: 0, data: null });
    const read = store.getState().loadGoal('a');
    store.getState().setGoal({ ...active, roundsStarted: 3 });
    await read;
    expect(store.getState().goals.a.roundsStarted).toBe(3);
    await store.getState().loadGoal('a');
    expect(store.getState().goals.a).toBeUndefined();
});

it('任务重连快照清理漏掉的结束事件，同时保留读取期间的开始和停止', async () => {
    const job = { id: 'one', title: 't', prompt: 'p', createdAt: 1, status: 'running' as const };
    const state = store.getState();
    state.setJob({ ...job, id: 'old' });
    api.fetchJobsApi.mockResolvedValue({ code: 0, data: [job, { ...job, id: 'restored' }] });
    const pending = state.refreshJobs();
    state.setJob({ ...job, status: 'succeeded' });
    state.setJob({ ...job, id: 'new' });
    await pending;
    expect(Object.keys(store.getState().runningJobs).sort()).toEqual(['new', 'restored']);
});

it.each([503, 0])('并发任务快照按最新成功发布，后发状态 %i', async (code) => {
    const state = store.getState();
    const job = { id: 'old', title: 't', prompt: 'p', createdAt: 1, status: 'running' as const };
    let resolve!: (data: unknown) => void;
    const slow = new Promise<unknown>((done) => {
        resolve = done;
    });
    api.fetchJobsApi.mockReturnValueOnce(slow).mockResolvedValueOnce({ code, data: [{ ...job, id: 'new' }] });
    const first = state.refreshJobs();
    const second = state.refreshJobs();
    state.setJob({ ...job, id: 'finished', status: 'succeeded' });
    await second;
    resolve({ code: 0, data: [job, { ...job, id: 'finished' }] });
    await first;
    expect(Object.keys(store.getState().runningJobs)).toEqual([code === 0 ? 'new' : 'old']);
});
