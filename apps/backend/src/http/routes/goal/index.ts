import { randomUUID } from 'node:crypto';

import { Hono } from 'hono';
import { z } from 'zod';

import { fail, ok } from '@/http/respond';
import { getConversationStore } from '@/modules/conversations';
import { profiles } from '@/modules/delegation';
import { getGoalService, goalOptions } from '@/modules/goal';
import { getJobService } from '@/modules/jobs';
import { taskCenter, goalDetail, decideGoal } from '@/modules/task-center';

/**
 * 自驱循环路由（薄路由）：查询状态 / 手动解除。
 * 任务中心为新目标单独建档，会话内仍可通过 GoalArm 开启。
 */
export function createGoalRouter(goals = () => getGoalService(), jobs = () => getJobService()): Hono {
    const router = new Hono();
    // 版本检查应紧邻状态变更。请求读取正文或会话记录时可能已有另一窗口完成操作。
    function stale(id: string, query: Record<string, string>) {
        const goal = goals().get(id);
        // 同一会话可多次启动目标。缺少执行标识或修订号时无法确认操作对应哪次执行。
        return !goal || query.executionId !== goal.executionId || query.revision !== String(goal.revision);
    }

    router.get('/api/task-center', async (c) => ok(c, await taskCenter(goals, jobs)));
    router.get('/api/task-center/:executionId', async (c) => {
        const detail = await goalDetail(goals, c.req.param('executionId'));
        return detail ? ok(c, detail) : fail(c, 404, '目标记录已失效');
    });
    router.post('/api/task-center/:executionId/decision', async (c) => {
        const input = z
            .strictObject({
                action: z.enum(['accept', 'revise']),
                revision: z.number().int().nonnegative(),
                feedback: z.string().trim().max(2000),
                evidence: z.string().regex(/^[a-f0-9]{64}$/)
            })
            .safeParse(await c.req.json().catch(() => null));
        if (!input.success || (input.data.action === 'revise' && !input.data.feedback))
            return fail(c, 400, '请核对验收信息，重新交付时须填写修改意见');
        const result = await decideGoal(goals, c.req.param('executionId'), input.data);
        return result.ok ? ok(c, result.value) : fail(c, result.status, result.message);
    });
    router.post('/api/goal', async (c) => {
        const input = goalOptions
            .extend({
                goal: z.string().trim().min(1).max(12000),
                maxRounds: z.number().int().min(1).max(50).optional()
            })
            .safeParse(await c.req.json().catch(() => null));
        if (!input.success) return fail(c, 400, '请检查任务描述、轮数和预算');
        if (input.data.requireReview && !(await profiles()).some((p) => p.id === 'reviewer' && p.enabled))
            return fail(c, 409, '请先在能力中心启用审查助手');
        const service = goals();
        const id = randomUUID();
        const { goal, maxRounds, ...options } = input.data;
        await getConversationStore().upsert(id, { title: goal.slice(0, 64), messages: [] });
        return ok(c, service.arm(id, goal, maxRounds, options));
    });
    router.post('/api/goal/:sessionId/amend', async (c) => {
        const input = z
            .object({ executionId: z.string().uuid(), instruction: z.string().trim().min(1).max(2000) })
            .safeParse(await c.req.json().catch(() => null));
        if (!input.success) return fail(c, 400, '请填写补充要求');
        if (stale(c.req.param('sessionId'), c.req.query())) return fail(c, 409, '任务进度已更新，请刷新后核对');
        const view = goals().amend(c.req.param('sessionId'), input.data.executionId, input.data.instruction);
        return view ? ok(c, view) : fail(c, 409, '目标已更新或没有剩余轮次');
    });

    /** GET /api/goal?sessionId=xxx — 取某会话自驱状态；不带 sessionId 返回全部。 */
    router.get('/api/goal', (c) => {
        const service = goals();
        const sessionId = c.req.query('sessionId');
        if (!sessionId) return ok(c, service.list());
        return ok(c, service.get(sessionId));
    });

    /** POST /api/goal/:sessionId/disarm — 前端「停止自驱」。 */
    router.post('/api/goal/:sessionId/disarm', (c) => {
        if (stale(c.req.param('sessionId'), c.req.query())) return fail(c, 409, '任务进度已更新，请刷新后核对');
        const view = goals().disarm(c.req.param('sessionId'));
        return view ? ok(c, view) : fail(c, 404, '该会话没有自驱循环');
    });

    router.post('/api/goal/:sessionId/pause', (c) => {
        if (stale(c.req.param('sessionId'), c.req.query())) return fail(c, 409, '任务进度已更新，请刷新后核对');
        const view = goals().pause(c.req.param('sessionId'));
        return view ? ok(c, view) : fail(c, 409, '当前没有可以暂停的后续轮次');
    });
    router.post('/api/goal/:sessionId/resume', async (c) => {
        const id = c.req.param('sessionId');
        const conversation = await getConversationStore().get(id);
        if (!conversation) return fail(c, 404, '会话不存在');
        if (conversation.approvalTurn?.pending) return fail(c, 409, '请先处理会话中的待确认操作');
        if (stale(c.req.param('sessionId'), c.req.query())) return fail(c, 409, '任务进度已更新，请刷新后核对');
        const view = goals().resume(id);
        return view ? ok(c, view) : fail(c, 409, '任务正在执行或已结束，请检查当前进度');
    });
    return router;
}
