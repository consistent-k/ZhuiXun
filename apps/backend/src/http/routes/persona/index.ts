import { Hono, type Context } from 'hono';
import { z } from 'zod';

import { fail, ok } from '@/http/respond';
import {
    createPersona,
    deletePersona,
    listPersonas,
    PersonaError,
    setDefaultPersona,
    updatePersona
} from '@/modules/persona';
import { getLogger } from '@/platform/logging/index';

const createSchema = z.object({
    name: z.string(),
    description: z.string().optional(),
    instruction: z.string()
});

const updateSchema = createSchema.partial();

const defaultSchema = z.object({
    defaultId: z.string().min(1)
});

function personaError(c: Context, error: unknown) {
    if (error instanceof PersonaError) {
        return fail(c, error.status, error.message, error.status);
    }
    getLogger('Persona').error('风格配置操作失败', { err: error });
    return fail(c, 500, '风格配置操作失败，请查看后端日志');
}

/** 风格配置 REST：设置页默认选择与自定义风格 CRUD。 */
export function createPersonaRouter() {
    const router = new Hono();

    router.get('/api/personas', (c) => {
        return ok(c, listPersonas());
    });

    router.post('/api/personas', async (c) => {
        const parsed = createSchema.safeParse(await c.req.json().catch(() => null));
        if (!parsed.success) return fail(c, 400, '请求参数不合法');
        try {
            return ok(c, createPersona(parsed.data));
        } catch (error) {
            return personaError(c, error);
        }
    });

    // 静态路径必须先于 /:id 注册，避免 default 被参数路由捕获。
    router.put('/api/personas/default', async (c) => {
        const parsed = defaultSchema.safeParse(await c.req.json().catch(() => null));
        if (!parsed.success) return fail(c, 400, '请求参数不合法');
        try {
            return ok(c, setDefaultPersona(parsed.data.defaultId));
        } catch (error) {
            return personaError(c, error);
        }
    });

    router.put('/api/personas/:id', async (c) => {
        const parsed = updateSchema.safeParse(await c.req.json().catch(() => null));
        if (!parsed.success) return fail(c, 400, '请求参数不合法');
        try {
            return ok(c, updatePersona(c.req.param('id'), parsed.data));
        } catch (error) {
            return personaError(c, error);
        }
    });

    router.delete('/api/personas/:id', (c) => {
        try {
            return ok(c, deletePersona(c.req.param('id')));
        } catch (error) {
            return personaError(c, error);
        }
    });

    return router;
}
