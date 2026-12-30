import fs from 'node:fs/promises';
import path from 'node:path';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import type { CompactionCheckpoint, ConversationUpsert, IConversationService, TurnMeta } from '@/modules/conversations';
import { createConversationStore } from '@/modules/conversations';

import type { TempData } from '../helpers/temp-data';
import { createTempData } from '../helpers/temp-data';

let temp: TempData;
let store: IConversationService;
const origin = () => ({ kind: 'channel' as const, channelId: 'telegram', imUserId: 'synthetic-user' });
const input = (): ConversationUpsert => ({
    title: 'Original',
    createdAt: 10,
    origin: origin(),
    messages: [{ id: 'u1', role: 'user', content: 'Original', parts: [{ type: 'text', text: 'Original' }] }],
    roots: [{ path: '/original' }]
});
beforeEach(async () => {
    temp = await createTempData('zhuixun-conversation-ownership-');
    store = createConversationStore(temp.sessions);
});
afterEach(async () => {
    await temp.cleanup();
});

async function expectOriginalIndex() {
    const check = async (service: IConversationService) => {
        expect((await service.list()).find((m) => m.id === 's')).toMatchObject({ title: 'Original', origin: origin() });
    };
    await check(store);
    await store.upsert('other', { title: 'Other', createdAt: 10, messages: [] });
    await check(createConversationStore(temp.sessions));
}

describe('conversation cache ownership', () => {
    for (const source of ['disk', 'rebuild'] as const) {
        it.each([undefined, null, 'project'])(`isolates ${source} list snapshots for project %s`, async (projectId) => {
            await store.upsert('s', { ...input(), projectId: projectId ?? undefined });
            if (source === 'rebuild') await fs.rm(path.join(temp.sessions, 'index.json'));
            store = createConversationStore(temp.sessions);
            const result = await store.list(projectId);
            result[0]!.title = 'Polluted';
            result[0]!.origin!.imUserId = 'polluted';
            result.push({ ...result[0]!, id: 'injected' });
            await expectOriginalIndex();
            expect(await store.list()).toHaveLength(2);
        });
    }

    it.each(['upsert', 'append', 'project', 'model', 'title', 'truncate'] as const)(
        'isolates the %s metadata result from later index persistence',
        async (operation) => {
            await store.upsert('s', input());
            const actions = {
                upsert: () => store.upsert('s', input()),
                append: () => store.appendMessages('s', []),
                project: () => store.updateProjectId('s', 'project'),
                model: () => store.updateModelRef('s', 'provider/model'),
                title: () => store.updateTitle('s', 'Original'),
                truncate: () => store.truncateFrom('s', 'u1')
            };
            const result = await actions[operation]();
            expect(result).not.toBeNull();
            result!.title = 'Polluted';
            result!.origin!.imUserId = 'polluted';
            await expectOriginalIndex();
        }
    );
});

describe('conversation asynchronous input ownership', () => {
    it.each(['upsert', 'append', 'import'] as const)(
        'preserves opaque tool output JSON semantics through %s',
        async (operation) => {
            const opaquePart = {
                type: 'tool-fixture',
                toolCallId: 'tool-1',
                state: 'output-available',
                input: {},
                output: {
                    answer: 'raw',
                    toJSON() {
                        return { answer: 'serialized' };
                    }
                }
            };
            const messages = [
                {
                    id: 'a1',
                    role: 'assistant' as const,
                    content: 'Answer',
                    parts: [opaquePart],
                    metadata: { keep: 'yes', ignored: () => 'not persisted' }
                }
            ];
            const approvalTurn: TurnMeta['approvalTurn'] = {
                turnId: 'opaque-turn',
                mode: 'ask',
                pending: { id: 'pending', parts: [opaquePart] }
            };
            if (operation === 'upsert') await store.upsert('s', { ...input(), messages });
            else if (operation === 'append') await store.appendMessages('s', messages, { approvalTurn });
            else await store.importMany([{ ...input(), id: 's', messages }]);
            const saved = (await store.get('s'))!;
            expect(saved.messages[0]).toMatchObject({
                parts: [{ ...opaquePart, output: { answer: 'serialized' } }],
                metadata: { keep: 'yes' }
            });
            expect(saved.messages[0]!.metadata).toEqual({ keep: 'yes' });
            if (operation === 'append')
                expect(saved.approvalTurn?.pending?.parts).toEqual([
                    { ...opaquePart, output: { answer: 'serialized' } }
                ]);
        }
    );

    it('does not JSON-normalize strict compaction expectations', async () => {
        await store.upsert('s', input());
        const expected = (await store.get('s'))!;
        expected.messages[0]!.metadata = undefined;
        await expect(
            store.updateCompaction(
                's',
                {
                    summary: 'Stale expectation',
                    boundaryMessageId: 'u1',
                    createdAt: 10,
                    summarizedCount: 0
                },
                { expected }
            )
        ).resolves.toBe(false);
        expect((await store.get('s'))?.compaction).toBeUndefined();
    });

    it('captures upsert messages, origin and roots before enqueueing', async () => {
        const value = input();
        const pending = store.upsert('s', value);
        value.title = 'Polluted';
        value.origin!.imUserId = 'polluted';
        value.messages[0]!.content = 'Polluted';
        (value.messages[0]!.parts![0] as { text: string }).text = 'Polluted';
        value.roots![0]!.path = '/polluted';
        await pending;
        await expect(createConversationStore(temp.sessions).get('s')).resolves.toMatchObject(input());
    });

    it('captures appended messages and approval metadata before enqueueing', async () => {
        const messages = input().messages;
        const meta: TurnMeta = {
            title: 'Original',
            roots: [{ path: '/original' }],
            approvalTurn: {
                turnId: 'original-turn',
                mode: 'ask',
                pending: { id: 'pending', parts: [{ type: 'text', text: 'Original' }] }
            }
        };
        const expected = structuredClone({ messages, ...meta });
        const pending = store.appendMessages('s', messages, meta);
        messages[0]!.content = 'Polluted';
        (messages[0]!.parts![0] as { text: string }).text = 'Polluted';
        meta.title = 'Polluted';
        meta.roots![0]!.path = '/polluted';
        meta.approvalTurn!.turnId = 'polluted-turn';
        meta.approvalTurn!.pending!.parts!.push({ type: 'text', text: 'Polluted' });
        await pending;
        await expect(store.get('s')).resolves.toMatchObject(expected);
    });

    it('captures automatic-title options before enqueueing', async () => {
        await store.upsert('s', input());
        const opts = { auto: true };
        const pending = store.updateTitle('s', 'Original', opts);
        opts.auto = false;
        await pending;
        await expect(store.get('s')).resolves.toMatchObject({ titleAuto: true });
    });

    it('captures compaction checkpoint, expected history and manual marker together', async () => {
        await store.upsert('s', input());
        await store.appendMessages('s', [{ id: 'a1', role: 'assistant', content: 'Answer' }]);
        const expected = (await store.get('s'))!;
        const checkpoint: CompactionCheckpoint = {
            summary: 'Original',
            boundaryMessageId: 'u1',
            createdAt: 10,
            summarizedCount: 0
        };
        const manualMarker = { summarizedCount: 0, keptCount: 2, tokensBefore: 100, tokensAfter: 10 };
        const pending = store.updateCompaction('s', checkpoint, { expected, manualMarker });
        checkpoint.summary = 'Polluted';
        expected.messages[0]!.content = 'Polluted';
        manualMarker.tokensAfter = 999;
        await expect(pending).resolves.toBe(true);
        const saved = (await store.get('s'))!;
        expect(saved.compaction?.summary).toBe('Original');
        expect(saved.messages.at(-1)?.metadata).toMatchObject({ manualCompaction: { tokensAfter: 10 } });
    });

    it('captures a validated import batch before its first asynchronous lookup', async () => {
        const imported = [{ ...input(), id: 's', version: 1, updatedAt: 10 }];
        const pending = store.importMany(imported);
        imported[0]!.messages[0]!.content = 'Polluted';
        imported[0]!.origin!.imUserId = 'polluted';
        imported[0]!.roots![0]!.path = '/polluted';
        await expect(pending).resolves.toMatchObject({ imported: 1 });
        await expect(store.get('s')).resolves.toMatchObject(input());
    });
});
