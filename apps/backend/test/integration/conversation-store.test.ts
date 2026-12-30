import fs from 'node:fs/promises';
import path from 'node:path';

import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import type { CompactionCheckpoint, IConversationService, StoredMessage } from '@/modules/conversations';
import {
    ConversationConflictError,
    createCheckpointStore,
    createConversationStore,
    deriveTitleFromMessages,
    isValidConversationId
} from '@/modules/conversations';
import { createTaskStore } from '@/modules/tasks';

import { setEnv } from '../helpers/env';
import type { TempData } from '../helpers/temp-data';
import { createTempData } from '../helpers/temp-data';

const message = (id: string, content = id, timestamp?: number): StoredMessage => ({
    id,
    role: 'user',
    content,
    ...(timestamp === undefined ? {} : { timestamp })
});
const checkpoint: CompactionCheckpoint = {
    summary: 'earlier context',
    boundaryMessageId: 'm2',
    createdAt: 1_735_000_000_000,
    summarizedCount: 2,
    tokensBefore: 12_345
};

let temp: TempData;
let taskTemp: TempData;
let store: IConversationService;
let restoreEnv: () => void;

beforeAll(async () => {
    taskTemp = await createTempData('zhuixun-conversation-tasks-');
    restoreEnv = setEnv({ TASKS_USER_DIR: taskTemp.tasks });
});
beforeEach(async () => {
    temp = await createTempData('zhuixun-conversation-');
    store = createConversationStore(temp.sessions);
});
afterEach(async () => {
    vi.restoreAllMocks();
    await temp.cleanup();
});
afterAll(async () => {
    restoreEnv();
    await taskTemp.cleanup();
});

async function save(id = 'conversation-1', projectId?: string) {
    return store.upsert(id, { title: id, createdAt: 10, messages: [message('m1', 'hello', 11)], projectId });
}

describe('ConversationStore persistence', () => {
    it('重启恢复会话选择，迟到的建档与流式写入不能覆盖切换或清空', async () => {
        const input = { title: 'model', messages: [message('m')], modelRef: 'one/org/a' };
        await store.upsert('draft', input);
        await store.appendMessages('stream', input.messages, { modelRef: 'one/org/a' });
        await save('follow');
        await store.updateModelRef('draft', 'two/b', 'one/org/a');
        await store.upsert('draft', input);
        await expect(store.updateModelRef('draft', null, 'one/org/a')).rejects.toBeInstanceOf(
            ConversationConflictError
        );
        const reopened = createConversationStore(temp.sessions);
        expect((await reopened.get('draft'))?.modelRef).toBe('two/b');
        expect((await reopened.list()).find((v) => v.id === 'stream')?.modelRef).toBe('one/org/a');
        expect((await reopened.get('follow'))?.modelRef).toBeUndefined();
        await reopened.updateModelRef('draft', null, 'two/b');
        await reopened.appendMessages('draft', [message('late')], { initialSettingsOnly: true, modelRef: 'two/b' });
        expect((await createConversationStore(temp.sessions).get('draft'))?.modelRef).toBeUndefined();
    });
    it('提供方改名、移除模型和删除仅更新对应引用，保留多段模型 ID', async () => {
        await store.upsert('a', { title: 'A', messages: [], modelRef: 'old/org/a' });
        await store.upsert('b', { title: 'B', messages: [], modelRef: 'old/b' });
        await store.upsert('c', { title: 'C', messages: [], modelRef: 'other/c' });
        await store.reconcileModels('old', { name: 'new', models: ['org/a'] });
        const reopened = createConversationStore(temp.sessions);
        expect((await reopened.get('a'))?.modelRef).toBe('new/org/a');
        expect((await reopened.get('b'))?.modelRef).toBeUndefined();
        await reopened.reconcileModels('new');
        expect((await reopened.get('a'))?.modelRef).toBeUndefined();
        expect((await reopened.get('c'))?.modelRef).toBe('other/c');
    });
    it('starts empty, validates ids, and derives bounded titles from the first user message', async () => {
        await expect(store.list()).resolves.toEqual([]);
        await expect(store.readHistory()).resolves.toEqual([]);
        expect(isValidConversationId('session_1-good')).toBe(true);
        expect(isValidConversationId('../escape')).toBe(false);
        expect(deriveTitleFromMessages([])).toBe('新会话');
        expect(deriveTitleFromMessages([message('m', '   ')])).toBe('新会话');
        expect(deriveTitleFromMessages([message('m', '  abc  ')])).toBe('abc');
        expect(deriveTitleFromMessages([message('m', 'a'.repeat(21))])).toBe(`${'a'.repeat(20)}...`);
        await expect(store.get('../escape')).resolves.toBeNull();
        await expect(store.upsert('../escape', { title: '', createdAt: 0, messages: [] })).rejects.toThrow(
            '非法会话 id'
        );
        await expect(store.appendMessages('../escape', [])).rejects.toThrow('非法会话 id');
        await expect(store.updateTitle('../escape', 'title')).resolves.toBeNull();
        await expect(store.updateProjectId('../escape', null)).resolves.toBeNull();
        await expect(store.truncateFrom('../escape', 'm')).resolves.toBeNull();
        await expect(store.updateCompaction('../escape', checkpoint)).resolves.toBe(false);
        await expect(store.delete('../escape')).resolves.toBeUndefined();
        await expect(store.exportOne('missing')).resolves.toBeNull();
    });

    it('serializes concurrent writes and keeps original timestamps while merging message ids', async () => {
        await Promise.all([
            store.appendMessages('s', [message('m1', 'initial', 11)]),
            store.appendMessages('s', [message('m2', 'answer', 22)]),
            store.appendMessages('s', [message('m1', 'revised', 99), message('m3')])
        ]);
        const saved = await store.get('s');
        expect(saved?.title).toBe('initial');
        expect(saved?.messages).toEqual([
            message('m1', 'revised', 11),
            message('m2', 'answer', 22),
            expect.objectContaining({ id: 'm3', timestamp: expect.any(Number) })
        ]);
        expect((await createConversationStore(temp.sessions).list()).map((m) => m.id)).toEqual(['s']);
        expect((await store.readHistory()).map((e) => e.messageCount)).toEqual([1, 2, 3]);
    });

    it.each([
        ['next', 'provider/next'],
        [null, null]
    ] as const)('late saves preserve project %s and model %s after restart', async (project, model) => {
        const initial = { title: '测试', projectId: 'old', modelRef: 'provider/old', messages: [message('one')] };
        await store.upsert('s', initial);
        await Promise.all([
            store.updateProjectId('s', project),
            store.updateModelRef('s', model),
            store.upsert('s', { ...initial, messages: [message('one'), message('two')] }),
            store.appendMessages('s', [message('three')], {
                initialSettingsOnly: true,
                projectId: 'old',
                modelRef: 'provider/old'
            })
        ]);
        const reopened = createConversationStore(temp.sessions);
        const saved = await reopened.get('s');
        expect(saved?.messages.map((m) => m.id)).toEqual(['one', 'two', 'three']);
        expect(saved?.projectId).toBe(project ?? undefined);
        expect(saved?.modelRef).toBe(model ?? undefined);
        const list = await reopened.list(project);
        expect(list.map((m) => m.id)).toEqual(['s']);
        expect(list[0]?.modelRef).toBe(model ?? undefined);
        expect(await reopened.list('old')).toEqual([]);
    });

    it('首轮标题在写入队列中尊重手动命名，后续仍允许用户再次改名', async () => {
        await save('s');
        const [, late] = await Promise.all([
            store.updateTitle('s', '用户指定', { auto: true }),
            store.updateTitle('s', '迟到的候选标题', { auto: true, onlyIfUnlocked: true })
        ]);
        expect(late).toBeNull();
        const reopened = createConversationStore(temp.sessions);
        expect((await reopened.get('s'))?.title).toBe('用户指定');
        expect((await reopened.list())[0]?.title).toBe('用户指定');
        expect((await reopened.updateTitle('s', '再次改名', { auto: true }))?.title).toBe('再次改名');
    });

    it('只拒绝同字段的过期提交，允许独立修改与相同目标的重试', async () => {
        await save('s');
        const results = await Promise.allSettled([
            store.updateProjectId('s', 'one', null),
            store.updateProjectId('s', 'two', null),
            store.updateModelRef('s', 'provider/next', null),
            store.updateTitle('s', '新标题', { auto: true, expected: 's' })
        ]);
        expect(results.map((r) => r.status)).toEqual(['fulfilled', 'rejected', 'fulfilled', 'fulfilled']);
        await expect(store.updateProjectId('s', 'one', null)).resolves.toMatchObject({ projectId: 'one' });
        await expect(store.updateModelRef('s', null, 'old')).rejects.toBeInstanceOf(ConversationConflictError);
        await expect(store.updateTitle('s', '覆盖', { auto: true, expected: 's' })).rejects.toBeInstanceOf(
            ConversationConflictError
        );
        expect((await createConversationStore(temp.sessions).list())[0]).toMatchObject({
            title: '新标题',
            projectId: 'one',
            modelRef: 'provider/next'
        });
    });

    it('并发追加按服务端顺序合并，迟到的空建档不清空记录，重复消息不重复写入', async () => {
        await save('s');
        const base = { title: '示例', baseMessageIds: ['m1'] };
        await store.appendMessages('s', [message('peer'), message('local')]);
        const saved = await store.upsert('s', {
            ...base,
            messages: [message('m1'), message('local'), message('answer')]
        });
        expect(saved.mergedMessages?.map((m) => m.id)).toEqual(['m1', 'peer', 'local', 'answer']);
        expect(saved.mergedMessages?.[0]?.content).toBe('hello');
        await store.upsert('s', { title: '空建档', baseMessageIds: [], messages: [] });
        expect((await createConversationStore(temp.sessions).get('s'))?.messages).toEqual(saved.mergedMessages);
    });

    it('整单保存不能静默删除用户消息或恢复回滚后的旧历史', async () => {
        await save('s');
        await store.appendMessages('s', [message('m2')]);
        const stale = { title: '旧页面', baseMessageIds: ['m1', 'm2'], messages: [message('m1'), message('m2')] };
        await expect(store.upsert('s', { ...stale, messages: [message('m1')] })).rejects.toBeInstanceOf(
            ConversationConflictError
        );
        await store.truncateFrom('s', 'm2');
        await expect(store.upsert('s', stale)).rejects.toBeInstanceOf(ConversationConflictError);
        expect((await store.get('s'))?.messages.map((m) => m.id)).toEqual(['m1']);
    });

    it('允许重生成末条助手消息，其他窗口追加后拒绝冲突替换', async () => {
        await save('s');
        const answer = (id: string) => ({ ...message(id), role: 'assistant' as const });
        await store.appendMessages('s', [answer('first'), answer('replacement')]);
        const result = await store.upsert('s', {
            title: '重试',
            baseMessageIds: ['m1', 'first'],
            messages: [message('m1'), answer('replacement')]
        });
        expect(result.mergedMessages).toBeUndefined();
        await store.appendMessages('s', [message('peer')]);
        await expect(
            store.upsert('s', {
                title: '重试',
                baseMessageIds: ['m1', 'replacement'],
                messages: [message('m1'), answer('next')]
            })
        ).rejects.toBeInstanceOf(ConversationConflictError);
        expect((await store.get('s'))?.messages.map((m) => m.id)).toEqual(['m1', 'replacement', 'peer']);
    });

    it('preserves timestamps, origin, compaction, frozen roots and AI title across upserts', async () => {
        const roots = [{ path: temp.root, primary: true }];
        const origin = { kind: 'channel' as const, channelId: 'telegram', imUserId: 'test-user' };
        await store.upsert('s', { title: 'first', createdAt: 10, messages: [message('m1', 'old', 11)], roots, origin });
        await store.updateTitle('s', ' AI title ', { auto: true });
        await store.updateCompaction('s', checkpoint);
        await store.upsert('s', {
            title: 'stale UI title',
            createdAt: 0,
            messages: [message('m1', 'new', 99), message('m2', 'new', 22)],
            roots: [{ path: '/not-the-original', primary: true }]
        });
        await store.appendMessages('s', [message('m2', 'latest', 33)], {
            title: 'also stale',
            roots: [{ path: '/other' }],
            projectId: 'p'
        });
        await expect(store.get('s')).resolves.toMatchObject({
            title: 'AI title',
            titleAuto: true,
            createdAt: 10,
            projectId: 'p',
            origin,
            roots,
            compaction: checkpoint,
            messages: [message('m1', 'new', 11), message('m2', 'latest', 22)]
        });
        await expect(createConversationStore(temp.sessions).list()).resolves.toMatchObject([
            { title: 'AI title', titleAuto: true, origin }
        ]);
    });

    it('fills new timestamps and appends legacy messages without timestamps', async () => {
        await fs.mkdir(temp.sessions, { recursive: true });
        await fs.writeFile(
            path.join(temp.sessions, 'legacy.json'),
            JSON.stringify({
                version: 1,
                id: 'legacy',
                title: 'legacy',
                createdAt: 1,
                updatedAt: 1,
                messages: [message('m1')]
            })
        );
        await store.appendMessages('legacy', [message('m1', 'filled', 7), message('m2')], {
            title: 'renamed',
            roots: [{ path: temp.root }]
        });
        await expect(store.get('legacy')).resolves.toMatchObject({
            title: 'renamed',
            roots: [{ path: temp.root }],
            messages: [message('m1', 'filled', 7), expect.objectContaining({ id: 'm2', timestamp: expect.any(Number) })]
        });
        await store.upsert('new', { title: 'new', createdAt: 0, messages: [message('m')] });
        await expect(store.get('new')).resolves.toMatchObject({
            createdAt: expect.any(Number),
            messages: [expect.objectContaining({ timestamp: expect.any(Number) })]
        });
    });

    it('filters project buckets, moves conversations and updates explicit titles', async () => {
        vi.spyOn(Date, 'now').mockReturnValueOnce(100).mockReturnValueOnce(200);
        await save('a', 'p');
        await save('b');
        expect((await store.list()).map((m) => m.id)).toEqual(['b', 'a']);
        expect((await store.list('p')).map((m) => m.id)).toEqual(['a']);
        expect((await store.list(null)).map((m) => m.id)).toEqual(['b']);
        await expect(store.updateProjectId('a', null)).resolves.toMatchObject({ id: 'a', projectId: undefined });
        await expect(store.list('')).resolves.toHaveLength(2);
        await expect(store.updateTitle('a', ' manual ')).resolves.toMatchObject({ title: 'manual' });
        await expect(store.updateTitle('a', ' ')).resolves.toBeNull();
        await expect(store.updateTitle('missing', 'ok')).resolves.toBeNull();
        await expect(store.updateProjectId('missing', 'p')).resolves.toBeNull();
    });

    it('serializes overlapping metadata edits while preserving messages and index fields', async () => {
        await save('s');
        const before = (await store.get('s'))!;
        await Promise.all([
            store.updateProjectId('s', 'moved'),
            store.updateModelRef('s', 'provider/next'),
            store.updateTitle('s', ' Renamed ', { auto: true })
        ]);
        const expected = { id: 's', projectId: 'moved', modelRef: 'provider/next', title: 'Renamed', titleAuto: true };
        await expect(store.get('s')).resolves.toMatchObject({ ...expected, messages: before.messages });
        await expect(store.list('moved')).resolves.toMatchObject([expected]);
    });

    it('updates compaction without changing ordering or timestamps, then truncates messages', async () => {
        await save('s');
        await store.appendMessages('s', [message('m2'), message('m3')]);
        const before = await store.get('s');
        const indexBefore = await fs.readFile(path.join(temp.sessions, 'index.json'), 'utf8');
        await store.updateCompaction('s', checkpoint);
        await expect(store.get('s')).resolves.toMatchObject({ updatedAt: before!.updatedAt, compaction: checkpoint });
        expect(await fs.readFile(path.join(temp.sessions, 'index.json'), 'utf8')).toBe(indexBefore);
        await expect(store.updateCompaction('missing', checkpoint)).resolves.toBe(false);
        await expect(store.truncateFrom('missing', 'm1')).resolves.toBeNull();
        await expect(store.truncateFrom('s', 'missing')).resolves.toBeNull();
        await expect(store.truncateFrom('s', 'm2')).resolves.toMatchObject({ id: 's' });
        expect((await store.get('s'))?.messages.map((m) => m.id)).toEqual(['m1']);
        expect((await store.readHistory()).at(-1)).toMatchObject({ event: 'save', messageCount: 1 });
    });

    it('commits a manual marker with the checkpoint and rejects stale checkpoints and rewound history', async () => {
        const id = 'compact-race';
        const marker = { summarizedCount: 2, keptCount: 2, tokensBefore: 100, tokensAfter: 20 };
        await store.appendMessages(id, [
            message('u1'),
            { ...message('a1'), role: 'assistant' },
            message('u2'),
            { ...message('a2'), role: 'assistant', metadata: { compaction: marker } }
        ]);
        const expected = (await store.get(id))!;
        const next = { ...checkpoint, boundaryMessageId: 'u2' };
        await expect(store.updateCompaction(id, next, { expected, manualMarker: marker })).resolves.toBe(true);
        const saved = (await store.get(id))!;
        expect(saved.compaction).toEqual(next);
        expect(saved.messages.at(-1)?.metadata).toEqual({ compaction: marker, manualCompaction: marker });
        await expect(store.updateCompaction(id, { ...next, summary: 'stale' }, { expected })).resolves.toBe(false);
        await store.truncateFrom(id, 'a2');
        await expect(store.updateCompaction(id, next, { expected: saved, manualMarker: marker })).resolves.toBe(false);
        expect((await store.get(id))?.messages.map((m) => m.id)).toEqual(['u1', 'a1', 'u2']);
    });

    it('rebuilds a missing or syntactically corrupt index and isolates corrupt files', async () => {
        await save('good');
        await fs.writeFile(path.join(temp.sessions, 'bad.json'), '{');
        await fs.writeFile(path.join(temp.sessions, 'notes.txt'), 'ignore');
        for (const index of [undefined, '{']) {
            if (index === undefined) await fs.rm(path.join(temp.sessions, 'index.json'));
            else await fs.writeFile(path.join(temp.sessions, 'index.json'), index);
            await expect(createConversationStore(temp.sessions).list()).resolves.toMatchObject([{ id: 'good' }]);
        }
        await expect(store.get('bad')).rejects.toThrow();
    });

    it.each(['{}', 'null', '[null]', '[{"id":"../escape"}]'])(
        'rebuilds structurally invalid index %s without publishing corrupt metadata',
        async (index) => {
            await save('good');
            await fs.writeFile(path.join(temp.sessions, 'index.json'), index);
            await fs.writeFile(path.join(temp.sessions, 'invalid.json'), '{}');
            await fs.writeFile(path.join(temp.sessions, 'null.json'), 'null');
            await expect(createConversationStore(temp.sessions).list()).resolves.toMatchObject([{ id: 'good' }]);
            await expect(createConversationStore(temp.sessions).list()).resolves.toHaveLength(1);
        }
    );

    it('skips corrupt and structurally invalid history records without losing valid events', async () => {
        await save('s');
        const [event] = await store.readHistory();
        await fs.appendFile(path.join(temp.sessions, 'history.jsonl'), '\n{bad\nnull\n123\n{}\n{"event":"other"}\n');
        await expect(store.readHistory()).resolves.toEqual([event]);
        await fs.rm(path.join(temp.sessions, 'history.jsonl'));
        await fs.mkdir(path.join(temp.sessions, 'history.jsonl'));
        await expect(store.readHistory()).rejects.toThrow();
        await expect(save('later')).resolves.toMatchObject({ id: 'later' });
    });

    it('does not publish an index cache on failed persistence and recovers its write queue', async () => {
        await save('first');
        const indexFile = path.join(temp.sessions, 'index.json');
        await fs.rm(indexFile);
        await fs.mkdir(indexFile);
        await expect(save('second')).rejects.toThrow();
        expect((await store.list()).map((m) => m.id).sort()).toEqual(['first', 'second']);
        await fs.rm(indexFile, { recursive: true });
        await save('third');
        expect((await store.list()).map((m) => m.id).sort()).toEqual(['first', 'second', 'third']);
        await expect(createConversationStore(temp.sessions).list()).resolves.toHaveLength(3);
    });

    it('propagates unreadable root failures and leaves the queue usable', async () => {
        await fs.writeFile(temp.sessions, 'not a directory');
        await expect(store.list()).rejects.toThrow();
        await expect(save()).rejects.toThrow();
        await fs.rm(temp.sessions);
        await expect(save()).resolves.toMatchObject({ id: 'conversation-1' });
    });
});

describe('ConversationStore import, export and removal', () => {
    it('preserves compaction checkpoints across export and import', async () => {
        const target = createConversationStore(path.join(temp.root, 'target'));
        await store.upsert('s', {
            title: 'Imported',
            createdAt: checkpoint.createdAt,
            messages: [message('m1'), message('m2')],
            compaction: checkpoint
        });
        const exported = await store.exportAll();
        expect(exported).toMatchObject({ version: 1, exportedAt: expect.any(Number) });
        await expect(target.importMany(exported.conversations)).resolves.toEqual({ imported: 1, remapped: {} });
        await expect(target.get('s')).resolves.toMatchObject({ compaction: checkpoint });
        await expect(store.exportOne('s')).resolves.toEqual(exported.conversations[0]);
    });

    it('并发导入相同标识时两个会话都保留，并向各自窗口返回实际标识', async () => {
        const titles = ['窗口一', '窗口二'];
        const results = await Promise.all(
            titles.map((title) => store.importMany([{ id: 'same', title, messages: [message('m', title)] }]))
        );
        const ids = results.map(({ remapped }) => remapped.same ?? 'same');
        expect(new Set(ids).size).toBe(2);
        expect(ids).toContain('same');
        for (const [i, id] of ids.entries()) {
            expect(await store.get(id)).toMatchObject({ title: titles[i], messages: [{ content: titles[i] }] });
        }
    });

    it('导入特殊字符串标识时能通过 JSON 取得冲突映射', async () => {
        const row = { id: '__proto__', title: '导入', messages: [] };
        await store.importMany([row]);
        const result = await store.importMany([row]);
        const id = JSON.parse(JSON.stringify(result)).remapped[row.id];
        expect(id).toEqual(expect.any(String));
        expect(await store.get(id)).toMatchObject({ title: row.title });
    });

    it('remaps conflicting and unsafe ids, ignores invalid rows and normalizes optional metadata', async () => {
        await save('s');
        const raw = {
            id: 's',
            title: 'import',
            messages: [],
            titleAuto: true,
            projectId: 'p',
            roots: [{ path: temp.root }],
            compaction: checkpoint
        };
        const result = await store.importMany([
            null,
            1,
            {},
            { id: 1, title: 'bad', messages: [] },
            { id: 'bad', title: 'bad' },
            raw,
            { ...raw, id: '../unsafe', createdAt: 123 },
            {
                id: 'new',
                title: 'new',
                messages: [],
                titleAuto: 'bad',
                projectId: 2,
                roots: {},
                compaction: { ...checkpoint, createdAt: 'bad' }
            }
        ]);
        expect(result.imported).toBe(3);
        expect(Object.keys(result.remapped).sort()).toEqual(['../unsafe', 's']);
        for (const id of Object.values(result.remapped)) expect(isValidConversationId(id)).toBe(true);
        await expect(store.get(result.remapped.s)).resolves.toMatchObject({
            title: 'import',
            titleAuto: true,
            projectId: 'p',
            roots: raw.roots,
            compaction: checkpoint
        });
        await expect(store.get(result.remapped['../unsafe'])).resolves.toMatchObject({ createdAt: 123 });
        const normalized = await store.get('new');
        expect(normalized?.titleAuto).toBeUndefined();
        expect(normalized?.projectId).toBeUndefined();
        expect(normalized?.roots).toBeUndefined();
        expect(normalized?.compaction).toBeUndefined();
        await expect(store.importMany({})).resolves.toEqual({ imported: 0, remapped: {} });
    });

    it.each([null, {}, { ...checkpoint, summarizedCount: 'bad' }, { ...checkpoint, boundaryMessageId: 1 }])(
        'drops malformed imported compaction %j',
        async (compaction) => {
            await store.importMany([{ id: 's', title: 't', messages: [], compaction }]);
            expect((await store.get('s'))?.compaction).toBeUndefined();
        }
    );

    it('保留索引并重映射与文件名或固定接口重名的导入记录', async () => {
        const ids = ['index', 'INDEX', 'export', 'history'];
        for (const id of ids.slice(0, 2)) await expect(save(id)).rejects.toThrow('非法会话 id');
        const { remapped } = await store.importMany(ids.map((id) => ({ id, title: id, messages: [message('m')] })));
        const reopened = createConversationStore(temp.sessions);
        expect(await reopened.list()).toHaveLength(ids.length);
        for (const id of ids) {
            expect(remapped[id]).not.toBe(id);
            expect(await reopened.get(remapped[id])).toMatchObject({ title: id, messages: [{ id: 'm' }] });
        }
    });

    it('大批导出限制并发，保留索引顺序，读取异常后仍可再次保存和导出', async () => {
        for (let i = 0; i < 19; i++) await save('row' + i);
        const expected = (await store.list()).map(({ id }) => id);
        const read = store.get.bind(store);
        let active = 0;
        let peak = 0;
        const spy = vi.spyOn(store, 'get').mockImplementation(async (id) => {
            peak = Math.max(peak, ++active);
            try {
                if (id === expected[0]) throw new Error('读取失败');
                return await read(id);
            } finally {
                active--;
            }
        });
        try {
            await expect(store.exportAll()).rejects.toThrow('读取失败');
            expect(active).toBe(0);
            expect(peak).toBeGreaterThan(1);
            expect(peak).toBeLessThanOrEqual(8);
        } finally {
            spy.mockRestore();
        }
        await save('extra');
        const snapshot = await store.exportAll();
        expect(snapshot.conversations.map(({ id }) => id)).toEqual((await store.list()).map(({ id }) => id));
        expect(snapshot.conversations).toHaveLength(20);
    });

    it('导出先于删除入队时保留完整快照，并独立统计磁盘缺失项', async () => {
        await save('first');
        await save('second');
        await save('missing');
        await fs.rm(path.join(temp.sessions, 'missing.json'));
        const [snapshot] = await Promise.all([store.exportAll(), store.delete('second')]);
        expect(snapshot.skipped).toBe(1);
        expect(snapshot.conversations.map((conv) => conv.id).sort()).toEqual(['first', 'second']);
        expect((await store.exportAll()).conversations.map((conv) => conv.id)).toEqual(['first']);
    });

    it('accepts checkpoints without optional token counts and skips missing export files', async () => {
        await store.importMany([
            { id: 's', title: 't', messages: [], updatedAt: 12, compaction: { ...checkpoint, tokensBefore: 'bad' } }
        ]);
        expect((await store.get('s'))?.compaction).toEqual({ ...checkpoint, tokensBefore: undefined });
        await fs.rm(path.join(temp.sessions, 's.json'));
        await expect(store.exportAll()).resolves.toMatchObject({ conversations: [], skipped: 1 });
    });

    it('ungroups project conversations, preserving messages, then cascades attachments and tasks', async () => {
        await save('a', 'p');
        await save('b', 'p');
        await save('other', 'q');
        await expect(store.handleProjectRemoval('', true)).resolves.toEqual([]);
        await expect(store.handleProjectRemoval('missing', false)).resolves.toEqual([]);
        await fs.rm(path.join(temp.sessions, 'b.json'));
        expect((await store.handleProjectRemoval('p', false)).sort()).toEqual(['a', 'b']);
        await expect(store.get('a')).resolves.toMatchObject({ messages: [message('m1', 'hello', 11)] });
        expect((await store.list(null)).map((m) => m.id)).toEqual(['a']);
        const metas = JSON.parse(await fs.readFile(path.join(temp.sessions, 'index.json'), 'utf8')) as { id: string }[];
        expect(metas.map((m) => m.id).sort()).toEqual(['a', 'other']);
        await store.updateProjectId('a', 'p');
        await fs.mkdir(path.join(temp.sessions, 'a', 'uploads'), { recursive: true });
        await fs.writeFile(path.join(temp.sessions, 'a', 'uploads', 'asset'), 'attachment');
        await createTaskStore(taskTemp.tasks).create('a', [{ subject: 'linked task' }]);
        await expect(store.handleProjectRemoval('p', true)).resolves.toEqual(['a']);
        await expect(fs.stat(path.join(temp.sessions, 'a'))).rejects.toMatchObject({ code: 'ENOENT' });
        await expect(fs.stat(path.join(taskTemp.tasks, 'a.json'))).rejects.toMatchObject({ code: 'ENOENT' });
        expect((await store.list()).map((m) => m.id).sort()).toEqual(['other']);
    });

    it('deletes idempotently and clears only indexed conversations with their owned directories', async () => {
        await save('a');
        await save('b');
        await fs.mkdir(path.join(temp.sessions, 'a', 'uploads'), { recursive: true });
        await fs.mkdir(path.join(temp.sessions, 'b', 'checkpoints'), { recursive: true });
        await createTaskStore(taskTemp.tasks).create('b', [{ subject: 'linked' }]);
        await store.delete('a');
        await store.delete('a');
        await expect(fs.stat(path.join(temp.sessions, 'a'))).rejects.toMatchObject({ code: 'ENOENT' });
        await expect(store.clear()).resolves.toBe(1);
        await expect(store.clear()).resolves.toBe(0);
        await expect(store.list()).resolves.toEqual([]);
        await expect(fs.stat(path.join(temp.sessions, 'b'))).rejects.toMatchObject({ code: 'ENOENT' });
        await expect(fs.stat(path.join(taskTemp.tasks, 'b.json'))).rejects.toMatchObject({ code: 'ENOENT' });
        expect((await store.readHistory()).slice(-4).map((e) => e.event)).toEqual([
            'delete',
            'delete',
            'clear',
            'clear'
        ]);
    });
});

it('先校验用户轮次，跳过无快照轮次并只还原当前历史中被截断的文件', async () => {
    const snapshots = createCheckpointStore(temp.sessions);
    const file = path.join(temp.root, 'note.txt');
    const orphan = path.join(temp.root, 'orphan.txt');
    await store.appendMessages('s', [
        message('m1'),
        { ...message('a1'), role: 'assistant' },
        message('m2'),
        message('m3')
    ]);
    await store.updateCompaction('s', checkpoint);
    await fs.writeFile(file, 'original');
    await snapshots.recorder('s', 'm3').record(file);
    await fs.writeFile(file, 'changed');
    await snapshots.recorder('s', 'other').record(orphan);
    await fs.writeFile(orphan, 'keep');
    const restore = vi.fn(async (ids: string[]) => {
        await snapshots.rewind('s', ids);
    });
    for (const id of ['missing', 'a1']) expect(await store.truncateFrom('s', id, restore)).toBeNull();
    expect(restore).not.toHaveBeenCalled();
    expect(await fs.readFile(file, 'utf8')).toBe('changed');
    const results = await Promise.all([store.truncateFrom('s', 'm2', restore), store.truncateFrom('s', 'm2', restore)]);
    expect(results[0]?.id).toBe('s');
    expect(results[1]).toBeNull();
    expect(restore).toHaveBeenCalledExactlyOnceWith(['m2', 'm3']);
    expect(await fs.readFile(file, 'utf8')).toBe('original');
    expect(await fs.readFile(orphan, 'utf8')).toBe('keep');
    const saved = await store.get('s');
    expect(saved?.messages.map((m) => m.id)).toEqual(['m1', 'a1']);
    expect(saved?.compaction).toBeUndefined();
});

describe('流式会话历史保护', () => {
    const original = [message('q'), { ...message('a'), role: 'assistant' as const }];
    const revised = [message('q', '修改'), { ...message('b'), role: 'assistant' as const }];
    const historyGuard = { baseMessageIds: ['q', 'a'], expectedReplyId: 'a' };

    it('首输出前保留原问答，结束即替换，客户端写穿可重复提交', async () => {
        await store.appendMessages('s', original);
        await store.appendMessages('s', revised.slice(0, 1), { historyGuard });
        expect((await store.get('s'))?.messages).toMatchObject(original);
        await store.appendMessages('s', revised.slice(0, 1), { historyGuard: { ...historyGuard, finishing: true } });
        expect((await store.get('s'))?.messages).toMatchObject(original);
        await store.appendMessages('s', revised, { historyGuard: { ...historyGuard, finishing: true } });
        expect((await store.get('s'))?.messages).toMatchObject(revised);
        await store.upsert('s', { title: 't', baseMessageIds: historyGuard.baseMessageIds, messages: revised });
        expect((await store.get('s'))?.messages).toMatchObject(revised);
        await expect(store.appendMessages('s', original.slice(0, 1), { historyGuard })).rejects.toBeInstanceOf(
            ConversationConflictError
        );
    });
    it('回滚后旧窗口的首写和结束写均不能复活旧消息', async () => {
        await store.appendMessages('s', original);
        await store.upsert('s', { title: 't', messages: [] });
        for (const finishing of [false, true]) {
            await expect(
                store.appendMessages('s', [...original, message('next')], {
                    historyGuard: { baseMessageIds: historyGuard.baseMessageIds, finishing }
                })
            ).rejects.toBeInstanceOf(ConversationConflictError);
        }
        expect((await store.get('s'))?.messages).toEqual([]);
    });
    it('重发仅产生空白时保留原问答', async () => {
        await store.appendMessages('s', original);
        await store.appendMessages('s', [revised[0], { ...revised[1], content: '  \n' }], {
            historyGuard: { ...historyGuard, finishing: true }
        });
        expect((await store.get('s'))?.messages).toMatchObject(original);
    });
    it('工具回答不允许重发替换', async () => {
        await store.appendMessages('s', [original[0], { ...original[1], parts: [{ type: 'tool-Read' }] }]);
        await expect(store.appendMessages('s', revised.slice(0, 1), { historyGuard })).rejects.toBeInstanceOf(
            ConversationConflictError
        );
    });
});

it('冷加载恢复遗漏会话且不按过期项目级联', async () => {
    await save('moved', 'new');
    await save('missing');
    await fs.writeFile(
        path.join(temp.sessions, 'index.json'),
        JSON.stringify([{ id: 'moved', projectId: 'old', title: 'moved', createdAt: 1, updatedAt: 1 }])
    );
    const fresh = createConversationStore(temp.sessions);
    expect(await fresh.handleProjectRemoval('old', true)).toEqual([]);
    expect(await fresh.clear()).toBe(2);
    expect(await createConversationStore(temp.sessions).list()).toEqual([]);
});
it('导入同名记录保留每条映射', async () => {
    const row = { id: 'repeat', title: 'example', messages: [message('one')] };
    const result = await store.importMany([row, row]);
    expect(result.mappings).toHaveLength(2);
    expect(new Set(result.mappings?.map((x) => x.to)).size).toBe(2);
});

it('旧冷读不能在保存索引失败后重新发布过期缓存', async () => {
    await fs.mkdir(temp.sessions, { recursive: true });
    let enter!: () => void, release!: () => void;
    const entered = new Promise<void>((resolve) => {
        enter = resolve;
    });
    const resume = new Promise<void>((resolve) => {
        release = resolve;
    });
    vi.spyOn(fs, 'readdir').mockImplementationOnce(async () => {
        enter();
        await resume;
        return [];
    });
    const cold = store.list();
    await entered;
    const rename = fs.rename.bind(fs);
    vi.spyOn(fs, 'rename').mockImplementation(async (a, b) => {
        if (String(b) === path.join(temp.sessions, 'index.json')) throw Error('index failed');
        return rename(a, b);
    });
    try {
        await expect(save('concurrent')).rejects.toThrow('index failed');
    } finally {
        release();
    }
    await cold;
    vi.restoreAllMocks();
    expect((await store.list()).map((m) => m.id)).toContain('concurrent');
    expect(await store.clear()).toBe(1);
    expect(await createConversationStore(temp.sessions).list()).toEqual([]);
});

it.each(['clear', 'cascade'])('索引已缓存后新增的磁盘会话也能清理 %s', async (op) => {
    await store.list();
    const other = createConversationStore(temp.sessions);
    await other.upsert('orphan', { title: 'other', projectId: 'project', messages: [] });
    await fs.writeFile(path.join(temp.sessions, 'index.json'), '[]');
    if (op === 'clear') expect(await store.clear()).toBe(1);
    else expect(await store.handleProjectRemoval('project', true)).toEqual(['orphan']);
    expect(await createConversationStore(temp.sessions).list()).toEqual([]);
});

it('清空时删除损坏的会话与附件、任务，保留非会话文件', async () => {
    await save('broken');
    await fs.mkdir(path.join(temp.sessions, 'broken', 'uploads'), { recursive: true });
    await createTaskStore(taskTemp.tasks).create('broken', [{ subject: 'task' }]);
    await fs.writeFile(path.join(temp.sessions, 'broken.json'), '{');
    await fs.writeFile(path.join(temp.sessions, 'invalid.json'), '{}');
    await fs.writeFile(path.join(temp.sessions, '.goal-checkpoints.json'), '{}');
    const before = vi.fn(async () => {});
    expect(await createConversationStore(temp.sessions).clear(before)).toBe(2);
    expect(before).toHaveBeenCalledWith(expect.arrayContaining(['broken', 'invalid']));
    for (const file of [
        path.join(taskTemp.tasks, 'broken.json'),
        ...['broken', 'broken.json', 'invalid.json'].map((name) => path.join(temp.sessions, name))
    ])
        await expect(fs.stat(file)).rejects.toMatchObject({ code: 'ENOENT' });
    expect(await fs.readFile(path.join(temp.sessions, '.goal-checkpoints.json'), 'utf8')).toBe('{}');
    expect(await fs.readFile(path.join(temp.sessions, 'index.json'), 'utf8')).toBe('[]');
});
