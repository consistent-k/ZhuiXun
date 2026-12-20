import { Hono } from 'hono';

import { fail, ok } from '@/http/respond';
import { getConversationStore } from '@/modules/conversations';
import { getGoalService } from '@/modules/goal';

/**
 * 自驱循环路由（薄路由）：查询状态 / 手动解除。
 * 开启走会话内 `GoalArm` 工具（需要模型判断是否值得自驱）；前端可暂停、继续或停止。
 */
export function createGoalRouter(): Hono {
    const router = new Hono();

    /** GET /api/goal?sessionId=xxx — 取某会话自驱状态；不带 sessionId 返回全部。 */
    router.get('/api/goal', (c) => {
        const service = getGoalService();
        const sessionId = c.req.query('sessionId');
        if (!sessionId) return ok(c, service.list());
        return ok(c, service.get(sessionId));
    });

    /** POST /api/goal/:sessionId/disarm — 前端「停止自驱」。 */
    router.post('/api/goal/:sessionId/disarm', (c) => {
        const view = getGoalService().disarm(c.req.param('sessionId'));
        return view ? ok(c, view) : fail(c, 404, '该会话没有自驱循环');
    });

    router.post('/api/goal/:sessionId/pause', (c) => {
        const view = getGoalService().pause(c.req.param('sessionId'));
        return view ? ok(c, view) : fail(c, 409, '当前没有可以暂停的后续轮次');
    });
    router.post('/api/goal/:sessionId/resume', async (c) => {
        const id = c.req.param('sessionId');
        const conversation = await getConversationStore().get(id);
        if (!conversation) return fail(c, 404, '会话不存在');
        if (conversation.approvalTurn?.pending) return fail(c, 409, '请先处理会话中的待确认操作');
        const view = getGoalService().resume(id);
        return view ? ok(c, view) : fail(c, 409, '任务正在执行或已结束，请检查当前进度');
    });
    return router;
}
