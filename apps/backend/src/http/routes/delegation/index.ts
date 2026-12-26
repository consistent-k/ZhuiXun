import { Hono } from 'hono';

import { fail, ok } from '@/http/respond';
import {
    restoreBuiltinProfile,
    resetCorruptRuns,
    resetCorruptProfiles,
    ProfileError,
    profiles,
    profileInput,
    changeProfile,
    listRuns,
    cancelRun
} from '@/modules/delegation';
export function createDelegationRouter() {
    const router = new Hono();
    router.post('/api/agents/reset-corrupt', async (c) => ok(c, await resetCorruptProfiles()));
    router.post('/api/agent-runs/reset-corrupt', async (c) => ok(c, await resetCorruptRuns()));
    router.get('/api/agents', async (c) => ok(c, await profiles()));
    router.post('/api/agents/:id/restore-defaults', async (c) => {
        try {
            return ok(c, await restoreBuiltinProfile(c.req.param('id')));
        } catch (e) {
            if (e instanceof ProfileError) return fail(c, 400, e.message);
            throw e;
        }
    });
    router.put('/api/agents/:id', async (c) => {
        const parsed = profileInput.safeParse(await c.req.json().catch(() => null));
        if (!parsed.success) return fail(c, 400, '请检查智能体名称、指令、权限与预算');
        const id = c.req.param('id');
        try {
            return ok(c, await changeProfile(id === 'new' ? undefined : id, parsed.data));
        } catch (e) {
            if (e instanceof ProfileError) return fail(c, 400, e.message);
            throw e;
        }
    });
    router.delete('/api/agents/:id', async (c) => {
        try {
            return ok(c, await changeProfile(c.req.param('id')));
        } catch (e) {
            if (e instanceof ProfileError) return fail(c, 400, e.message);
            throw e;
        }
    });
    router.get('/api/agent-runs', async (c) => ok(c, await listRuns()));
    router.post('/api/agent-runs/:id/cancel', (c) =>
        cancelRun(c.req.param('id')) ? ok(c, true) : fail(c, 409, '任务已经结束')
    );
    return router;
}
