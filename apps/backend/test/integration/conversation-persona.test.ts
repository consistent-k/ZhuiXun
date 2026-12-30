import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { createConversationStore } from '@/modules/conversations';

import { createTempData, type TempData } from '../helpers/temp-data';

const message = { id: 'm1', role: 'user' as const, content: 'hello' };

let temp: TempData;

beforeEach(async () => {
    temp = await createTempData('zhuixun-persona-conversation-');
});

afterEach(async () => {
    await temp.cleanup();
});

describe('legacy conversation styles', () => {
    it('drops only the old style on read, export, import and subsequent saves', async () => {
        const store = createConversationStore(temp.sessions);
        await store.upsert('conv', { title: '会话', createdAt: 1, messages: [message], projectId: 'p' });
        const file = path.join(temp.sessions, 'conv.json');
        const legacy = { ...JSON.parse(await readFile(file, 'utf8')), personaId: 'concise' };
        await writeFile(file, JSON.stringify(legacy));
        const reopened = createConversationStore(temp.sessions);
        expect(await reopened.get('conv')).not.toHaveProperty('personaId');
        expect((await reopened.list())[0]).not.toHaveProperty('personaId');
        expect(await reopened.exportOne('conv')).not.toHaveProperty('personaId');
        const result = await reopened.importMany([{ ...legacy, id: 'imported' }]);
        expect(result.imported).toBe(1);
        const imported = await reopened.get(result.remapped.imported ?? 'imported');
        expect(imported).not.toHaveProperty('personaId');
        expect(imported?.messages).toMatchObject([message]);
        await reopened.appendMessages('conv', [{ ...message, id: 'm2', content: 'next' }]);
        const saved = JSON.parse(await readFile(file, 'utf8'));
        expect(saved).not.toHaveProperty('personaId');
        expect(saved).toMatchObject({ projectId: 'p', messages: [message, { id: 'm2' }] });
    });
});

it('null 会话读取为缺失', async () => {
    const store = createConversationStore(temp.sessions);
    await store.upsert('empty', { title: 'empty', createdAt: 1, messages: [] });
    await writeFile(path.join(temp.sessions, 'empty.json'), 'null');
    expect(await store.get('empty')).toBeNull();
});
