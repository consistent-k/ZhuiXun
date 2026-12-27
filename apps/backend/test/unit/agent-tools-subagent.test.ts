import type { LanguageModelV4GenerateResult } from '@ai-sdk/provider';
import { tool, type ToolSet } from 'ai';
import { MockLanguageModelV4 } from 'ai/test';
import { describe, expect, it, vi } from 'vitest';
import { z } from 'zod';

import { createModel } from '@/agent/model/provider';
import { createSubagentTools, type SubagentContext } from '@/agent/tools/delegation/subagent-tools';
import type { ResolvedModel } from '@/config/types';
import type { SkillRegistry } from '@/modules/skills';

vi.mock('@/agent/model/provider', () => ({ createModel: vi.fn() }));

const options = { toolCallId: 'subagent-call', messages: [], context: {} };
const modelConfig: ResolvedModel = {
    kind: 'openai-compatible',
    baseURL: 'https://model.invalid',
    apiKey: 'synthetic',
    modelName: 'fake-model'
};
const usage: LanguageModelV4GenerateResult['usage'] = {
    inputTokens: { total: 1, noCache: 1, cacheRead: 0, cacheWrite: 0 },
    outputTokens: { total: 1, text: 1, reasoning: 0 }
};

function textResult(text: string): LanguageModelV4GenerateResult {
    return {
        content: [{ type: 'text', text }],
        finishReason: { unified: 'stop', raw: undefined },
        usage,
        warnings: []
    };
}

function fixture(shellTools: ToolSet = {}, delegation: Partial<SubagentContext> = {}) {
    const fake = {
        getCatalog: vi.fn(() => '## Synthetic skill catalog'),
        listMetadata: vi.fn(() => []),
        getMetadataById: vi.fn<SkillRegistry['getMetadataById']>(() => undefined),
        get: vi.fn<SkillRegistry['get']>(),
        listResourceFiles: vi.fn<SkillRegistry['listResourceFiles']>(async () => ['references/guide.md'])
    };
    const tools = createSubagentTools({
        registry: fake as unknown as SkillRegistry,
        modelConfig,
        shellTools,
        sessionId: 'test-session',
        ...delegation
    });
    return { fake, tools };
}

async function execute(tools: ToolSet, description = 'Investigate') {
    return tools.Task.execute!({ description, prompt: 'Find synthetic evidence', subagent_type: 'explorer' }, options);
}

describe('agent Task execute using a real ToolLoopAgent and fake model', () => {
    it('only exposes read-only tools, actually invokes a nested read and returns only final text', async () => {
        const read = vi.fn(async ({ path }: { path: string }) => `evidence:${path}`);
        const Read = tool({ inputSchema: z.object({ path: z.string() }), execute: read });
        const harmless = tool({ inputSchema: z.object({}), execute: async () => 'unused' });
        const f = fixture({
            Read,
            Grep: harmless,
            Glob: harmless,
            LS: harmless,
            Bash: harmless,
            Write: harmless,
            Edit: harmless,
            Task: harmless,
            askUserQuestion: harmless,
            write_memory: harmless,
            mcp_write: harmless
        });
        const model = new MockLanguageModelV4({
            doGenerate: [
                {
                    content: [
                        { type: 'tool-call', toolCallId: 'nested-read', toolName: 'Read', input: '{"path":"code.ts"}' }
                    ],
                    finishReason: { unified: 'tool-calls', raw: undefined },
                    usage,
                    warnings: []
                },
                textResult('Conclusion: code.ts contains synthetic evidence')
            ]
        });
        vi.mocked(createModel).mockReturnValue(model);
        expect(await execute(f.tools)).toMatchObject({
            description: 'Investigate',
            role: 'explorer',
            ok: true,
            steps: 2,
            tools: ['Read'],
            successfulTools: ['Read'],
            tokens: 4,
            result: 'Conclusion: code.ts contains synthetic evidence'
        });
        expect(createModel).toHaveBeenLastCalledWith(modelConfig);
        expect(read).toHaveBeenCalledOnce();
        expect(read.mock.calls[0][0]).toEqual({ path: 'code.ts' });
        expect(model.doGenerateCalls).toHaveLength(2);
        expect(model.doGenerateCalls[0].tools?.map((t) => t.name)).toEqual([
            'load_skill',
            'list_skills',
            'Read',
            'Grep',
            'Glob',
            'LS'
        ]);
        expect(model.doGenerateCalls[0].prompt[0]).toMatchObject({
            role: 'system',
            content: expect.stringContaining('Synthetic skill catalog')
        });
        expect(model.doGenerateCalls[0].prompt).toContainEqual({
            role: 'user',
            content: [{ type: 'text', text: 'Find synthetic evidence' }]
        });
        expect(model.doGenerateCalls[1].prompt).toContainEqual(expect.objectContaining({ role: 'tool' }));
    });

    it('handles a sparse parent toolset and can execute readonly skill metadata', async () => {
        const f = fixture();
        const model = new MockLanguageModelV4({
            doGenerate: [
                {
                    content: [{ type: 'tool-call', toolCallId: 'nested-list', toolName: 'list_skills', input: '{}' }],
                    finishReason: { unified: 'tool-calls', raw: undefined },
                    usage,
                    warnings: []
                },
                textResult('No skills available')
            ]
        });
        vi.mocked(createModel).mockReturnValue(model);
        expect(await execute(f.tools)).toMatchObject({ description: 'Investigate', result: 'No skills available' });
        expect(f.fake.listMetadata).toHaveBeenCalledOnce();
        expect(model.doGenerateCalls[0].tools?.map((t) => t.name)).toEqual(['load_skill', 'list_skills']);
    });

    it('repairs a skill id in a nested SDK loop without exposing unmounted code tools', async () => {
        const Read = tool({ inputSchema: z.object({ path: z.string() }), execute: async () => 'resource evidence' });
        const f = fixture({ Read });
        f.fake.getMetadataById.mockReturnValue({
            id: 'shared-skill',
            name: 'Shared skill',
            description: 'Synthetic',
            dirPath: '/synthetic/shared-skill',
            loaded: false,
            disabled: false,
            source: 'builtin',
            editable: false
        });
        f.fake.get.mockResolvedValue({
            id: 'shared-skill',
            name: 'Shared skill',
            description: 'Synthetic',
            systemPrompt: 'Read references/guide.md as needed.',
            tools: { Read, custom_write: Read },
            toolInfo: []
        });
        const model = new MockLanguageModelV4({
            doGenerate: [
                {
                    content: [{ type: 'tool-call', toolCallId: 'nested-skill', toolName: 'shared-skill', input: '{}' }],
                    finishReason: { unified: 'tool-calls', raw: undefined },
                    usage,
                    warnings: []
                },
                textResult('Shared instructions loaded')
            ]
        });
        vi.mocked(createModel).mockReturnValue(model);
        expect(await execute(f.tools)).toMatchObject({
            description: 'Investigate',
            result: 'Shared instructions loaded'
        });
        const toolMessage = model.doGenerateCalls[1].prompt.find((message) => message.role === 'tool');
        expect(toolMessage).toMatchObject({
            content: [
                {
                    toolName: 'load_skill',
                    toolCallId: 'nested-skill',
                    output: {
                        type: 'json',
                        value: {
                            instructions: 'Read references/guide.md as needed.',
                            skillTools: ['Read'],
                            files: []
                        }
                    }
                }
            ]
        });
        expect(f.fake.get).toHaveBeenCalledWith('shared-skill', true);
        expect(JSON.stringify(toolMessage)).not.toContain('/synthetic/shared-skill');
        expect(model.doGenerateCalls[1].tools?.map((entry) => entry.name)).not.toContain('custom_write');
    });

    it.each([new Error('fake model failure'), 'non-error failure'])(
        'structures model failures %s without throwing',
        async (error) => {
            const f = fixture();
            const model = new MockLanguageModelV4({
                doGenerate: async () => {
                    throw error;
                }
            });
            vi.mocked(createModel).mockReturnValue(model);
            expect(await execute(f.tools)).toMatchObject({
                description: 'Investigate',
                ok: false,
                error: expect.stringContaining('子任务执行失败')
            });
        }
    );

    it.each([
        ['planner', '拆解目标'],
        ['reviewer', '独立复核'],
        ['writer', '撰稿']
    ])('isolates role %s', async (role, instruction) => {
        const f = fixture();
        const model = new MockLanguageModelV4({ doGenerate: async () => textResult('done') });
        vi.mocked(createModel).mockReturnValue(model);
        expect(
            await f.tools.Task.execute!({ description: 'role', prompt: 'check', subagent_type: role }, options)
        ).toMatchObject({ ok: true, role });
        expect(model.doGenerateCalls[0].prompt[0]).toMatchObject({ content: expect.stringContaining(instruction) });
        expect(model.doGenerateCalls[0].tools?.map((t) => t.name)).toEqual(['load_skill', 'list_skills']);
    });

    it('stops high token tool loops before the next call', async () => {
        const f = fixture();
        const model = new MockLanguageModelV4({
            doGenerate: async () => ({
                ...textResult('partial'),
                content: [{ type: 'tool-call', toolCallId: 'budget', toolName: 'list_skills', input: '{}' }],
                finishReason: { unified: 'tool-calls', raw: undefined },
                usage: { ...usage, inputTokens: { ...usage.inputTokens, total: 100000 } }
            })
        });
        vi.mocked(createModel).mockReturnValue(model);
        expect(await execute(f.tools)).toMatchObject({ ok: false, error: '达到用量上限', steps: 1 });
        expect(model.doGenerateCalls).toHaveLength(1);
    });

    it('cancels in-flight generation and releases its slot', async () => {
        const f = fixture();
        const controller = new AbortController();
        const model = new MockLanguageModelV4({
            doGenerate: async ({ abortSignal }) => {
                controller.abort();
                expect(abortSignal?.aborted).toBe(true);
                return textResult('partial');
            }
        });
        vi.mocked(createModel).mockReturnValue(model);
        expect(
            await f.tools.Task.execute!(
                { description: 'test', prompt: 'check' },
                { ...options, abortSignal: controller.signal }
            )
        ).toMatchObject({ ok: false, error: '子任务已取消' });
        expect(model.doGenerateCalls[0].abortSignal?.aborted).toBe(true);
    });

    it('enforces the 25-step budget for a model repeatedly calling read-only tools', async () => {
        const f = fixture();
        const model = new MockLanguageModelV4({
            doGenerate: async () => ({
                content: [{ type: 'tool-call', toolCallId: 'loop-list', toolName: 'list_skills', input: '{}' }],
                finishReason: { unified: 'tool-calls', raw: undefined },
                usage,
                warnings: []
            })
        });
        vi.mocked(createModel).mockReturnValue(model);
        expect(await execute(f.tools)).toMatchObject({
            description: 'Investigate',
            ok: false,
            error: '达到步数上限',
            steps: 25
        });
        expect(model.doGenerateCalls).toHaveLength(25);
        expect(f.fake.listMetadata).toHaveBeenCalledTimes(25);
    });
});
describe('角色路由与委派策略', () => {
    const profile = {
        id: 'explorer',
        name: '样例角色',
        enabled: true,
        builtin: true,
        instructions: '仅分析样例',
        access: 'read' as const,
        maxSteps: 10,
        maxTokens: 25000,
        automation: true
    };
    it('省略角色时只从本次可用名单选择', async () => {
        vi.mocked(createModel).mockReturnValue(new MockLanguageModelV4({ doGenerate: async () => textResult('ok') }));
        const f = fixture({}, { agents: ['writer', 'reviewer'].map((id) => ({ ...profile, id })), automation: true });
        expect(await f.tools.Task.execute!({ description: '检查', prompt: '核对' }, options)).toMatchObject({
            ok: true,
            role: 'writer'
        });
    });
    it('定时任务只传文本，以选定模型计费，费用阈值阻止下一步', async () => {
        const model = new MockLanguageModelV4({ doGenerate: async () => textResult('ok') });
        vi.mocked(createModel).mockReturnValue(model);
        const config = {
            ...modelConfig,
            modelName: 'cheaper',
            pricing: { currency: 'USD' as const, input: 2, output: 3 }
        };
        const f = fixture(
            { Read: tool({ inputSchema: z.object({}), execute: async () => '' }) },
            { agents: [{ ...profile, model: 'sample/cheaper' }], automation: true, resolveModelRef: () => config }
        );
        expect(await execute(f.tools)).toMatchObject({
            ok: true,
            model: 'sample/cheaper',
            cost: { currency: 'USD', amount: 0.000005 }
        });
        expect(createModel).toHaveBeenLastCalledWith(config);
        expect(model.doGenerateCalls[0].tools ?? []).toHaveLength(0);
        const toolModel = new MockLanguageModelV4({
            doGenerate: async () => ({
                ...textResult(''),
                content: [{ type: 'tool-call', toolName: 'list_skills', toolCallId: 'price-limit', input: '{}' }],
                finishReason: { unified: 'tool-calls', raw: undefined }
            })
        });
        vi.mocked(createModel).mockReturnValue(toolModel);
        const limited = fixture(
            {},
            { modelConfig: config, agents: [{ ...profile, costLimit: 0.000004, currency: 'USD' }] }
        );
        expect(await execute(limited.tools)).toMatchObject({ ok: false, error: '达到费用上限' });
        expect(toolModel.doGenerateCalls).toHaveLength(1);
    });
    it('模型失效、价格缺失时拒绝回落；禁用的角色不可调用', async () => {
        const f = fixture({}, { agents: [{ ...profile, model: 'missing/gone' }], resolveModelRef: () => null });
        expect(await execute(f.tools)).toMatchObject({ ok: false, error: expect.stringContaining('指定模型不可用') });
        expect(
            await execute(fixture({}, { agents: [{ ...profile, costLimit: 1, currency: 'USD' }] }).tools)
        ).toMatchObject({ ok: false, error: expect.stringContaining('价格') });
        expect(fixture({}, { agents: [] }).tools.Task).toBeUndefined();
    });
    it('执行助手经实际只读工具获得版本，返回提案而不写入', async () => {
        const model = new MockLanguageModelV4({
            doGenerate: [
                {
                    ...textResult(''),
                    content: [
                        { type: 'tool-call', toolName: 'Read', toolCallId: 'read-proposal', input: '{"path":"doc.md"}' }
                    ],
                    finishReason: { unified: 'tool-calls', raw: undefined }
                },
                textResult(JSON.stringify({ file_path: 'doc.md', old_string: 'abc', new_string: 'def' }))
            ]
        });
        vi.mocked(createModel).mockReturnValue(model);
        let available = false;
        const recordRun = vi.fn(async () => {});
        const f = fixture(
            { Read: tool({ inputSchema: z.object({ path: z.string() }), execute: async () => ({ content: 'abc' }) }) },
            { canPropose: () => available, recordRun, agents: [{ ...profile, id: 'worker' }] }
        );
        expect(
            await f.tools.Task.execute!({ description: '检查', prompt: '修改', subagent_type: 'worker' }, options)
        ).toMatchObject({ ok: false, error: expect.stringContaining('Edit') });
        expect(recordRun).not.toHaveBeenCalled();
        available = true;
        expect(
            await f.tools.Task.execute!({ description: '检查', prompt: '修改', subagent_type: 'worker' }, options)
        ).toMatchObject({
            ok: true,
            proposal: { proposal_id: expect.any(String), expected_version: expect.any(String), new_string: 'def' }
        });
        expect(recordRun).toHaveBeenLastCalledWith(expect.objectContaining({ state: 'proposed' }), expect.any(String));
        expect(model.doGenerateCalls[0].tools?.map((t) => t.name)).not.toContain('Edit');
    });
});

it('超额请求不登记新版本，记录保存失败也不返回成功', async () => {
    vi.mocked(createModel).mockReturnValue(new MockLanguageModelV4({ doGenerate: async () => textResult('ok') }));
    const startRun = vi.fn(async () => undefined);
    const f = fixture(
        {},
        {
            startRun,
            recordRun: async (r) => {
                if (r.state === 'completed') throw Error('disk');
            }
        }
    );
    for (let i = 0; i < 6; i++)
        expect(await execute(f.tools)).toMatchObject({ ok: false, error: expect.stringContaining('保存') });
    expect(await execute(f.tools)).toMatchObject({ ok: false, error: expect.stringContaining('6 个') });
    expect(startRun).toHaveBeenCalledTimes(6);
});
it('末步用量缺失不能按成功返回', async () => {
    const f = fixture();
    const model = new MockLanguageModelV4({
        doGenerate: async () => ({
            ...textResult('ok'),
            usage: { ...usage, inputTokens: { ...usage.inputTokens, total: undefined } }
        })
    });
    vi.mocked(createModel).mockReturnValue(model);
    expect(await execute(f.tools)).toMatchObject({ ok: false, steps: 1, error: expect.stringContaining('用量缺失') });
    expect(model.doGenerateCalls).toHaveLength(1);
});

it('委派前拒绝缺失能力，返回文字不能替代必需工具证据', async () => {
    const { tools } = fixture({ Read: tool({ inputSchema: z.object({}), execute: async () => 'ok' }) });
    const model = new MockLanguageModelV4({ doGenerate: [textResult('已读取'), textResult('[BLOCKED] 缺少材料')] });
    vi.mocked(createModel).mockReturnValue(model);
    const run = (requiredTools: string[]) =>
        tools.Task.execute!({ description: '核对', prompt: '核对', requiredTools }, options);
    expect(await tools.Task.execute!({ taskId: '1', description: '调研', prompt: '核对' }, options)).toMatchObject({
        ok: false,
        error: expect.stringContaining('requiredTools')
    });
    expect(await run(['WebFetch'])).toMatchObject({ ok: false, error: expect.stringContaining('角色缺少') });
    expect(model.doGenerateCalls).toHaveLength(0);
    expect(await run(['Read'])).toMatchObject({
        ok: false,
        successfulTools: [],
        error: expect.stringContaining('Read')
    });
    expect(await run([])).toMatchObject({ ok: false, error: expect.stringContaining('缺少材料') });
});
