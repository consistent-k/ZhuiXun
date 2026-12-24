import { randomUUID } from 'node:crypto';

import type { GoalView } from '@zhuixun/shared';
import { it, expect, vi } from 'vitest';

import { createGoalRouter } from '@/http/routes/goal';
import { getAutomationService } from '@/modules/automation';
import { getConversationStore } from '@/modules/conversations';
import { GoalService, setGoalService } from '@/modules/goal';
import { createJobService, setJobService } from '@/modules/jobs';
it('独立建档，按版本控制，汇总列表与历史不修改既有自动化', async () => {
    const service = new GoalService(
        {
            isBusy: () => false,
            emit: vi.fn(),
            deliver: () => 'started',
            onIdle: () => () => {},
            onTurnEnd: () => () => {}
        },
        true
    );
    await service.start();
    setGoalService(service);
    setJobService(
        createJobService({ emit: vi.fn(), deliver: vi.fn(), runAgent: vi.fn(), conversations: getConversationStore() })
    );
    const app = createGoalRouter();
    const post = (url: string, body: unknown = {}) => app.request(url, { method: 'POST', body: JSON.stringify(body) });
    const rules = await getAutomationService().list();
    expect((await post('/api/goal', { goal: '检查', limits: { amount: 1 } })).status).toBe(400);
    const res = await post('/api/goal', { goal: '检查', sessionId: 'old', maxRounds: 3, criteria: '提供清单' });
    const { data: g } = (await res.json()) as { data: GoalView };
    expect(g.sessionId).not.toBe('old');
    expect((await getConversationStore().get(g.sessionId))?.title).toBe('检查');
    const url = '/api/goal/' + g.sessionId + '/';
    expect((await post(url + 'disarm?executionId=' + randomUUID())).status).toBe(409);
    const target = (action: string) =>
        url + action + '?executionId=' + g.executionId + '&revision=' + service.get(g.sessionId)!.revision;
    expect((await post(url + 'pause?executionId=' + g.executionId)).status).toBe(409);
    expect((await post(target('pause'))).status).toBe(200);
    expect((await post(url + 'disarm?executionId=' + g.executionId + '&revision=' + g.revision)).status).toBe(409);
    expect((await post(target('amend'), { executionId: g.executionId, instruction: '增加引用' })).status).toBe(200);
    expect((await app.request('/api/task-center')).status).toBe(200);
    expect((await app.request('/api/task-center/' + g.executionId)).status).toBe(200);
    expect((await post(url + 'disarm')).status).toBe(409);
    expect((await post(target('disarm'))).status).toBe(200);
    await service.dispose();
    await service.start();
    expect(service.history().find((x) => x.executionId === g.executionId)).toMatchObject({
        resolution: 'stopped',
        instruction: '增加引用',
        criteria: '提供清单'
    });
    expect(service.resume(g.sessionId)).toBeNull();
    expect(await getAutomationService().list()).toEqual(rules);
    service.forget(g.sessionId);
    await service.dispose();
});
