import type { GoalView } from '@zhuixun/shared';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { GoalService, type GoalServiceDeps, type GoalTurnEndEvent } from '@/modules/goal';

type IdleListener = (sessionId: string) => void;
type TurnEndListener = (event: GoalTurnEndEvent) => void;

function makeService(overrides: Partial<GoalServiceDeps> = {}) {
    const idleListeners = new Set<IdleListener>();
    const turnEndListeners = new Set<TurnEndListener>();
    const delivered: Array<{ sessionId: string; text: string; source: string }> = [];
    const emitted: GoalView[] = [];
    let busy = false;
    let deliverResult: 'started' | 'queued' = 'started';

    const deps: GoalServiceDeps = {
        onIdle: (fn) => {
            idleListeners.add(fn);
            return () => idleListeners.delete(fn);
        },
        onTurnEnd: (fn) => {
            turnEndListeners.add(fn);
            return () => turnEndListeners.delete(fn);
        },
        isBusy: () => busy,
        deliver: (sessionId, text, source) => {
            delivered.push({ sessionId, text, source });
            busy = deliverResult === 'started';
            return deliverResult;
        },
        emit: (goal) => emitted.push(goal),

        ...overrides
    };

    const service = new GoalService(deps);
    service.start();
    return {
        service,
        delivered,
        emitted,
        setIdle: (value: boolean) => {
            busy = value;
        },
        setDeliverResult: (value: 'started' | 'queued') => {
            deliverResult = value;
        },
        /** 模拟一轮结束并触发 idle（顺序与 SessionRuntime 一致：turn-end 先于 idle）。 */
        finishRound: async (
            sessionId: string,
            goalDone = false,
            outcome: GoalTurnEndEvent['outcome'] = 'completed'
        ) => {
            busy = false;
            for (const fn of turnEndListeners) fn({ sessionId, source: 'goal', outcome, goalDone });
            await Promise.resolve();
            for (const fn of idleListeners) fn(sessionId);
        }
    };
}

describe('GoalService', () => {
    let harness: ReturnType<typeof makeService>;

    beforeEach(() => {
        harness = makeService();
    });

    afterEach(() => {
        harness.service.dispose();
    });

    it('删除会话时未完成的目标检查不会再唤醒原会话', async () => {
        harness.service.arm('removed', '目标', 3);
        const pending = harness.finishRound('removed');
        harness.service.forget('removed');
        await pending;
        expect(harness.service.get('removed')).toBeNull();
        expect(harness.emitted.at(-1)).toMatchObject({ sessionId: 'removed', status: 'disarmed', canResume: false });
        expect(harness.delivered).toHaveLength(1);
    });

    it('arm 后立即推进第一轮，prompt 带轮次与原始目标', () => {
        const view = harness.service.arm('s1', '把报告写完', 3);
        // arm 时若空闲会同步开第一轮，返回的视图已是 running。
        expect(view).toMatchObject({ status: 'running', roundsStarted: 1, maxRounds: 3 });
        expect(harness.delivered).toHaveLength(1);
        expect(harness.delivered[0].text).toContain('<goal_round round="1" max="3">');
        expect(harness.delivered[0].text).toContain('把报告写完');
        expect(harness.service.get('s1')?.roundsStarted).toBe(1);
    });

    it('每轮结束后自动推进下一轮，达上限后 blocked', async () => {
        harness.service.arm('s2', '目标', 2);
        expect(harness.service.get('s2')?.status).toBe('running');
        await harness.finishRound('s2');
        expect(harness.delivered).toHaveLength(2);
        expect(harness.service.get('s2')?.roundsStarted).toBe(2);

        await harness.finishRound('s2');
        expect(harness.delivered).toHaveLength(2);
        expect(harness.service.get('s2')).toMatchObject({ status: 'blocked' });
        expect(harness.service.get('s2')?.note).toContain('最大轮数');
    });

    it('用户停止后忽略迟到的完成事件', async () => {
        harness.service.arm('quoted', '目标', 5);
        harness.service.disarm('quoted');
        await harness.finishRound('quoted', true);
        expect(harness.service.get('quoted')?.status).toBe('disarmed');
    });
    it.each(['aborted', 'failed'] as const)('轮次 %s 不继续自驱', async (outcome) => {
        harness.service.arm('s', '任务', 3);
        await harness.finishRound('s', false, outcome);
        expect(harness.service.get('s')?.status).toBe('blocked');
        expect(harness.delivered).toHaveLength(1);
    });
    it('本轮完成后停止', async () => {
        harness.service.arm('s3', '目标', 5);
        await harness.finishRound('s3', true);
        expect(harness.service.get('s3')).toMatchObject({ status: 'blocked', note: '目标已完成' });
    });

    it('投递被节流时回退本轮计数并回到 armed', () => {
        harness.setDeliverResult('queued');
        harness.service.arm('s4', '目标', 3);
        const view = harness.service.get('s4');
        expect(view?.roundsStarted).toBe(0);
        expect(view?.status).toBe('armed');
        expect(view?.note).toContain('节流');
    });

    it('disarm 后不再推进；re-arm 从 0 轮开始', () => {
        harness.service.arm('s5', '目标', 3);
        harness.service.disarm('s5');
        expect(harness.service.get('s5')?.status).toBe('disarmed');

        const rearmed = harness.service.arm('s5', '新目标', 2);
        expect(rearmed).toMatchObject({ status: 'armed', roundsStarted: 0, goal: '新目标' });
    });

    it('maxRounds 超过硬上限会被截断', () => {
        const view = harness.service.arm('s6', '目标', 999);
        expect(view.maxRounds).toBe(50);
    });
});

it('重启后不自动执行，继续时沿用原轮数，移除后不会复活', async () => {
    const { createTempData } = await import('../helpers/temp-data');
    const { setEnv } = await import('../helpers/env');
    const temp = await createTempData();
    const reset = setEnv({ SESSIONS_USER_DIR: temp.sessions });
    const deliver = vi.fn(() => 'started' as const);
    const create = () =>
        new GoalService(
            { onIdle: () => () => {}, onTurnEnd: () => () => {}, isBusy: () => false, emit: () => {}, deliver },
            true
        );
    try {
        const first = create();
        await first.start();
        first.arm('task', '核对结果', 3);
        await first.dispose();
        const next = create();
        await next.start();
        expect(next.get('task')).toMatchObject({ roundsStarted: 1, status: 'blocked', canResume: true });
        expect(deliver).toHaveBeenCalledTimes(1);
        expect(next.resume('task')).toMatchObject({ roundsStarted: 2, status: 'running' });
        expect(next.resume('task')).toBeNull();
        next.forget('task');
        await next.dispose();
        const last = create();
        await last.start();
        expect(last.get('task')).toBeNull();
        await last.dispose();
    } finally {
        reset();
        await temp.cleanup();
    }
});
it('暂停后保留当前轮次，活动轮未结束前不能恢复', async () => {
    const h = makeService();
    h.service.arm('s', '任务', 3);
    expect(h.service.pause('s')?.canResume).toBe(true);
    expect(h.service.resume('s')).toBeNull();
    await h.finishRound('s');
    expect(h.delivered).toHaveLength(1);
    expect(h.service.resume('s')?.roundsStarted).toBe(2);
    await h.finishRound('s', true);
    expect(h.service.resume('s')).toBeNull();
    await h.service.dispose();
});
