import path from 'node:path';

import type { LanguageModelUsage, TextStreamPart, ToolSet, UIMessage, UIMessageChunk } from 'ai';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { z } from 'zod';

import { microcompactMessages, CLEARED_TOOL_OUTPUT } from '@/agent/compaction/microcompact';
import { modelHeaders } from '@/config/model-headers';
import { WORKSPACE_DIR } from '@/config/shell';
import type { ResolvedModel } from '@/config/types';
import { desktopApprovalGrants } from '@/modules/chat/approval-grants';
import { runChatTurn, ChatTurnError, turnPhaseOf } from '@/modules/chat/service';
import { sessionRuntime } from '@/modules/chat/session-runtime';
import { TurnMachine } from '@/modules/chat/turn-machine';
import { ConversationConflictError } from '@/modules/conversations';
import type { SkillRegistry } from '@/modules/skills';
import * as workspace from '@/modules/workspace';

const f = vi.hoisted(() => ({
    resolved: vi.fn(),
    activeModel: vi.fn(),
    modelByRef: vi.fn(),
    get: vi.fn(),
    append: vi.fn(),
    title: vi.fn(),
    updateTitle: vi.fn(),
    project: vi.fn(),
    roots: vi.fn(),
    normalize: vi.fn(),
    compact: vi.fn(),
    reactive: vi.fn(),
    routed: vi.fn(),
    progressive: vi.fn(),
    maintenance: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
    hooks: { stop: vi.fn(async () => {}), matches: () => false, pre: vi.fn(), post: vi.fn() },
    createHooks: vi.fn(),
    guard: { state: { steps: 0 } as { steps: number; stopReason?: string }, stopWhen: [], prepareStep: () => undefined }
}));
vi.mock('@/config/model', () => ({ activeModel: f.activeModel, modelByRef: f.modelByRef }));
vi.mock('@/modules/conversations', () => ({
    ConversationConflictError: class extends Error {},
    getConversationStore: () => ({ get: f.get, appendMessages: f.append, updateTitle: f.updateTitle }),
    isValidConversationId: (id: string) => /^[a-z\d]+(?:-[a-z\d]+)*$/.test(id),
    generateConversationTitle: f.title
}));
vi.mock('@/modules/projects', () => ({ getProjectStore: () => ({ get: f.project }), resolveEffectiveRoots: f.roots }));
vi.mock('@/modules/chat/attachments/normalize', () => ({ normalizeAttachments: f.normalize }));
vi.mock('@/modules/chat/agents/runner', () => ({
    createRoutedAgent: f.routed,
    createProgressiveAgent: f.progressive,
    createTurnLoopGuard: () => f.guard
}));
vi.mock('@/modules/memory', () => ({ runMemoryMaintenance: f.maintenance }));
vi.mock('@/modules/hooks', () => ({ createHookRunner: f.createHooks }));
vi.mock('@/platform/logging/index', () => ({
    createLogger: () => ({ warn: f.warn, error: f.error, info: vi.fn(), debug: vi.fn() })
}));
vi.mock('@/agent/compaction', async () => ({
    withPreOutputRecovery: (await import('@/agent/compaction/reactive-stream')).withPreOutputRecovery,
    createOverflowHandler: (await import('@/agent/compaction/reactive-stream')).createOverflowHandler,
    maybeCompactContext: f.compact,
    reactiveCompactContext: f.reactive
}));

const model: ResolvedModel = {
    apiKey: 'test-only',
    baseURL: 'https://example.test',
    modelName: 'fake',
    kind: 'openai'
};
const registry = { getMCPAdapter: () => 'adapter', getMCPDiscovery: () => 'discovery' } as unknown as SkillRegistry;
const user = (id = 'user', text = '问题'): UIMessage => ({ id, role: 'user', parts: [{ type: 'text', text }] });
const marker = { summarizedCount: 4, keptCount: 2, tokensBefore: 500, tokensAfter: 100 };

function usage(input?: number, output?: number, total?: number): LanguageModelUsage {
    return {
        inputTokens: input,
        outputTokens: output,
        totalTokens: total,
        inputTokenDetails: { cacheReadTokens: 3 }
    } as LanguageModelUsage;
}
function part(value: { type: string; [key: string]: unknown }): TextStreamPart<ToolSet> {
    return value as TextStreamPart<ToolSet>;
}
function responseParts(lastUsage = usage(20, 4), text = '回答'): TextStreamPart<ToolSet>[] {
    return [
        part({ type: 'start' }),
        part({ type: 'start-step' }),
        part({ type: 'text-start', id: 'text' }),
        part({ type: 'text-delta', id: 'text', text }),
        part({ type: 'text-end', id: 'text' }),
        part({ type: 'finish-step', usage: lastUsage }),
        part({ type: 'finish', finishReason: 'stop', totalUsage: usage(1000, 200, 1200) })
    ];
}
function streamOf(parts: TextStreamPart<ToolSet>[]) {
    return new ReadableStream<TextStreamPart<ToolSet>>({
        start(c) {
            parts.forEach((p) => c.enqueue(p));
            c.close();
        }
    });
}
let agent: {
    version: string;
    id: string;
    tools: ToolSet;
    generate: ReturnType<typeof vi.fn>;
    stream: ReturnType<typeof vi.fn>;
};
async function consume(input: Parameters<typeof runChatTurn>[0], signal?: AbortSignal) {
    const handle = await runChatTurn(input, registry, signal);
    const chunks: UIMessageChunk[] = [];
    for await (const chunk of handle.stream) chunks.push(chunk);
    return { ...handle, chunks };
}
function finishMetadata(chunks: UIMessageChunk[]) {
    const finish = chunks.find((c) => c.type === 'finish');
    return finish?.type === 'finish' ? finish.messageMetadata : undefined;
}

beforeEach(() => {
    vi.resetAllMocks();
    f.guard.state = { steps: 0 };
    f.hooks.stop.mockResolvedValue(undefined);
    f.createHooks.mockReturnValue(f.hooks);
    f.activeModel.mockReturnValue(model);
    f.modelByRef.mockReturnValue(model);
    f.get.mockResolvedValue(null);
    f.project.mockResolvedValue(null);
    f.roots.mockResolvedValue({ additionalDirs: [], warnings: [] });
    f.append.mockResolvedValue(undefined);
    f.updateTitle.mockImplementation(async (id, title) => ({ id, title }));
    f.title.mockResolvedValue('主题标题');
    f.maintenance.mockResolvedValue(undefined);
    f.normalize.mockImplementation(async (messages) => messages);
    f.compact.mockImplementation(async ({ messages }) => ({ modelInput: messages }));
    agent = {
        version: 'agent-v1',
        id: 'fake',
        tools: {},
        generate: vi.fn(),
        stream: vi.fn().mockImplementation(async () => ({ stream: streamOf(responseParts()) }))
    };
    f.routed.mockResolvedValue(agent);
    f.progressive.mockResolvedValue(agent);
});
afterEach(() => vi.restoreAllMocks());

describe('runChatTurn real UI stream orchestration', () => {
    it('does not report the SDK subtotal when a step is missing', async () => {
        const parts = responseParts();
        parts.splice(2, 0, part({ type: 'finish-step', usage: usage() }), part({ type: 'start-step' }));
        agent.stream.mockResolvedValueOnce({ stream: streamOf(parts) });
        const turn = await consume({ messages: [user()], sessionId: 'session' });
        expect(finishMetadata(turn.chunks)).toMatchObject({ usageMissing: true, usage: { totalTokens: 24 } });
        expect(finishMetadata(turn.chunks)).not.toMatchObject({ turnTokens: 1200 });
    });

    it('does not manufacture usage or totals for a partial report', async () => {
        const parts = responseParts(usage(5));
        parts[parts.length - 1] = part({ type: 'finish', finishReason: 'stop', totalUsage: usage(5) });
        agent.stream.mockResolvedValueOnce({ stream: streamOf(parts) });
        const turn = await consume({ messages: [user()], sessionId: 'session' });
        expect(finishMetadata(turn.chunks)).toMatchObject({ usageMissing: true, usage: { inputTokens: 5 } });
        expect(finishMetadata(turn.chunks)).not.toMatchObject({ turnTokens: 5 });
    });

    it('closes dangling reasoning and saves a visible incomplete turn without replay', async () => {
        const parts = responseParts();
        parts.splice(
            2,
            3,
            part({ type: 'reasoning-start', id: 'r' }),
            part({ type: 'reasoning-delta', id: 'r', text: '推理' })
        );
        agent.stream.mockResolvedValueOnce({ stream: streamOf(parts) });
        const turn = await consume({ messages: [user()], sessionId: 'session' });
        expect(JSON.stringify(turn.chunks)).toContain('未收到完整交付');
        expect(JSON.stringify(f.append.mock.calls)).toContain('未收到完整交付');
        expect(JSON.stringify(f.append.mock.calls)).not.toContain('"state":"streaming"');
        expect(agent.stream).toHaveBeenCalledTimes(1);
    });
    it('preserves unregistered source examples across provider deltas', async () => {
        const parts = responseParts();
        parts.splice(
            3,
            1,
            ...['正文\nZHU', 'IXUN_SOURCE {"url":"https://example.test","title":"x"}\n', '尾部\nZHUIXUN_S'].map(
                (text) => part({ type: 'text-delta', id: 'text', text })
            )
        );
        agent.stream.mockResolvedValueOnce({ stream: streamOf(parts) });
        const turn = await consume({ messages: [user()], sessionId: 'session' });
        expect(turn.chunks.map((p) => (p.type === 'text-delta' ? p.delta : '')).join('')).toBe(
            '正文\nZHUIXUN_SOURCE {"url":"https://example.test","title":"x"}\n尾部\nZHUIXUN_S'
        );
        expect(JSON.stringify(f.append.mock.calls)).toContain('example.test');
    });
    it.each([
        '测试通过，服务已启动',
        '不能确认测试通过，也不能确认服务已启动。',
        '我已修改文件。',
        '我现在直接先备份旧文件，再写入新代码：'
    ])('原样交付非空回复 %s', async (text) => {
        agent.stream.mockResolvedValueOnce({ stream: streamOf(responseParts(usage(10, 5), text)) });
        const turn = await consume({ messages: [user()], sessionId: 'session' });
        expect(turn.chunks.map((p) => (p.type === 'text-delta' ? p.delta : '')).join('')).toBe(text);
        expect(f.append.mock.calls.at(-1)![1].at(-1).content).toBe(text);
    });

    it.each([
        ['未完成，不能写 <goal_done>', false],
        ['已完成\r\n<goal_done>  ', false]
    ] as const)('正文不能冒充目标提交 %s', async (text, goalDone) => {
        agent.stream.mockResolvedValueOnce({ stream: streamOf(responseParts(usage(), text)) });
        const turn = await consume({ messages: [user()], sessionId: 'session', origin: 'goal', manageSession: false });
        expect(turn.result).toEqual({ outcome: 'completed', goalDone });
        expect(turn.goalOutput).toMatchObject({ pending: false, message: { role: 'assistant' } });
    });
    it.each(['job', 'goal'] as const)('后台 %s 回复未写回时不能宣告完成或验收', async (origin) => {
        f.append.mockResolvedValueOnce(undefined).mockRejectedValueOnce(new Error('disk failure'));
        agent.stream.mockResolvedValueOnce({ stream: streamOf(responseParts(usage(), '<goal_done>')) });
        const turn = await consume({ messages: [user()], sessionId: 'session', origin, manageSession: false });
        expect(turn.result).toEqual({ outcome: 'failed', goalDone: false });
        expect(turn.goalOutput).toBeUndefined();
        expect(f.maintenance).not.toHaveBeenCalled();
        expect((await workspace.workspaceSummaries('session', new Set(['user']))).at(-1)?.status).toBe('failed');
    });

    it.each(['job', 'goal'] as const)('后台 %s 仅生成推理时不能将历史写入当作交付', async (origin) => {
        const parts = responseParts();
        parts.splice(
            2,
            3,
            part({ type: 'reasoning-start', id: 'r' }),
            part({ type: 'reasoning-delta', id: 'r', text: '推理' }),
            part({ type: 'reasoning-end', id: 'r' })
        );
        agent.stream.mockResolvedValueOnce({ stream: streamOf(parts) });
        const turn = await consume({ messages: [user()], sessionId: 'session', origin, manageSession: false });
        expect(turn.result).toEqual({ outcome: 'failed', goalDone: false });
        expect(turn.goalOutput).toBeUndefined();
    });
    it('后台初始消息无法保存时不触发模型', async () => {
        f.append.mockRejectedValueOnce(new Error('write failed'));
        await expect(
            runChatTurn({ messages: [user()], sessionId: 'session', origin: 'goal', manageSession: false }, registry)
        ).rejects.toThrow('write failed');
        expect(f.routed).not.toHaveBeenCalled();
    });

    it('rejects unavailable registry, missing keys and invalid explicit model before side effects', async () => {
        await expect(runChatTurn({ messages: [] }, undefined)).rejects.toMatchObject({
            status: 503,
            name: 'ChatTurnError'
        });
        f.activeModel.mockReturnValue(null);
        await expect(runChatTurn({ messages: [] }, registry)).rejects.toMatchObject({ status: 400 });
        f.modelByRef.mockReturnValue({ ...model, apiKey: '' });
        await expect(runChatTurn({ messages: [], model: 'no/model' }, registry)).rejects.toThrow('模型引用无效');
        expect(f.modelByRef).toHaveBeenCalledWith('no/model');
        expect(f.normalize).not.toHaveBeenCalled();
        expect(new ChatTurnError(409, 'conflict').status).toBe(409);
        expect(turnPhaseOf(new TurnMachine())).toBe('preparing');
    });

    it.each([0, 1])('only warns about attachments dropped from the current send (index %i)', async (index) => {
        f.normalize.mockImplementationOnce(
            async (
                messages: UIMessage[],
                sid: string,
                report: (message: UIMessage, failures: unknown[]) => void,
                partial: (m: UIMessage, n: string) => void
            ) => {
                partial(messages[index], '部分内容');
                expect(sid).toBe('session');
                report(messages[index], [
                    { filename: 'a.pdf', reason: 'missing' },
                    { filename: 'b.docx', reason: 'unreadable' }
                ]);
                return messages;
            }
        );
        const { chunks } = await consume({ messages: [user('old', '旧问题'), user()], sessionId: 'session' });
        const start = chunks.find((chunk) => chunk.type === 'start');
        const saved = f.append.mock.calls.at(-1)?.[1].at(-1);
        expect(saved.role).toBe('assistant');
        const expected = index === 1 ? 2 : undefined;
        expect(
            (start?.messageMetadata as { droppedAttachmentCount?: number } | undefined)?.droppedAttachmentCount
        ).toBe(expected);
        expect(saved.metadata.attachmentNotices).toEqual(index === 1 ? ['部分内容'] : undefined);
        expect(saved.metadata.droppedAttachmentCount).toBe(expected);
        expect(saved.metadata.attachmentFailures).toEqual(
            index === 1
                ? [
                      { filename: 'a.pdf', reason: 'missing' },
                      { filename: 'b.docx', reason: 'unreadable' }
                  ]
                : undefined
        );
    });

    it('persists full original history despite attachment normalization and compacted input; uses final-step usage/title/marker', async () => {
        const original: UIMessage[] = [
            user('old', '旧问题'),
            {
                id: 'image',
                role: 'user',
                parts: [{ type: 'file', url: 'http://local/image', mediaType: 'image/png', filename: 'x.png' }]
            },
            user()
        ];
        const compacted = [user('user', '摘要')];
        f.normalize.mockResolvedValue(
            original.map((m) =>
                m.id === 'image'
                    ? { ...m, parts: [{ type: 'file', url: 'data:image/png;base64,YQ==', mediaType: 'image/png' }] }
                    : m
            )
        );
        f.compact.mockImplementation(async ({ onCompacting }) => {
            onCompacting();
            return { modelInput: compacted, marker };
        });
        // 两个 step 的 usage 不能相加，否则后续压缩判阈会重复计算上下文。
        const parts = responseParts();
        parts.splice(2, 0, part({ type: 'finish-step', usage: usage(90, 10, 100) }), part({ type: 'start-step' }));
        agent.stream.mockImplementation(async () => {
            await Promise.resolve();
            return { stream: streamOf(parts) };
        });
        const result = await consume({ messages: original, sessionId: 'session' });
        expect(result.canResume).toBe(true);
        expect(result.chatId).toBe('session');
        expect(agent.stream.mock.calls[0][0].prompt).toEqual([
            { role: 'user', content: [{ type: 'text', text: '摘要' }] }
        ]);
        expect(finishMetadata(result.chunks)).toEqual({
            finishReason: 'stop',
            turnTokens: 1200,
            usage: { inputTokens: 20, outputTokens: 4, totalTokens: 24, cachedInputTokens: 3 },
            title: '主题标题',
            compaction: marker
        });
        expect(result.chunks.filter((c) => c.type === 'data-compaction')).toHaveLength(2);
        expect(f.append).toHaveBeenCalledTimes(2);
        const final = f.append.mock.calls[1][1];
        expect(final.map((m: { id: string }) => m.id).slice(0, 3)).toEqual(['old', 'image', 'user']);
        expect(final[1]).toMatchObject({ content: '[图片] x.png', parts: original[1].parts });
        expect(final.at(-1)).toMatchObject({
            role: 'assistant',
            content: '回答',
            metadata: finishMetadata(result.chunks)
        });
        expect(f.updateTitle).toHaveBeenCalledWith('session', '主题标题', { auto: true, onlyIfUnlocked: true });
        expect(f.maintenance).toHaveBeenCalledWith({
            transcript: [
                { role: 'user', content: '旧问题' },
                { role: 'user', content: '问题' },
                { role: 'assistant', content: '回答' }
            ],
            sessionId: 'session',
            projectId: undefined
        });
        expect(f.createHooks).toHaveBeenCalledWith({
            additionalDirs: [],
            sandbox: expect.any(Object),
            scratchDir: path.join(WORKSPACE_DIR, 'session'),
            sessionId: 'session',
            projectId: undefined,
            cwd: path.join(WORKSPACE_DIR, 'session')
        });
        expect(f.hooks.stop).toHaveBeenCalledWith({ stopReason: undefined, lastAssistantText: '回答' });
    });

    it.each([null, { deleted: true, trusted: true, roots: [{ path: '/old' }], skillPreset: ['old'] }])(
        '旧客户端引用已移除项目时不带入项目上下文 %j',
        async (project) => {
            f.project.mockResolvedValue(project);
            await consume({ messages: [user('m', 'hello')], sessionId: 'session', projectId: 'removed' });
            expect(f.roots).toHaveBeenCalledWith(undefined);
            const args = f.routed.mock.calls[0];
            expect(args[4]).toBeUndefined();
            expect(args[5]).toBeUndefined();
            expect(args[6].trusted).not.toBe(true);
        }
    );

    it('首轮准备期间阻止项目删除，读取失败释放占用，删除期间拒绝启动', async () => {
        const input = { sessionId: 'new-chat', projectId: 'draft-project', messages: [user()] };
        f.project.mockRejectedValueOnce(new Error('读取失败'));
        const pending = runChatTurn(input, registry);
        expect(sessionRuntime.reserveProjectRemoval(input.projectId)).toBeUndefined();
        await expect(pending).rejects.toThrow('读取失败');
        const release = sessionRuntime.reserveProjectRemoval(input.projectId)!;
        try {
            await expect(runChatTurn(input, registry)).rejects.toMatchObject({ status: 409 });
            expect(sessionRuntime.isBusy(input.sessionId)).toBe(false);
        } finally {
            release();
        }
        await consume(input);
        sessionRuntime.reserveProjectRemoval(input.projectId)!();
    });

    it('uses frozen session roots, propagates project trust/preset and latest user text/id', async () => {
        const frozen = [{ path: '/frozen', primary: true }];
        f.get.mockResolvedValue({ roots: frozen, titleAuto: true });
        f.project.mockResolvedValue({ roots: [{ path: '/new' }], trusted: true, skillPreset: ['a'] });
        f.roots.mockResolvedValue({ primaryDir: '/frozen', additionalDirs: ['/more'], warnings: ['warning'] });
        await consume({
            messages: [
                user('question', '  最新问题  '),
                { id: 'blank', role: 'user', parts: [] },
                { id: 'a', role: 'assistant', parts: [] }
            ],
            sessionId: 'session',
            projectId: 'project'
        });
        expect(f.roots).toHaveBeenCalledWith(frozen);
        expect(f.routed).toHaveBeenCalledWith(
            registry,
            model,
            'adapter',
            'session',
            'project',
            ['a'],
            {
                sandbox: expect.any(Object),
                scratchDir: path.join(WORKSPACE_DIR, 'session'),
                primaryDir: '/frozen',
                additionalDirs: ['/more'],
                warnings: ['warning'],
                trusted: true
            },
            '最新问题',
            'blank',
            {
                continuing: false,
                onAgentProgress: expect.any(Function),
                turnFlags: { automationCreated: false },
                background: false,
                loopGuard: f.guard,
                hooks: f.hooks,
                trace: expect.objectContaining({ finish: expect.any(Function), approval: expect.any(Function) })
            }
        );
        expect(f.title).not.toHaveBeenCalled();
    });

    it('expands slash commands for the model and recall but persists the original text with data-command', async () => {
        const command: UIMessage = {
            id: 'cmd',
            role: 'user',
            parts: [
                { type: 'text', text: '/review a.ts' },
                { type: 'data-command', data: { name: 'review', args: 'a.ts', expanded: '请审查 a.ts' } }
            ] as UIMessage['parts']
        };
        await consume({ messages: [command], sessionId: 'session' });
        expect(f.normalize.mock.calls[0][0][0].parts).toEqual([{ type: 'text', text: '请审查 a.ts' }]);
        expect(f.routed.mock.calls[0][7]).toBe('请审查 a.ts');
        const persisted = f.append.mock.calls[0][1][0];
        expect(persisted.parts).toEqual(command.parts);
    });

    it('passes progressive history, project roots and explicit model reference', async () => {
        const messages = [user()];
        const roots = [{ path: '/project', primary: true }];
        f.project.mockResolvedValue({ roots });
        await consume({
            messages,
            sessionId: 'session',
            projectId: 'project',
            agentMode: 'progressive',
            model: 'test/fake'
        });
        expect(f.modelByRef).toHaveBeenCalledWith('test/fake');
        expect(f.roots).toHaveBeenCalledWith(roots);
        expect(f.progressive).toHaveBeenCalledWith(
            registry,
            model,
            'adapter',
            'discovery',
            'session',
            'project',
            expect.any(Object),
            messages,
            '问题',
            'user',
            {
                continuing: false,
                onAgentProgress: expect.any(Function),
                turnFlags: { automationCreated: false },
                background: false,
                loopGuard: f.guard,
                hooks: f.hooks,
                trace: expect.objectContaining({ finish: expect.any(Function), approval: expect.any(Function) })
            }
        );
        expect(f.routed).not.toHaveBeenCalled();
    });

    it('ignores obsolete style metadata and never persists it', async () => {
        f.get.mockResolvedValue({ personaId: 'evidence' });
        await consume({ messages: [user()], sessionId: 'session' });
        expect(f.routed).toHaveBeenCalledWith(
            registry,
            model,
            'adapter',
            'session',
            undefined,
            undefined,
            expect.any(Object),
            '问题',
            'user',
            {
                continuing: false,
                onAgentProgress: expect.any(Function),
                turnFlags: { automationCreated: false },
                background: false,
                loopGuard: f.guard,
                hooks: f.hooks,
                trace: expect.objectContaining({ finish: expect.any(Function), approval: expect.any(Function) })
            }
        );
        expect(f.append).toHaveBeenCalledWith(
            'session',
            expect.any(Array),
            expect.not.objectContaining({ personaId: expect.anything() })
        );
    });

    it('preserves the conversation model while ignoring legacy style', async () => {
        f.get.mockResolvedValue({ personaId: 'concise', modelRef: 'saved/org/model' });
        await consume({ messages: [user()], sessionId: 'session' });
        expect(f.modelByRef).toHaveBeenCalledWith('saved/org/model');
        expect(f.routed).toHaveBeenCalledWith(
            registry,
            model,
            'adapter',
            'session',
            undefined,
            undefined,
            expect.any(Object),
            '问题',
            'user',
            {
                continuing: false,
                onAgentProgress: expect.any(Function),
                turnFlags: { automationCreated: false },
                background: false,
                loopGuard: f.guard,
                hooks: f.hooks,
                trace: expect.objectContaining({ finish: expect.any(Function), approval: expect.any(Function) })
            }
        );
    });

    it.each([undefined, '../invalid'])('does not persist/title/compact without resumable id %s', async (sessionId) => {
        const result = await consume({ messages: [user()], sessionId });
        expect(result.canResume).toBe(false);
        expect(result.chatId).not.toBe(sessionId);
        expect(result.chunks.some((c) => c.type === 'text-delta')).toBe(true);
        expect(f.append).not.toHaveBeenCalled();
        expect(f.title).not.toHaveBeenCalled();
        expect(f.compact).not.toHaveBeenCalled();
        expect(f.maintenance).not.toHaveBeenCalled();
    });

    it.each([{ titleAuto: true }, { messages: [{ role: 'assistant' }] }])(
        'does not rename a previously answered or auto-titled conversation %j',
        async (existing) => {
            f.get.mockResolvedValue(existing);
            await consume({ messages: [user()], sessionId: 'session' });
            expect(f.title).not.toHaveBeenCalled();
        }
    );

    it('首轮生成期间已改名，未写入的候选标题不进入结束消息', async () => {
        f.updateTitle.mockResolvedValue(null);
        const result = await consume({ messages: [user()], sessionId: 'session' });
        expect(f.updateTitle).toHaveBeenCalledWith('session', '主题标题', { auto: true, onlyIfUnlocked: true });
        expect(finishMetadata(result.chunks) ?? {}).not.toHaveProperty('title');
    });

    it.each([null, 'generated'])('title generation failure is best effort (%s)', async (title) => {
        f.title.mockResolvedValue(title);
        f.updateTitle.mockRejectedValue(new Error('title save failed'));
        await consume({ messages: [user()], sessionId: 'session' });
        expect(f.append).toHaveBeenCalledTimes(2);
        if (title) expect(f.warn).toHaveBeenCalledWith('首轮标题生成失败（忽略）', expect.anything());
    });

    it('rejects stale history before running a model', async () => {
        f.append.mockRejectedValueOnce(new ConversationConflictError('会话历史已变更'));
        await expect(
            runChatTurn({ messages: [user()], sessionId: 'session', baseMessageIds: ['old'] }, registry)
        ).rejects.toMatchObject({ status: 409 });
        expect(f.routed).not.toHaveBeenCalled();
    });

    it('falls back when compaction, title lookup and persistence fail', async () => {
        f.compact.mockRejectedValue(new Error('cannot compact'));
        f.get.mockResolvedValueOnce(null).mockRejectedValue(new Error('read failed'));
        f.append.mockRejectedValue(new Error('write failed'));
        const result = await consume({ messages: [user()], sessionId: 'session' });
        expect(result.chunks.some((c) => c.type === 'text-delta')).toBe(true);
        expect(f.warn).toHaveBeenCalledWith('上下文压缩失败（忽略，使用全量历史）', expect.anything());
        expect(f.warn).toHaveBeenCalledWith('服务端落库失败（忽略，前端仍会落库）', expect.anything());
    });

    it('keeps tool-only/file-only messages but drops empty messages and builds bounded text transcript', async () => {
        const messages: UIMessage[] = Array.from({ length: 14 }, (_, i) => user(`u${i}`, `text ${i}`));
        messages.push(
            { id: 'empty', role: 'assistant', parts: [] },
            {
                id: 'tool',
                role: 'assistant',
                parts: [{ type: 'tool-search', toolCallId: 'call', state: 'output-available', input: {}, output: 'ok' }]
            },
            {
                id: 'file',
                role: 'user',
                parts: [{ type: 'file', mediaType: 'application/pdf', url: 'data:application/pdf;base64,YQ==' }]
            }
        );
        // agent input 使用可被 SDK 校验的文本；被测 service 的落库仍必须保留引用附件/工具。
        f.normalize.mockResolvedValue([user()]);
        await consume({ messages, sessionId: 'session' });
        const stored = f.append.mock.calls[1][1];
        expect(stored.some((m: { id: string }) => m.id === 'empty')).toBe(false);
        expect(stored.find((m: { id: string }) => m.id === 'tool').content).toBe('');
        expect(stored.find((m: { id: string }) => m.id === 'file').content).toBe('[文件]');
        const transcript = f.maintenance.mock.calls[0][0].transcript;
        expect(transcript[0].content).toBe('text 7');
        expect(transcript).toHaveLength(9);
    });

    it('does not persist an empty turn or ask for a title without a user text/file', async () => {
        agent.stream.mockResolvedValue({
            stream: streamOf([
                part({ type: 'start' }),
                part({ type: 'finish', finishReason: 'stop', totalUsage: usage() })
            ])
        });
        const result = await consume({ messages: [], sessionId: 'session' });
        expect(f.append).not.toHaveBeenCalled();
        expect(f.title).not.toHaveBeenCalled();
        expect(result.chunks).toEqual([
            { type: 'error', errorText: expect.stringContaining('Messages array must not be empty') }
        ]);
    });

    it('uses finish total usage when no finish-step exists and respects provider totalTokens', async () => {
        agent.stream.mockResolvedValue({
            stream: streamOf(responseParts(usage(5, undefined, 42)).filter((p) => p.type !== 'finish-step'))
        });
        const result = await consume({ messages: [user()] });
        expect(finishMetadata(result.chunks)).toEqual({
            finishReason: 'stop',
            turnTokens: 1200,
            usage: { inputTokens: 1000, outputTokens: 200, totalTokens: 1200, cachedInputTokens: 3 }
        });
        agent.stream.mockResolvedValue({ stream: streamOf(responseParts(usage(undefined, 8, 77))) });
        const second = await consume({ messages: [user()] });
        expect(finishMetadata(second.chunks)).toMatchObject({ usage: { totalTokens: 77 } });
    });

    it('模型装配遇到非法请求头时，流式错误明确标识请求头且不回显值', async () => {
        f.routed.mockImplementationOnce(() => modelHeaders(model.baseURL, { 'X-Test': 'bad\nsecret' }));
        const { chunks } = await consume({ messages: [user()] });
        expect(chunks).toContainEqual({ type: 'error', errorText: expect.stringContaining('请求头') });
        expect(JSON.stringify(chunks)).not.toContain('secret');
    });

    it('reports preparation and agent construction failures using actual stream error callback', async () => {
        f.normalize.mockRejectedValueOnce(new Error('attachment unavailable'));
        await expect(runChatTurn({ messages: [user()] }, registry)).rejects.toThrow('attachment unavailable');
        f.routed.mockRejectedValue(new Error('agent unavailable'));
        const result = await consume({ messages: [user()], sessionId: 'session' });
        expect(result.chunks).toContainEqual({ type: 'error', errorText: 'Error: agent unavailable' });
        expect(f.error).toHaveBeenCalled();
    });

    it('persists partial assistant on stream error without illegal finalization', async () => {
        agent.stream.mockResolvedValue({
            stream: streamOf([...responseParts().slice(0, 5), part({ type: 'error', error: 'model failed' })])
        });
        const result = await consume({ messages: [user()], sessionId: 'session' });
        expect(result.result).toEqual({ outcome: 'failed', goalDone: false });
        expect(result.chunks).toContainEqual({ type: 'error', errorText: 'model failed' });
        expect(f.error).toHaveBeenCalledWith('流式执行出错', { err: 'model failed' });
        expect(f.append.mock.calls.at(-1)![1].at(-1)).toMatchObject({ content: '回答' });
    });

    it('forwards abort signal to SDK and persists partial response on abort', async () => {
        const abort = new AbortController();
        agent.stream.mockImplementation(async ({ abortSignal }) => {
            expect(abortSignal).toBe(abort.signal);
            abort.abort();
            return { stream: streamOf([...responseParts().slice(0, 4), part({ type: 'abort', reason: 'cancelled' })]) };
        });
        const result = await consume({ messages: [user()], sessionId: 'session' }, abort.signal);
        expect(result.result).toEqual({ outcome: 'aborted', goalDone: false });
        expect(result.chunks).toContainEqual({ type: 'abort', reason: 'cancelled' });
        expect(f.append.mock.calls.at(-1)![1].at(-1)).toMatchObject({
            metadata: { interrupted: true },
            parts: expect.arrayContaining([expect.objectContaining({ type: 'text', state: 'done' })])
        });
        expect(f.append.mock.calls.at(-1)![1].at(-1)).toMatchObject({ content: '回答' });
    });

    it('observes background maintenance rejection without unhandled promise or losing answer', async () => {
        f.maintenance.mockRejectedValue(new Error('maintenance offline'));
        const result = await consume({ messages: [user()], sessionId: 'session' });
        expect(result.chunks.some((c) => c.type === 'finish')).toBe(true);
        expect(f.warn).toHaveBeenCalledWith('记忆维护失败（忽略）', expect.anything());
    });

    it('observes Stop hook rejection without affecting the answer', async () => {
        f.hooks.stop.mockRejectedValue(new Error('hook offline'));
        const result = await consume({ messages: [user()], sessionId: 'session' });
        expect(result.chunks.some((c) => c.type === 'finish')).toBe(true);
        await vi.waitFor(() =>
            expect(f.warn).toHaveBeenCalledWith(
                'Stop hooks 执行失败（忽略）',
                expect.objectContaining({ chatId: 'session' })
            )
        );
    });

    it.each(['changed', 'unchanged', 'throw', 'retry-throw'] as const)(
        'reactive compaction callback consumes real stream: %s',
        async (mode) => {
            const overflow = new Error('maximum context length exceeded');
            agent.stream.mockResolvedValueOnce({
                stream: streamOf([part({ type: 'start' }), part({ type: 'error', error: overflow })])
            });
            f.reactive.mockImplementation(async ({ onCompacting }) => {
                onCompacting();
                if (mode === 'throw') throw new Error('summary failed');
                return { changed: mode !== 'unchanged', modelInput: [user('retry', '短摘要')], marker };
            });
            if (mode === 'retry-throw') agent.stream.mockRejectedValueOnce(new Error('retry failed'));
            const result = await consume({ messages: [user()], sessionId: 'session' });
            expect(f.reactive).toHaveBeenCalledOnce();
            if (mode === 'changed') {
                expect(agent.stream).toHaveBeenCalledTimes(2);
                expect(agent.stream.mock.calls[1][0].prompt).toEqual([
                    { role: 'user', content: [{ type: 'text', text: '短摘要' }] }
                ]);
                expect(finishMetadata(result.chunks)).toMatchObject({ compaction: marker });
                expect(result.chunks.some((c) => c.type === 'text-delta')).toBe(true);
            } else {
                expect(result.chunks).toContainEqual({
                    type: 'error',
                    errorText: 'Error: maximum context length exceeded'
                });
            }
        }
    );

    it('retries a rate-limited stream before output and announces the retry with transient data parts', async () => {
        vi.useFakeTimers({ toFake: ['setTimeout'] });
        try {
            const limited = Object.assign(new Error('rate limited'), { statusCode: 429, isRetryable: true });
            agent.stream.mockResolvedValueOnce({
                stream: streamOf([part({ type: 'start' }), part({ type: 'error', error: limited })])
            });
            const pending = consume({ messages: [user()] });
            await vi.advanceTimersByTimeAsync(1000);
            const result = await pending;
            expect(agent.stream).toHaveBeenCalledTimes(2);
            expect(result.chunks).toContainEqual(
                expect.objectContaining({
                    type: 'data-retry',
                    data: expect.objectContaining({ phase: 'start', attempt: 1, max: 2, delayMs: 1000 })
                })
            );
            expect(result.chunks).toContainEqual(
                expect.objectContaining({ type: 'data-retry', data: { phase: 'done' } })
            );
            expect(result.chunks.some((c) => c.type === 'text-delta')).toBe(true);
            expect(finishMetadata(result.chunks)).not.toHaveProperty('stopReason');
        } finally {
            vi.useRealTimers();
        }
    });

    it('turns auth failures into a readable message and records stopReason=error', async () => {
        const auth = Object.assign(new Error('invalid x-api-key'), { statusCode: 401, isRetryable: false });
        agent.stream.mockResolvedValue({
            stream: streamOf([
                part({ type: 'start' }),
                part({ type: 'error', error: auth }),
                part({ type: 'finish', finishReason: 'error', totalUsage: usage(1, 1) })
            ])
        });
        const result = await consume({ messages: [user()] });
        expect(agent.stream).toHaveBeenCalledOnce();
        const error = result.chunks.find((c) => c.type === 'error');
        expect(error).toMatchObject({ errorText: expect.stringContaining('模型密钥无效或无权限') });
        expect(error).toMatchObject({ errorText: expect.stringContaining('invalid x-api-key') });
        expect(finishMetadata(result.chunks)).toMatchObject({ stopReason: 'error' });
    });

    it('护栏截停时即使标记完成也不再派发自驱任务', async () => {
        f.guard.state = { steps: 40, stopReason: 'max-steps' };
        agent.stream.mockResolvedValueOnce({ stream: streamOf(responseParts(usage(), '完成\n<goal_done>')) });
        const turn = await consume({ messages: [user()], sessionId: 'session', origin: 'goal', manageSession: false });
        expect(turn.result).toEqual({ outcome: 'aborted', goalDone: false });
    });
    it('writes the loop guard stop reason, step count and cache write tokens into finish metadata', async () => {
        f.guard.state = { steps: 40, stopReason: 'max-steps' };
        agent.stream.mockResolvedValue({
            stream: streamOf(
                responseParts({
                    ...usage(20, 4),
                    inputTokenDetails: { cacheReadTokens: 3, cacheWriteTokens: 9 }
                } as LanguageModelUsage)
            )
        });
        const result = await consume({ messages: [user()] });
        expect(finishMetadata(result.chunks)).toMatchObject({
            stopReason: 'max-steps',
            steps: 40,
            usage: { cachedInputTokens: 3, cacheWriteTokens: 9 }
        });
    });
});

vi.mock('@/modules/goal', async (importOriginal) => ({
    ...(await importOriginal<Record<string, unknown>>()),
    goalApprovalResolved: f.resolved
}));

describe('approval mode on chat turns', () => {
    it.each(['ask', 'auto-review'] as const)('%s 只改变审批方式，文件和联网边界相同', async (approvalMode) => {
        await consume({ messages: [user()], sessionId: 'session', approvalMode });
        expect(f.routed.mock.calls[0][6].sandbox).toEqual({ mode: 'workspace', network: 'ask' });
        expect(f.createHooks).toHaveBeenCalledWith(
            expect.objectContaining({ sandbox: { mode: 'workspace', network: 'ask' } })
        );
    });

    it('requires a live grant scoped to the session for full access', async () => {
        const request = { messages: [user()], sessionId: 'session', approvalMode: 'full-access' as const };
        await expect(runChatTurn(request, registry)).rejects.toMatchObject({ status: 403 });
        const approvalGrant = desktopApprovalGrants.grant('session');
        try {
            await expect(
                runChatTurn({ ...request, sessionId: 'other', approvalGrant }, registry)
            ).rejects.toMatchObject({ status: 403 });
            await expect(
                runChatTurn({ ...request, approvalGrant, origin: 'goal', manageSession: false }, registry)
            ).rejects.toMatchObject({ status: 403 });
            await consume({ ...request, approvalGrant });
            expect(f.routed.mock.calls[0][6].sandbox).toEqual({ mode: 'host', network: 'allow' });
            expect(f.createHooks).toHaveBeenCalledWith(
                expect.objectContaining({ sandbox: { mode: 'host', network: 'allow' } })
            );
            expect(f.routed.mock.calls[0].at(-1)).toMatchObject({ approvalMode: 'full-access' });
            expect(f.append.mock.calls[0][2]).toMatchObject({ approvalTurn: { turnId: 'user', mode: 'full-access' } });
            expect(JSON.stringify(f.append.mock.calls)).not.toContain(approvalGrant);
        } finally {
            desktopApprovalGrants.revoke('session');
        }
        await expect(runChatTurn({ ...request, approvalGrant }, registry)).rejects.toMatchObject({ status: 403 });
    });

    it.each([
        [
            { turnTokens: 11686, estimatedCost: { currency: 'CNY', amount: 0.016 } },
            { turnTokens: 12886, estimatedCost: { currency: 'CNY', amount: 0.032 } }
        ],
        [
            { turnTokens: 11357, estimatedCost: { currency: 'USD', amount: 0.2 } },
            { turnTokens: 12557, estimatedCost: null }
        ],
        [{ usageMissing: true }, { turnTokens: null, usageMissing: true, estimatedCost: null }]
    ])('审批续跑仅累计服务端已存用量 %j', async (metadata, expected) => {
        f.activeModel.mockReturnValue({ ...model, pricing: { currency: 'CNY', input: 10, output: 30 } });
        const pending = {
            type: 'tool-Edit',
            toolCallId: 'call',
            input: { file_path: 'demo.txt', old_string: 'a', new_string: 'b' },
            state: 'approval-requested',
            approval: { id: 'approval' }
        };
        const saved = { id: 'assistant', role: 'assistant', parts: [pending], metadata };
        f.get.mockResolvedValue({
            messages: [user(), saved],
            approvalTurn: { turnId: 'user', mode: 'ask', pending: saved }
        });
        const submitted = {
            ...saved,
            metadata: { turnTokens: 999 },
            parts: [{ ...pending, state: 'approval-responded', approval: { id: 'approval', approved: true } }]
        };
        agent.tools.Edit = {
            inputSchema: z.object({ file_path: z.string(), old_string: z.string(), new_string: z.string() }),
            execute: async () => ({ success: true })
        };
        const turn = await consume({ messages: [user(), submitted] as UIMessage[], sessionId: 'session' });
        expect(finishMetadata(turn.chunks)).toMatchObject({ ...expected, usage: { totalTokens: 24 } });
        expect(f.append.mock.calls.at(-1)![1].at(-1).metadata).toMatchObject(expected);
    });

    it('uses the server tool input and frozen mode on continuation, rejecting replays', async () => {
        const pending = {
            type: 'tool-Bash',
            toolCallId: 'call',
            input: { command: 'printf original' },
            state: 'approval-requested',
            approval: { id: 'approval' }
        };
        const saved = { id: 'assistant', role: 'assistant', parts: [pending] };
        const approvalTurn = { turnId: 'user', mode: 'auto-review', pending: saved };
        f.get.mockResolvedValue({ messages: [user(), saved], approvalTurn });
        const submitted = {
            ...pending,
            type: 'tool-Write',
            input: { path: '/changed' },
            state: 'approval-responded',
            approval: { id: 'approval', approved: true }
        };
        const request = {
            messages: [user(), { id: saved.id, role: 'assistant', parts: [submitted] }] as UIMessage[],
            sessionId: 'session',
            approvalMode: 'full-access' as const
        };
        await consume(request);
        expect(f.normalize.mock.calls[0][0].at(-1).parts).toEqual([
            {
                ...pending,
                state: 'approval-responded',
                approval: { id: 'approval', approved: true }
            }
        ]);
        expect(f.routed.mock.calls[0].at(-1)).toMatchObject({ approvalMode: 'auto-review' });

        // 模拟另一轮审批已消费，但创建模型失败，此时不能留下失效的确认入口。
        f.resolved.mockClear();
        f.routed.mockRejectedValueOnce(new Error('agent unavailable'));
        expect((await consume(request)).chunks).toContainEqual({
            type: 'error',
            errorText: 'Error: agent unavailable'
        });
        expect(f.resolved).toHaveBeenCalledWith('session');

        f.get.mockResolvedValue({ messages: [user(), saved], approvalTurn: { ...approvalTurn, pending: undefined } });
        await expect(runChatTurn(request, registry)).rejects.toMatchObject({ status: 409 });
    });
});

it('按本轮全部步骤与实际模型单价估算，保留末步上下文口径', async () => {
    f.activeModel.mockReturnValue({ ...model, pricing: { currency: 'CNY', input: 10, output: 30 } });
    const result = await consume({ messages: [user()], sessionId: 'session' });
    expect(finishMetadata(result.chunks)).toMatchObject({
        estimatedCost: { currency: 'CNY', amount: 0.016 },
        turnTokens: 1200,
        usage: { totalTokens: 24 }
    });
});
it('仅文本模型拒绝不支持的附件，发送前不落库也不调用模型', async () => {
    f.activeModel.mockReturnValue({ ...model, attachmentMode: 'text' });
    await expect(
        runChatTurn(
            {
                messages: [
                    {
                        ...user(),
                        parts: [{ type: 'file', url: 'data:application/pdf;base64,QQ==', mediaType: 'application/pdf' }]
                    }
                ],
                sessionId: 'session'
            },
            registry
        )
    ).rejects.toMatchObject({ status: 400 });
    expect(f.append).not.toHaveBeenCalled();
    expect(agent.stream).not.toHaveBeenCalled();
});

it.each([false, true])('工作区收尾失败后保留结果并释放忙状态 abort=%s', async (aborted) => {
    const update = vi.spyOn(workspace, 'updateWorkspace').mockRejectedValueOnce(Error('disk'));
    if (aborted)
        agent.stream.mockResolvedValue({
            stream: streamOf([...responseParts().slice(0, 5), part({ type: 'abort', reason: 'cancelled' })])
        });
    const turn = await consume({ messages: [user()], sessionId: 'session', origin: 'goal' });
    expect(update).toHaveBeenCalled();
    expect(turn.result?.outcome).toBe(aborted ? 'aborted' : 'completed');
    expect(turn.goalOutput?.message.role).toBe('assistant');
    expect(sessionRuntime.isBusy('session')).toBe(false);
});
it('微压缩仅清理模型输入，保存原工具输出', async () => {
    agent.tools.Read = { inputSchema: (await import('zod')).z.object({ path: (await import('zod')).z.string() }) };
    const output = 'original'.repeat(1800);
    const tool = (id: string): UIMessage => ({
        id,
        role: 'assistant',
        parts: [{ type: 'tool-Read', toolCallId: id, state: 'output-available', input: { path: 'x' }, output }]
    });
    f.compact.mockImplementation(async ({ messages }) => ({
        modelInput: microcompactMessages(messages, { thresholdTokens: 100, keepRecentGroups: 1 }).messages
    }));
    await consume({ messages: [user('a'), tool('old'), user('b'), tool('recent'), user()], sessionId: 'session' });
    expect(JSON.stringify(agent.stream.mock.calls[0][0].prompt)).toContain(CLEARED_TOOL_OUTPUT);
    expect(f.append.mock.calls.at(-1)![1]).toContainEqual(
        expect.objectContaining({ id: 'old', parts: [expect.objectContaining({ output })] })
    );
});
it('图片模式兼容历史中无 MIME 的图片 URL', async () => {
    f.activeModel.mockReturnValue({ ...model, attachmentMode: 'image' });
    const legacy = {
        ...user(),
        id: 'old-img',
        parts: [{ type: 'file', url: 'https://fixture.invalid/test.png' }]
    } as UIMessage;
    await consume({ messages: [legacy, user()], sessionId: 'session' });
    expect(agent.stream).toHaveBeenCalled();
});

it('待确认操作未能持久化时不能在工作区留下不可恢复的 waiting', async () => {
    f.append.mockResolvedValueOnce(undefined).mockRejectedValueOnce(Error('disk'));
    agent.stream.mockResolvedValue({
        stream: streamOf([
            ...responseParts().slice(0, 2),
            part({ type: 'tool-call', toolCallId: 'ask', toolName: 'askUserQuestion', input: { questions: [] } }),
            ...responseParts().slice(-2)
        ])
    });
    const turn = await consume({ messages: [user()], sessionId: 'session' });
    expect(f.append.mock.calls[1][2].approvalTurn.pending).toBeDefined();
    expect(turn.result?.outcome).toBe('failed');
    expect(turn.chunks.some((c) => c.type === 'error')).toBe(true);
    expect((await workspace.workspaceSummaries('session', new Set(['user']))).at(-1)?.status).toBe('failed');
});

it('续跑当段用量缺失时清除上段合计，不能延用上段费用', async () => {
    const pending = {
        type: 'tool-Edit',
        toolCallId: 'call',
        input: { file_path: 'demo.txt', old_string: 'a', new_string: 'b' },
        state: 'approval-requested',
        approval: { id: 'approval' }
    };
    const saved = {
        id: 'assistant',
        role: 'assistant',
        parts: [pending],
        metadata: { turnTokens: 1000, estimatedCost: { currency: 'CNY', amount: 0.1 } }
    };
    f.get.mockResolvedValue({
        messages: [user(), saved],
        approvalTurn: { turnId: 'user', mode: 'ask', pending: saved }
    });
    agent.tools.Edit = {
        inputSchema: z.object({ file_path: z.string(), old_string: z.string(), new_string: z.string() }),
        execute: async () => ({ success: true })
    };
    agent.stream.mockResolvedValueOnce({ stream: streamOf(responseParts(usage())) });
    const submitted = {
        ...saved,
        parts: [{ ...pending, state: 'approval-responded', approval: { id: 'approval', approved: true } }]
    };
    const turn = await consume({ messages: [user(), submitted] as UIMessage[], sessionId: 'session' });
    const expected = { turnTokens: null, estimatedCost: null, usageMissing: true };
    expect(finishMetadata(turn.chunks)).toMatchObject(expected);
    expect(f.append.mock.calls.at(-1)![1].at(-1).metadata).toMatchObject(expected);
});
