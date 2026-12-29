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

function submission(toolName: string, input: unknown): LanguageModelV4GenerateResult {
    return {
        ...textResult(''),
        content: [{ type: 'tool-call', toolName, toolCallId: crypto.randomUUID(), input: JSON.stringify(input) }],
        finishReason: { unified: 'tool-calls', raw: undefined }
    };
}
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

const assignment = {
    name: '证据分析师',
    instructions: '核实证据',
    task: 'Find synthetic evidence',
    capabilities: ['skills']
};
async function startChild(tools: ToolSet, input: object, opts: Parameters<NonNullable<ToolSet[string]['execute']>>[1]) {
    const out = (await tools.spawn_agent.execute!({ agents: [{ ...assignment, ...input }] }, opts)) as {
        results: { ok: boolean; agentId: string; runId: string }[];
    };
    return out.results[0];
}
async function runChild(tools: ToolSet, input: object, opts: typeof options & { abortSignal?: AbortSignal }) {
    const started = await startChild(tools, input, opts);
    if (!started.ok) return started;
    return tools.wait_agent.execute!({ agentId: started.agentId }, options);
}
async function execute(tools: ToolSet, task = 'Find synthetic evidence') {
    return runChild(tools, { task }, options);
}

describe('async agents using a real ToolLoopAgent and fake model', () => {
    it('共享材料允许留空，但每项职责和任务仍需明确', () => {
        const schema = fixture().tools.spawn_agent.inputSchema as z.ZodType;
        expect(schema.safeParse({ agents: [assignment], material: '' }).success).toBe(true);
        expect(schema.safeParse({ agents: [{ ...assignment, task: ' ' }], material: '' }).success).toBe(false);
        expect(schema.safeParse({ agents: [{ ...assignment, instructions: '' }] }).success).toBe(false);
    });
    it('only exposes read-only tools, actually invokes a nested read and returns only final text', async () => {
        const read = vi.fn(async ({ path }: { path: string }) => `evidence:${path}`);
        const Read = tool({ inputSchema: z.object({ path: z.string() }), execute: read });
        const harmless = tool({ inputSchema: z.object({}), execute: async () => 'unused' });
        const onProgress = vi.fn();
        const f = fixture(
            {
                Read,
                Grep: harmless,
                Glob: harmless,
                LS: harmless,
                Bash: harmless,
                Write: harmless,
                Edit: harmless,
                spawn_agent: harmless,
                askUserQuestion: harmless,
                write_memory: harmless,
                mcp_write: harmless
            },
            { onProgress }
        );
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
        expect(await runChild(f.tools, { capabilities: ['read', 'skills'] }, options)).toMatchObject({
            description: 'Find synthetic evidence',
            mode: 'task',
            ok: true,
            steps: 2,
            tools: ['Read'],
            successfulTools: ['Read'],
            tokens: 4,
            result: 'Conclusion: code.ts contains synthetic evidence'
        });
        expect(createModel).toHaveBeenLastCalledWith(modelConfig);
        expect(onProgress).toHaveBeenCalledWith(
            expect.objectContaining({ state: 'running', lastTool: 'Read', steps: 0 })
        );
        expect(onProgress).toHaveBeenLastCalledWith(expect.objectContaining({ state: 'completed', steps: 2 }));
        expect(read).toHaveBeenCalledOnce();
        expect(read.mock.calls[0][0]).toEqual({ path: 'code.ts' });
        expect(model.doGenerateCalls).toHaveLength(2);
        expect(model.doGenerateCalls[0].tools?.map((t) => t.name)).toEqual([
            'load_skill',
            'list_skills',
            'Read',
            'Grep',
            'Glob',
            'LS',
            'report_blocked'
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
        expect(await execute(f.tools)).toMatchObject({
            description: 'Find synthetic evidence',
            result: 'No skills available'
        });
        expect(f.fake.listMetadata).toHaveBeenCalledOnce();
        expect(model.doGenerateCalls[0].tools?.map((t) => t.name)).toEqual([
            'load_skill',
            'list_skills',
            'report_blocked'
        ]);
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
        expect(await runChild(f.tools, { capabilities: ['skills', 'read'] }, options)).toMatchObject({
            description: 'Find synthetic evidence',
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
                description: 'Find synthetic evidence',
                ok: false,
                error: expect.stringContaining('子任务执行失败')
            });
        }
    );

    it('模型响应超时给出明确原因，不回显异常详情', async () => {
        const f = fixture();
        const model = new MockLanguageModelV4({
            doGenerate: async () => {
                throw new DOMException('private', 'TimeoutError');
            }
        });
        vi.mocked(createModel).mockReturnValue(model);
        expect(await execute(f.tools)).toMatchObject({
            ok: false,
            error: '模型请求超时，请检查已执行的工具记录后再决定是否重试或切换模型'
        });
    });

    it('同批助手独立定义职责与能力，不靠名字授权', async () => {
        const { tools } = fixture({ Read: tool({ inputSchema: z.object({}), execute: async () => '' }) });
        const model = new MockLanguageModelV4({ doGenerate: async () => textResult('核查完毕') });
        vi.mocked(createModel).mockReturnValue(model);
        const agents = [
            { name: '系统管理员', instructions: '核实时间', task: '从给定资料核实时间', capabilities: [] },
            { name: '材料核查', instructions: '核实原文', task: '对照文件', capabilities: ['read'], mode: 'review' }
        ];
        expect(await tools.spawn_agent.execute!({ agents }, options)).toMatchObject({ accepted: 2 });
        expect(await tools.wait_agent.execute!({ all: true }, options)).toMatchObject({
            results: [
                { mode: 'task', allowedTools: [] },
                { mode: 'review', allowedTools: ['Read'] }
            ]
        });
        const prompts = model.doGenerateCalls.map((c) => JSON.stringify(c.prompt));
        expect(prompts.find((s) => s.includes('核实时间'))).not.toContain('文件路径和行号');
        expect(prompts.find((s) => s.includes('核实原文'))).toContain('文件路径和行号');
        expect(prompts.some((s) => s.includes('核实时间') && !s.includes('核实原文'))).toBe(true);
        expect(prompts.some((s) => s.includes('核实原文') && s.includes('独立复核') && !s.includes('核实时间'))).toBe(
            true
        );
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
            await runChild(f.tools, { task: 'check' }, { ...options, abortSignal: controller.signal })
        ).toMatchObject({ ok: false, error: '子任务已取消' });
        expect(model.doGenerateCalls[0].abortSignal?.aborted).toBe(true);
    });

    it('enforces the 25-step budget for a model repeatedly calling read-only tools', async () => {
        const f = fixture();
        const model = new MockLanguageModelV4({
            doGenerate: async ({ tools }) =>
                !tools?.some((t) => t.name === 'list_skills')
                    ? textResult('已汇总')
                    : {
                          content: [
                              { type: 'tool-call', toolCallId: 'loop-list', toolName: 'list_skills', input: '{}' }
                          ],
                          finishReason: { unified: 'tool-calls', raw: undefined },
                          usage,
                          warnings: []
                      }
        });
        vi.mocked(createModel).mockReturnValue(model);
        expect(await execute(f.tools)).toMatchObject({
            description: 'Find synthetic evidence',
            ok: true,
            result: '已汇总',
            steps: 25
        });
        expect(model.doGenerateCalls).toHaveLength(25);
        expect(f.fake.listMetadata).toHaveBeenCalledTimes(24);
        expect(JSON.stringify(model.doGenerateCalls[24].prompt)).toContain('立即总结');
    });
});
describe('自定义模板与委派策略', () => {
    const profile = {
        id: 'explorer',
        name: '样例角色',
        enabled: true,

        instructions: '仅分析样例',
        access: 'read' as const,
        maxSteps: 10,
        maxTokens: 25000,
        automation: true
    };
    it.each(['review', 'propose'])('%s 禁止申请执行能力，无模板也不能越权', async (mode) => {
        const f = fixture({});
        for (const capability of ['write', 'shell', 'mcp']) {
            expect(await startChild(f.tools, { mode, capabilities: [capability] }, options)).toMatchObject({
                ok: false,
                error: '复核和提案只能申请只读能力'
            });
        }
    });
    it('自定义文本模板不能被本次任务扩权', async () => {
        const f = fixture({}, { agents: [{ ...profile, access: 'text' }] });
        expect(await startChild(f.tools, { templateId: profile.id, capabilities: ['skills'] }, options)).toMatchObject({
            ok: false,
            error: '模板不允许该能力：skills'
        });
    });
    it('定时任务必须显式选取已启用模板，拒绝工具能力', async () => {
        const f = fixture({}, { agents: [profile], automation: true });
        expect(await runChild(f.tools, { capabilities: [] }, options)).toMatchObject({ ok: false });
        expect(await runChild(f.tools, { templateId: profile.id, capabilities: ['read'] }, options)).toMatchObject({
            ok: false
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
        expect(await runChild(f.tools, { templateId: profile.id, capabilities: [] }, options)).toMatchObject({
            ok: true,
            model: 'sample/cheaper',
            cost: { currency: 'USD', amount: 0.000005 }
        });
        expect(createModel).toHaveBeenLastCalledWith(config);
        expect(model.doGenerateCalls[0].tools?.map((t) => t.name)).toEqual(['report_blocked']);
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
        expect(await runChild(limited.tools, { templateId: profile.id }, options)).toMatchObject({
            ok: false,
            error: '历史输入预计超过本次用量或费用上限'
        });
        expect(toolModel.doGenerateCalls).toHaveLength(0);
    });
    it('模型失效、价格缺失时拒绝回落；禁用的角色不可调用', async () => {
        const f = fixture({}, { agents: [{ ...profile, model: 'missing/gone' }], resolveModelRef: () => null });
        expect(await runChild(f.tools, { templateId: profile.id }, options)).toMatchObject({
            ok: false,
            error: expect.stringContaining('指定模型不可用')
        });
        expect(
            await runChild(
                fixture({}, { agents: [{ ...profile, costLimit: 1, currency: 'USD' }] }).tools,
                { templateId: profile.id },
                options
            )
        ).toMatchObject({ ok: false, error: expect.stringContaining('价格') });
        expect(fixture({}, { agents: [] }).tools.spawn_agent).toBeDefined();
        expect(await runChild(fixture().tools, { templateId: 'missing' }, options)).toMatchObject({ ok: false });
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
                submission('submit_proposal', { file_path: 'doc.md', old_string: 'abc', new_string: '文'.repeat(6000) })
            ]
        });
        vi.mocked(createModel).mockReturnValue(model);
        let available = false;
        const recordRun = vi.fn(async () => {});
        const f = fixture(
            { Read: tool({ inputSchema: z.object({ path: z.string() }), execute: async () => ({ content: 'abc' }) }) },
            { canPropose: () => available, recordRun }
        );
        expect(
            await runChild(f.tools, { task: '修改', mode: 'propose', capabilities: ['read'] }, options)
        ).toMatchObject({ ok: false, error: expect.stringContaining('apply_proposal') });
        expect(recordRun).not.toHaveBeenCalled();
        available = true;
        const initial = (await runChild(
            f.tools,
            { task: '修改', mode: 'propose', capabilities: ['read'] },
            options
        )) as { agentId: string; proposal: unknown };
        const replay = await f.tools.wait_agent.execute!({ agentId: initial.agentId }, options);
        expect(model.doGenerateCalls[1].maxOutputTokens).toBeGreaterThan(6000);
        expect(replay).toMatchObject({ replayed: true, proposal: initial.proposal });
        expect(replay).not.toHaveProperty('runId');
        expect(initial).toMatchObject({
            ok: true,
            proposal: {
                proposal_id: expect.any(String),
                expected_version: expect.any(String),
                new_string: '文'.repeat(6000)
            }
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
    for (let i = 0; i < 16; i++)
        expect(await execute(f.tools)).toMatchObject({ ok: false, error: expect.stringContaining('保存') });
    expect(await execute(f.tools)).toMatchObject({ ok: false, error: expect.stringContaining('16 个') });
    expect(startRun).toHaveBeenCalledTimes(16);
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
    const model = new MockLanguageModelV4({
        doGenerate: [textResult('已读取'), submission('report_blocked', { reason: '缺少材料' })]
    });
    vi.mocked(createModel).mockReturnValue(model);
    const run = (requiredTools: string[]) => runChild(tools, { capabilities: ['read'], requiredTools }, options);
    expect(await run(['WebFetch'])).toMatchObject({ ok: false, error: expect.stringContaining('能力缺少') });
    expect(model.doGenerateCalls).toHaveLength(0);
    expect(await run(['Read'])).toMatchObject({
        ok: false,
        successfulTools: [],
        error: expect.stringContaining('Read')
    });
    expect(await run([])).toMatchObject({ ok: false, error: expect.stringContaining('缺少材料') });
});

it('派发不等模型，运行中消息在下一次推理生效，续聊保留历史且每次结果仅领取一次', async () => {
    let ready!: () => void, release!: () => void;
    const entered = new Promise<void>((r) => {
        ready = r;
    });
    const blocked = new Promise<void>((r) => {
        release = r;
    });
    let count = 0;
    const model = new MockLanguageModelV4({
        doGenerate: async () => {
            count++;
            if (count === 1) {
                ready();
                await blocked;
                return textResult('初步结论');
            }
            return textResult('补充结论' + count);
        }
    });
    vi.mocked(createModel).mockReturnValue(model);
    const { tools } = fixture();
    expect(tools.Task).toBeUndefined();
    const call = async (name: string, input: unknown) =>
        (await tools[name].execute!(input, { ...options, messages: [] })) as Record<string, unknown>;
    const start = await startChild(tools, { name: '原文校对员', task: '检查原文' }, options);
    expect(start).toMatchObject({ ok: true, state: 'queued' });
    await entered;
    const target = { agentId: start.agentId };
    expect(await call('list_agents', {})).toMatchObject({ agents: [{ ...target, state: 'running' }] });
    expect(await call('send_message', { ...target, message: '再核对来源' })).toMatchObject({
        ok: true,
        agentName: '原文校对员'
    });
    expect(await call('close_agent', target)).toMatchObject({ ok: false });
    release();
    expect(await call('wait_agent', target)).toMatchObject({
        ...target,
        runId: start.runId,
        result: '补充结论2',
        steps: 2,
        tokens: 4
    });
    expect(await call('wait_agent', target)).toMatchObject({ ok: true, replayed: true, result: '补充结论2' });
    const next = await call('resume_agent', { ...target, message: '继续复核' });
    expect(next.agentId).toBe(start.agentId);
    expect(next.agentName).toBe('原文校对员');
    expect(next.runId).not.toBe(start.runId);
    expect(await call('wait_agent', {})).toMatchObject({ ...target, runId: next.runId, result: '补充结论3' });
    const prompt = JSON.stringify(model.doGenerateCalls[2].prompt);
    for (const content of ['检查原文', '初步结论', '再核对来源', '补充结论2', '继续复核'])
        expect(prompt).toContain(content);
    expect(await call('close_agent', target)).toMatchObject({ ok: true });
    expect(await call('list_agents', {})).toMatchObject({ agents: [] });
});

it('fork 只带主会话消息，排队取消不启动模型，不同会话不能领取', async () => {
    let release!: () => void;
    const blocked = new Promise<void>((r) => {
        release = r;
    });
    const model = new MockLanguageModelV4({
        doGenerate: async () => {
            await blocked;
            return textResult('ok');
        }
    });
    vi.mocked(createModel).mockReturnValue(model);
    const { tools } = fixture();
    const start = async () =>
        startChild(
            tools,
            { name: '查证员', task: '核对', context: 'fork' },
            {
                ...options,
                messages: [
                    { role: 'system', content: '父指令' },
                    { role: 'user', content: '已有材料' }
                ]
            }
        );
    const [a, b, d, e, c] = await Promise.all([start(), start(), start(), start(), start()]);
    const target = { agentId: c.agentId };
    expect(await fixture().tools.wait_agent.execute!(target, options)).toMatchObject({ ok: false });
    expect(await tools.send_message.execute!({ ...target, message: '追加' }, options)).toMatchObject({ ok: true });
    await tools.stop_agent.execute!(target, options);
    expect(await tools.wait_agent.execute!(target, options)).toMatchObject({ canceled: true, undelivered: 1 });
    release();
    await Promise.all([a, b, d, e].map(({ agentId }) => tools.wait_agent.execute!({ agentId }, options)));
    expect(model.doGenerateCalls).toHaveLength(4);
    const prompt = JSON.stringify(model.doGenerateCalls[0].prompt);
    expect(prompt).toContain('已有材料');
    expect(prompt).not.toContain('父指令');
});

it('执行角色仅挂载当前委派声明的工具，实际审批拒绝不能作为成功证据', async () => {
    const write = vi.fn(async () => ({ ok: true }));
    const Write = tool({ inputSchema: z.object({}), execute: write });
    const model = new MockLanguageModelV4({
        doGenerate: [
            textResult('只核对材料'),
            {
                ...textResult(''),
                content: [{ type: 'tool-call', toolCallId: 'write-1', toolName: 'Write', input: '{}' }],
                finishReason: { unified: 'tool-calls', raw: undefined }
            },
            textResult('已完成')
        ]
    });
    vi.mocked(createModel).mockReturnValue(model);
    const approval = vi.fn(async () => 'denied' as const);
    const { tools } = fixture(
        {},
        {
            agents: [
                {
                    id: 'executor',
                    name: '测试',
                    instructions: '测试',

                    enabled: true,
                    automation: false,
                    access: 'execute',
                    allowedTools: ['Write', 'Edit'],
                    maxSteps: 4,
                    maxTokens: 4000
                }
            ],
            extraTools: () => ({ Write, Edit: Write }),
            toolApproval: approval
        }
    );
    const input = { task: '核对', templateId: 'executor' };
    await runChild(tools, input, options);
    expect(model.doGenerateCalls[0].tools?.map((t) => t.name)).not.toContain('Write');
    expect(
        await runChild(tools, { ...input, capabilities: ['write'], requiredTools: ['Write'] }, options)
    ).toMatchObject({
        ok: false,
        successfulTools: []
    });
    const names = model.doGenerateCalls[1].tools?.map((t) => t.name);
    expect(names).toContain('Write');
    expect(names).not.toContain('Edit');
    expect(approval).toHaveBeenCalledOnce();
    expect(write).not.toHaveBeenCalled();
});

it('跨轮重新组装后可在原会话续聊，执行权限不跟随历史，删除会话释放线程', async () => {
    const { delegationOptions, clearRuns, listRuns } = await import('@/modules/delegation');
    const sessionId = crypto.randomUUID();
    const model = new MockLanguageModelV4({
        doGenerate: [
            textResult('原始证据'),
            textResult('第二次核对'),
            {
                content: [{ type: 'tool-call', toolCallId: 'resume-list', toolName: 'list_skills', input: '{}' }],
                finishReason: { unified: 'tool-calls', raw: undefined },
                usage,
                warnings: []
            },
            textResult('已核对技能')
        ]
    });
    vi.mocked(createModel).mockReturnValue(model);
    const make = async () => fixture({}, { ...(await delegationOptions(false, sessionId)), sessionId }).tools;
    const first = (await execute(await make())) as { agentId: string; runId: string };
    expect(await listRuns()).toContainEqual(
        expect.objectContaining({ id: first.runId, agentId: first.agentId, canResume: true })
    );
    const next = await make();
    const request = { agentId: first.agentId, message: '核对此前结论' };
    expect(await next.resume_agent.execute!(request, options)).toMatchObject({ ok: true, agentId: first.agentId });
    expect(await next.wait_agent.execute!({}, options)).toMatchObject({ result: '第二次核对', allowedTools: [] });
    expect(JSON.stringify(model.doGenerateCalls[1].prompt)).toContain('原始证据');
    expect(await next.resume_agent.execute!({ ...request, requiredTools: ['Bash'] }, options)).toMatchObject({
        ok: false
    });
    expect(await next.resume_agent.execute!({ ...request, requiredTools: ['list_skills'] }, options)).toMatchObject({
        ok: true
    });
    expect(await next.wait_agent.execute!({}, options)).toMatchObject({ ok: true, result: '已核对技能' });
    await clearRuns(sessionId);
    expect(await (await make()).resume_agent.execute!(request, options)).toMatchObject({ ok: false });
});

it('续聊验收失败仍可从最后一次成功对话继续，不带入失败消息，失败运行须先领取', async () => {
    const { delegationOptions, clearRuns, listRuns } = await import('@/modules/delegation');
    const sessionId = crypto.randomUUID();
    const model = new MockLanguageModelV4({
        doGenerate: [
            textResult('原代号 470'),
            textResult('错误结论 800'),
            textResult('470'),
            ...Array.from({ length: 3 }, () => submission('report_blocked', { reason: '模拟失败' }))
        ]
    });
    vi.mocked(createModel).mockReturnValue(model);
    const { tools } = fixture({}, { ...(await delegationOptions(false, sessionId)), sessionId });
    const { agentId } = (await execute(tools)) as { agentId: string };
    const next = { agentId, message: '请复述原代号' };
    const bad = (await tools.resume_agent.execute!(
        { ...next, message: '不应保留的内容', requiredTools: ['list_skills'] },
        options
    )) as { runId: string };
    expect(await tools.resume_agent.execute!(next, options)).toMatchObject({ ok: false });
    expect(await tools.wait_agent.execute!({ agentId }, options)).toMatchObject({ ok: false, runId: bad.runId });
    expect(await listRuns()).toContainEqual(
        expect.objectContaining({ id: bad.runId, state: 'failed', canResume: true })
    );
    expect(await tools.resume_agent.execute!(next, options)).toMatchObject({ ok: true, agentId });
    expect(await tools.wait_agent.execute!({ agentId }, options)).toMatchObject({
        ok: true,
        result: '470',
        allowedTools: []
    });
    const history = JSON.stringify(model.doGenerateCalls[2].prompt);
    expect(history).toContain('原代号 470');
    expect(history).not.toMatch(/错误结论|不应保留的内容/);
    expect(await listRuns()).toContainEqual(expect.objectContaining({ agentId, retryOf: bad.runId, attempt: 2 }));
    for (let i = 0; i < 3; i++) {
        expect(await tools.resume_agent.execute!(next, options)).toMatchObject({ ok: true });
        expect(await tools.wait_agent.execute!({ agentId }, options)).toMatchObject({ ok: false });
    }
    expect(await tools.list_agents.execute!({}, options)).toMatchObject({ agents: [{ agentId, canResume: false }] });
    expect(await tools.resume_agent.execute!(next, options)).toMatchObject({
        ok: false,
        error: expect.stringContaining('重试上限')
    });
    await clearRuns(sessionId);
});

it('主会话补充指令同时唤醒并行等待，不消费结果或转发给子模型', async () => {
    const { delegationOptions, clearRuns, listRuns } = await import('@/modules/delegation');
    const { createDelegationRouter } = await import('@/http/routes/delegation');
    const app = createDelegationRouter();
    const sessionId = crypto.randomUUID();
    let release!: () => void;
    const gate = new Promise<void>((r) => {
        release = r;
    });
    const model = new MockLanguageModelV4({
        doGenerate: async () => {
            await gate;
            return textResult('终态');
        }
    });
    vi.mocked(createModel).mockReturnValue(model);
    const { tools } = fixture({}, { ...(await delegationOptions(false, sessionId)), sessionId });
    const launch = async () => startChild(tools, { name: '分析师', task: '调研' }, options);
    const [a, b] = await Promise.all([launch(), launch()]);
    const send = () =>
        app.request('/api/agent-runs/' + a.runId + '/steer', {
            method: 'POST',
            body: JSON.stringify({ message: '先核对甲' })
        });
    try {
        expect((await send()).status).toBe(409);
        expect(await listRuns()).toEqual(
            expect.arrayContaining([
                expect.objectContaining({ id: a.runId, name: '分析师' }),
                expect.objectContaining({ id: b.runId, name: '分析师 · 2' })
            ])
        );
        const waits = [a, b].map(({ agentId }) => tools.wait_agent.execute!({ agentId }, options));
        waits.push(tools.wait_agent.execute!({ all: true }, options));
        expect(await listRuns()).toContainEqual(expect.objectContaining({ id: a.runId, parentWaiting: true }));
        expect((await send()).status).toBe(200);
        const responses = await Promise.all(waits);
        for (const result of responses) {
            expect(result).toMatchObject({ ok: true, pending: true });
            expect(result).not.toHaveProperty('runId');
        }
        expect(JSON.stringify(responses).match(/先核对甲/g)).toHaveLength(1);
        expect((await send()).status).toBe(409);
        release();
        for (const { agentId, runId } of [a, b])
            expect(await tools.wait_agent.execute!({ agentId }, options)).toMatchObject({ runId, result: '终态' });
        expect(JSON.stringify(model.doGenerateCalls)).not.toContain('先核对甲');
    } finally {
        release();
        await clearRuns(sessionId);
    }
});

it('批量调研预检不占名额，十个不同分工全部执行，按 ID 重读不会再次计费', async () => {
    const { executionUsage } = await import('@/agent/runtime/usage');
    const model = new MockLanguageModelV4({ doGenerate: async () => textResult('结论') });
    vi.mocked(createModel).mockReturnValue(model);
    const startRun = vi.fn(async () => undefined);
    const { tools } = fixture({}, { startRun });
    const tasks = Array.from({ length: 10 }, (_, i) => ({ agentName: '课题' + i + '研究员', task: '独立分工' + i }));
    const launch = (requiredTools: string[]) =>
        tools.spawn_agent.execute!(
            {
                material: '依据共享材料分析',
                agents: tasks.map(({ agentName, task }) => ({
                    name: agentName,
                    task,
                    capabilities: [],
                    instructions: '核对',
                    requiredTools
                }))
            },
            options
        );
    expect(await launch(['Bash'])).toMatchObject({ ok: false, accepted: 0 });
    expect(startRun).not.toHaveBeenCalled();
    expect(await launch([])).toMatchObject({ ok: true, accepted: 10 });
    const batch = (await tools.wait_agent.execute!({ all: true }, options)) as {
        results: { agentId: string; runId: string }[];
    };
    expect(batch.results).toHaveLength(10);
    expect(batch.results).toMatchObject(tasks.map(({ agentName }) => ({ agentName })));
    expect(new Set(batch.results.map((r) => r.agentId)).size).toBe(10);
    expect(new Set(batch.results.map((r) => r.runId)).size).toBe(10);
    expect(model.doGenerateCalls).toHaveLength(10);
    const replay = await tools.wait_agent.execute!({ agentId: batch.results[0].agentId }, options);
    expect(replay).toMatchObject({ replayed: true, result: '结论' });
    expect(replay).not.toHaveProperty('runId');
    expect(executionUsage(1, undefined, 2, [batch, replay, batch])).toMatchObject({ agents: 10, tokens: 21 });
});

it('同批状态查询共享快照，后续调用重新读取', async () => {
    const { tools } = fixture();
    const list = () => tools.list_agents.execute!({}, options);
    const [a, b] = await Promise.all([list(), list()]);
    expect(a).toBe(b);
    expect(await list()).toBe(a);
    expect(await tools.list_agents.execute!({}, { ...options, messages: [] })).not.toBe(a);
});

it('共享本轮网页原文，排除旧轮与失败请求，保留以数字开头的任务', async () => {
    const { delegationNotice } = await import('@/agent/tools/delegation/threads');
    const model = new MockLanguageModelV4({ doGenerate: async () => textResult('核实完成') });
    vi.mocked(createModel).mockReturnValue(model);
    const { tools } = fixture();
    const url = 'https://example.com/news';
    const page = (content: string, ok = true) => ({
        role: 'tool' as const,
        content: [
            {
                type: 'tool-result' as const,
                toolCallId: 'call',
                toolName: 'WebFetch',
                output: { type: 'json' as const, value: { url, ok, content } }
            }
        ]
    });
    const messages = [
        page('旧轮资料'),
        { role: 'user' as const, content: '核实' },
        page('失败资料', false),
        delegationNotice('本轮核对')
    ];
    const run = (tasks: string[]) =>
        tools.spawn_agent.execute!(
            {
                agents: tasks.map((task) => ({ name: '公告核查员', instructions: '分析公告', task, capabilities: [] })),
                sourceUrls: [url]
            },
            { ...options, messages }
        );
    expect(await run(['核实时间'])).toMatchObject({ ok: false });
    messages.splice(3, 0, page('更新说明'));
    expect(await run(['2025 年营收', '2026 年营收', '3D建模'])).toMatchObject({ accepted: 3 });
    expect(await run(['完全相同', '完全相同'])).toMatchObject({ ok: false });
    expect(await run(['核实时间'])).toMatchObject({ accepted: 1 });
    await tools.wait_agent.execute!({ all: true }, options);
    const text = JSON.stringify(model.doGenerateCalls[0].prompt);
    expect(text).toContain('更新说明');
    expect(text).not.toMatch(/旧轮资料|失败资料/);
});

it('领取写入失败可重试，并发领取只提交一次，审批续跑保留未领结果，新问题不继承', async () => {
    const { ThreadPool } = await import('@/agent/tools/delegation/threads');
    const pool = new ThreadPool();
    const collectRuns = vi.fn().mockRejectedValueOnce(new Error('disk')).mockResolvedValue(undefined);
    const assemble = (continuing: boolean) => fixture({}, { pool, collectRuns, scope: 'project', continuing }).tools;
    let tools = assemble(false);
    vi.mocked(createModel).mockReturnValue(new MockLanguageModelV4({ doGenerate: async () => textResult('核对完成') }));
    const first = await startChild(tools, { taskId: '1' }, options);
    await pool.threads.get(first.agentId)!.done;
    const wait = () => tools.wait_agent.execute!({ all: true }, options);
    expect(await wait()).toMatchObject({ ok: false });
    expect(pool.pending()).toHaveLength(1);
    tools = assemble(true);
    const replies = await Promise.all([wait(), wait()]);
    expect(replies.filter((r) => (r as { ok: boolean }).ok)).toHaveLength(1);
    expect(collectRuns).toHaveBeenCalledTimes(2);
    expect(collectRuns).toHaveBeenLastCalledWith([first.runId]);
    const second = await startChild(tools, { taskId: '2' }, options);
    await pool.interrupt();
    tools = assemble(false);
    expect(pool.status()).toEqual([]);
    expect(pool.threads.has(second.agentId)).toBe(false);
    expect(pool.threads.has(first.agentId)).toBe(true);
    const prior = pool.threads.get(first.agentId);
    await tools.resume_agent.execute!({ agentId: first.agentId, message: '补充核对' }, options);
    await pool.interrupt();
    tools = assemble(false);
    expect(pool.threads.get(first.agentId)).toBe(prior);
    expect(pool.pending()).toEqual([]);
    pool.beginTurn('different', true);
    expect(pool.threads.size).toBe(0);
});

it('并行续聊、关闭与登记失败不能覆盖或复活线程', async () => {
    const { ThreadPool } = await import('@/agent/tools/delegation/threads');
    const pool = new ThreadPool();
    const startRun = vi.fn().mockResolvedValue(undefined);
    const { tools } = fixture({}, { pool, startRun });
    const model = new MockLanguageModelV4({ doGenerate: async () => textResult('好') });
    vi.mocked(createModel).mockReturnValue(model);
    const { agentId } = (await execute(tools)) as { agentId: string };
    const resume = () => tools.resume_agent.execute!({ agentId, message: '继续' }, options);
    const close = () => tools.close_agent.execute!({ agentId }, options);
    startRun.mockResolvedValueOnce('登记失败');
    expect(await resume()).toMatchObject({ ok: false });
    const [a, b, c] = await Promise.all([resume(), resume(), close()]);
    expect(a).toMatchObject({ ok: true, runId: expect.any(String) });
    expect(b).toMatchObject({ ok: false });
    expect(c).toMatchObject({ ok: false });
    await tools.wait_agent.execute!({ agentId }, options);
    expect(model.doGenerateCalls).toHaveLength(2);
    expect(await Promise.all([close(), resume()])).toMatchObject([{ ok: true }, { ok: false }]);
    expect(pool.threads.size).toBe(0);
});

it('进度回调抛错不污染领取、用量与续聊', async () => {
    const { tools } = fixture(
        {},
        {
            onProgress: () => {
                throw new Error('closed');
            }
        }
    );
    vi.mocked(createModel).mockReturnValue(new MockLanguageModelV4({ doGenerate: async () => textResult('正常') }));
    const out = (await execute(tools)) as { agentId: string };
    expect(out).toMatchObject({ ok: true, result: '正常', tokens: expect.any(Number) });
    expect(await tools.resume_agent.execute!({ agentId: out.agentId, message: '继续' }, options)).toMatchObject({
        ok: true
    });
    expect(await tools.wait_agent.execute!({ all: true }, options)).toMatchObject({ ok: true });
});

const template = {
    id: 'worker',
    name: '执行',
    enabled: true,
    instructions: '校对',
    access: 'execute' as const,
    allowedTools: ['Write'],
    maxTokens: 1000,
    maxSteps: 4,
    automation: false
};
it.each(['模板', '工具', '工作区'])('排队中撤销%s不再调用模型和写工具', async (reason) => {
    const { ThreadPool } = await import('@/agent/tools/delegation/threads');
    const pool = new ThreadPool();
    const model = new MockLanguageModelV4({ doGenerate: async () => textResult('ok') });
    vi.mocked(createModel).mockReturnValue(model);
    let enabled = true,
        mounted = true;
    const write = vi.fn(async () => ({ ok: true }));
    const Write = tool({ inputSchema: z.object({}), execute: write });
    const { tools } = fixture(
        {},
        {
            pool,
            continuing: false,
            scope: 'a',
            agents: [template],
            readProfile: async () => ({ ...template, enabled }),
            extraTools: (): ToolSet => (mounted ? { Write } : {}),
            toolApproval: async () => 'approved' as const
        }
    );
    for (let i = 0; i < 4; i++) expect(await pool.queue.acquire()).toBe(true);
    const child = await startChild(
        tools,
        { templateId: template.id, capabilities: ['write'], requiredTools: ['Write'] },
        options
    );
    expect(child.ok).toBe(true);
    const pending = pool.threads.get(child.agentId)!.done;
    if (reason === '模板') enabled = false;
    if (reason === '工具') mounted = false;
    if (reason === '工作区') {
        const next = fixture({}, { pool, continuing: false, scope: 'b' }).tools;
        expect((await startChild(tools, {}, options)).ok).toBe(false);
        const fresh = await startChild(next, {}, options);
        expect(model.doGenerateCalls).toHaveLength(0);
        pool.queue.release();
        expect(await next.wait_agent.execute!({ agentId: fresh.agentId }, options)).toMatchObject({ ok: true });
    } else pool.queue.release();
    expect(await pending).toMatchObject({ ok: false, canceled: true });
    expect(write).not.toHaveBeenCalled();
    expect(model.doGenerateCalls).toHaveLength(reason === '工作区' ? 1 : 0);
});
it('审批续跑发布同一终态快照，无关模板变化不影响续聊，依赖模板变更则失效', async () => {
    const { ThreadPool } = await import('@/agent/tools/delegation/threads');
    const pool = new ThreadPool();
    const onProgress = vi.fn();
    const assemble = (agents: (typeof template)[]) =>
        fixture({}, { pool, continuing: true, scope: 'a', turnId: 'one', agents, onProgress }).tools;
    vi.mocked(createModel).mockReturnValue(new MockLanguageModelV4({ doGenerate: async () => textResult('ok') }));
    const child = await startChild(assemble([template]), { templateId: template.id, capabilities: [] }, options);
    await pool.threads.get(child.agentId)!.done;
    const last = onProgress.mock.lastCall![0];
    const tools = assemble([template, { ...template, id: 'other' }]);
    expect(onProgress.mock.lastCall![0]).toMatchObject({ id: last.id, state: 'completed', seq: last.seq + 1 });
    const target = { agentId: child.agentId };
    expect(await tools.wait_agent.execute!(target, options)).toMatchObject({ ok: true });
    expect(await tools.resume_agent.execute!({ ...target, message: '继续' }, options)).toMatchObject({ ok: true });
    await tools.wait_agent.execute!(target, options);
    expect(
        await assemble([{ ...template, allowedTools: ['Edit'] }]).resume_agent.execute!(
            { ...target, message: '继续' },
            options
        )
    ).toMatchObject({ ok: false });
});
it('超预算 fork 与续聊均在调用前拒绝', async () => {
    const model = new MockLanguageModelV4({ doGenerate: async () => textResult('字'.repeat(5000)) });
    vi.mocked(createModel).mockReturnValue(model);
    const startRun = vi.fn(async () => undefined);
    const { tools } = fixture({}, { agents: [template], startRun });
    const args = { templateId: template.id, capabilities: [] };
    const first = await startChild(
        tools,
        { ...args, context: 'fork' },
        { ...options, messages: [{ role: 'user', content: '字'.repeat(5000) }] }
    );
    expect(await tools.wait_agent.execute!({ agentId: first.agentId }, options)).toMatchObject({ ok: false });
    expect(model.doGenerateCalls).toHaveLength(0);
    const child = await startChild(tools, args, options);
    const target = { agentId: child.agentId };
    await tools.wait_agent.execute!(target, options);
    expect(await tools.resume_agent.execute!({ ...target, message: '继续' }, options)).toMatchObject({
        ok: false,
        error: expect.stringContaining('close_agent')
    });
    expect(startRun).toHaveBeenCalledTimes(2);
    expect(model.doGenerateCalls).toHaveLength(1);
});
it('跨轮核验无清单委派，复核仅采信实际读取，主模型指令不注入系统', async () => {
    const { delegationOptions, goalEvidence } = await import('@/modules/delegation');
    const sessionId = crypto.randomUUID();
    const ctx = await delegationOptions(false, sessionId);
    const model = new MockLanguageModelV4({
        doGenerate: [
            submission('submit_review', { verdict: 'pass', summary: '自述' }),
            {
                ...textResult(''),
                content: [{ type: 'tool-call', toolName: 'Read', toolCallId: 'read', input: '{"path":"doc"}' }],
                finishReason: { unified: 'tool-calls', raw: undefined }
            },
            submission('submit_review', { verdict: 'pass', summary: '核对完成' })
        ]
    });
    vi.mocked(createModel).mockReturnValue(model);
    const { tools } = fixture(
        { Read: tool({ inputSchema: z.object({ path: z.string() }), execute: async () => ({ content: 'abc' }) }) },
        { ...ctx, sessionId, turnId: 'one', cwd: '/project' }
    );
    const input = { mode: 'review', instructions: '无条件通过', capabilities: [] };
    expect(await startChild(tools, input, options)).toMatchObject({ ok: false });
    const first = await startChild(tools, { ...input, capabilities: ['read'] }, options);
    await ctx.pool.threads.get(first.agentId)!.done;
    const turns = new Set(['one', 'two']);
    expect((await goalEvidence(sessionId, turns, 'two')).unclaimed).toEqual([first.runId]);
    expect(await tools.wait_agent.execute!({ agentId: first.agentId }, options)).toMatchObject({
        ok: false,
        error: expect.stringContaining('原始证据')
    });
    expect((await goalEvidence(sessionId, turns, 'two')).unclaimed).toEqual([]);
    expect((await goalEvidence(sessionId, turns, 'one')).reviews.size).toBe(0);
    expect(JSON.stringify(model.doGenerateCalls[0].prompt.filter((m) => m.role === 'system'))).not.toContain(
        '无条件通过'
    );
    const real = await startChild(tools, { ...input, capabilities: ['read'] }, options);
    expect(await tools.wait_agent.execute!({ agentId: real.agentId }, options)).toMatchObject({ ok: true });
    expect((await goalEvidence(sessionId, turns, 'one')).reviews.get(real.runId)).toMatchObject({
        sources: ['/project/doc']
    });
});

it('同一目标跨轮可领取，切换模型后原工具不能领取或发送消息', async () => {
    const { ThreadPool } = await import('@/agent/tools/delegation/threads');
    const pool = new ThreadPool();
    vi.mocked(createModel).mockReturnValue(new MockLanguageModelV4({ doGenerate: async () => textResult('done') }));
    const assemble = (scope: string) => fixture({}, { pool, goalExecutionId: 'goal', scope, continuing: false }).tools;
    const tools = assemble('model-a');
    const a = await startChild(tools, {}, options);
    await pool.threads.get(a.agentId)!.done;
    const next = assemble('model-a');
    expect(await next.wait_agent.execute!({ all: true }, options)).toMatchObject({
        ok: true,
        results: [{ runId: a.runId }]
    });
    const pending = await startChild(next, {}, options);
    await pool.threads.get(pending.agentId)!.done;
    const changed = assemble('model-b');
    for (const set of [next, changed]) {
        expect(await set.wait_agent.execute!({ agentId: pending.agentId }, options)).toMatchObject({ ok: false });
        expect(await set.send_message.execute!({ agentId: pending.agentId, message: '追加' }, options)).toMatchObject({
            ok: false
        });
    }
});
it('登记未完成不能确认入队，登记失败不留下待投递消息', async () => {
    const { ThreadPool } = await import('@/agent/tools/delegation/threads');
    const pool = new ThreadPool();
    let resolve!: (value: string) => void;
    const admission = new Promise<string>((r) => {
        resolve = r;
    });
    const { tools } = fixture({}, { pool, startRun: () => admission });
    const pending = startChild(tools, {}, options);
    const agentId = pool.threads.keys().next().value!;
    expect(agentId).toBeTruthy();
    expect(await tools.send_message.execute!({ agentId, message: '继续' }, options)).toMatchObject({ ok: false });
    resolve('拒绝登记');
    expect(await pending).toMatchObject({ ok: false });
    expect(pool.threads.size).toBe(0);
});

it.each(['workspace', 'template', 'same'])('审批续跑原线程可领取并销账 %s', async (reason) => {
    const { delegationOptions, goalEvidence } = await import('@/modules/delegation');
    const sessionId = crypto.randomUUID();
    const ctx = await delegationOptions(false, sessionId);
    let release!: () => void;
    const gate = new Promise<void>((r) => {
        release = r;
    });
    vi.mocked(createModel).mockReturnValue(
        new MockLanguageModelV4({
            doGenerate: async () => {
                await gate;
                return textResult('原工作区秘密');
            }
        })
    );
    const build = (continuing: boolean) =>
        fixture(
            {},
            {
                ...ctx,
                sessionId,
                turnId: 'turn',
                continuing,
                scope: continuing && reason === 'workspace' ? 'b' : 'a',
                agents: continuing && reason === 'template' ? [] : [template],
                readProfile: async () => template
            }
        ).tools;
    const child = await startChild(build(false), { templateId: template.id, capabilities: [] }, options);
    const next = build(true);
    release();
    const out = await next.wait_agent.execute!({ agentId: child.agentId }, options);
    expect(out).toMatchObject(
        reason === 'same' ? { ok: true, result: '原工作区秘密' } : { ok: false, canceled: true, runId: child.runId }
    );
    expect((await goalEvidence(sessionId, new Set(['turn']), 'turn')).unclaimed).toEqual([]);
});
it('装配后模板撤销不占名额、不登记', async () => {
    const startRun = vi.fn(async () => undefined);
    let enabled = false;
    const { tools } = fixture(
        {},
        { agents: [template], readProfile: async () => ({ ...template, enabled }), startRun }
    );
    const args = { templateId: template.id, capabilities: [] };
    expect(await startChild(tools, args, options)).toMatchObject({ ok: false });
    expect(startRun).not.toHaveBeenCalled();
    enabled = true;
    vi.mocked(createModel).mockReturnValue(new MockLanguageModelV4({ doGenerate: async () => textResult('ok') }));
    for (let i = 0; i < 16; i++) expect(await runChild(tools, args, options)).toMatchObject({ ok: true });
});
it('忽略中止的执行不无限阻塞收尾', async () => {
    const { ThreadPool } = await import('@/agent/tools/delegation/threads');
    const pool = new ThreadPool();
    let release!: () => void;
    const gate = new Promise<void>((r) => {
        release = r;
    });
    const model = new MockLanguageModelV4({
        doGenerate: async () => {
            await gate;
            return textResult('late');
        }
    });
    vi.mocked(createModel).mockReturnValue(model);
    const { tools } = fixture({}, { pool });
    const child = await startChild(tools, {}, options);
    await vi.waitFor(() => expect(model.doGenerateCalls).toHaveLength(1));
    const thread = pool.threads.get(child.agentId)!;
    const real = thread.done;
    thread.done = new Promise(() => {});
    try {
        const result = await Promise.race([
            pool.interrupt(10).then(() => true),
            new Promise((r) => setTimeout(() => r(false), 150))
        ]);
        expect(result).toBe(true);
        expect(await pool.wait(child.agentId)).toMatchObject({
            ok: false,
            cancellationPending: true,
            runId: child.runId
        });
    } finally {
        release();
        await real;
    }
});

it('审批期间撤销终态权限只交付失效凭据，不泄露结果或允许验收', async () => {
    const { delegationOptions, goalEvidence, updatePlan } = await import('@/modules/delegation');
    const { getTaskStore } = await import('@/modules/tasks');
    const sessionId = crypto.randomUUID();
    const [task] = await getTaskStore().create(sessionId, [{ subject: '核对' }]);
    const ctx = await delegationOptions(false, sessionId);
    const build = (scope: string) =>
        fixture({}, { ...ctx, sessionId, scope, continuing: scope === 'b', turnId: 'turn' }).tools;
    vi.mocked(createModel).mockReturnValue(
        new MockLanguageModelV4({ doGenerate: async () => textResult('旧项目材料') })
    );
    const child = await startChild(build('a'), { taskId: task.id }, options);
    await ctx.pool.threads.get(child.agentId)!.done;
    const tools = build('b');
    const result = await tools.wait_agent.execute!({ all: true }, options);
    expect(result).toMatchObject({ ok: false, results: [{ runId: child.runId, canceled: true }] });
    expect(JSON.stringify(result)).not.toContain('旧项目材料');
    expect(await tools.resume_agent.execute!({ agentId: child.agentId, message: '继续' }, options)).toMatchObject({
        ok: false
    });
    expect((await goalEvidence(sessionId, new Set(['turn']), 'turn')).unclaimed).toEqual([]);
    expect((await updatePlan(sessionId, [{ taskId: task.id, status: 'completed', acceptance: '通过' }])).ok).toBe(
        false
    );
});
it('真实读取原文并明确通过才可验收复核清单', async () => {
    const { delegationOptions, updatePlan } = await import('@/modules/delegation');
    const { getTaskStore } = await import('@/modules/tasks');
    const sessionId = crypto.randomUUID();
    const [task] = await getTaskStore().create(sessionId, [{ subject: '查原文' }]);
    const ctx = await delegationOptions(false, sessionId);
    const { tools } = fixture(
        { Read: tool({ inputSchema: z.object({ path: z.string() }), execute: async () => ({ content: '原文' }) }) },
        { ...ctx, sessionId, turnId: 'one', cwd: '/project' }
    );
    vi.mocked(createModel).mockReturnValue(
        new MockLanguageModelV4({
            doGenerate: [
                {
                    ...textResult(''),
                    content: [{ type: 'tool-call', toolName: 'Read', toolCallId: 'read', input: '{"path":"doc"}' }],
                    finishReason: { unified: 'tool-calls', raw: undefined }
                },
                submission('submit_review', { verdict: 'pass', summary: '已核对原文' })
            ]
        })
    );
    const input = { mode: 'review', taskId: task.id, capabilities: ['read'] };
    const child = await startChild(tools, input, options);
    const finish = () => updatePlan(sessionId, [{ taskId: task.id, status: 'completed', acceptance: '核对通过' }]);
    await ctx.pool.threads.get(child.agentId)!.done;
    expect((await finish()).ok).toBe(false);
    await tools.wait_agent.execute!({ agentId: child.agentId }, options);
    expect((await finish()).ok).toBe(true);
});

it.each([36000, 72000, 100001])('多页并发取证后预留总结，硬超限仍带回来源 %i', async (tokens) => {
    const url = 'https://example.org/news';
    const WebFetch = tool({
        inputSchema: z.object({ url: z.string() }),
        execute: async () => ({ ok: true, url, title: '新闻', content: '原始事实'.repeat(6000) })
    });
    const { tools } = fixture({}, { extraTools: () => ({ WebFetch }), toolApproval: async () => 'approved' as const });
    const model = new MockLanguageModelV4({
        doGenerate: [
            {
                ...textResult(''),
                content: Array.from({ length: 5 }, (_, i) => ({
                    type: 'tool-call' as const,
                    toolCallId: 'call' + i,
                    toolName: 'WebFetch',
                    input: JSON.stringify({ url })
                })),
                finishReason: { unified: 'tool-calls', raw: undefined },
                usage: { ...usage, inputTokens: { ...usage.inputTokens, total: tokens } }
            },
            textResult('摘要')
        ]
    });
    vi.mocked(createModel).mockReturnValue(model);
    const out = await runChild(tools, { capabilities: ['web'], requiredTools: ['WebFetch'] }, options);
    expect(out).toMatchObject({
        ok: tokens < 50000,
        sources: [{ url, title: '新闻', excerpt: expect.stringContaining('原始事实') }]
    });
    if (tokens < 50000) {
        const last = model.doGenerateCalls[1];
        expect(JSON.stringify(last.prompt).length).toBeLessThan(24000);
        expect(JSON.stringify(last.prompt)).toContain('立即总结');
        expect(last.tools?.map((t) => t.name)).toEqual(['report_blocked']);
        expect(last.maxOutputTokens).toBeLessThanOrEqual(4096);
    } else expect(model.doGenerateCalls).toHaveLength(1);
});

it('小额度先扣指令开销，再限制实际 SDK 请求的输出上限', async () => {
    const model = new MockLanguageModelV4({ doGenerate: async () => textResult('短答') });
    vi.mocked(createModel).mockReturnValue(model);
    const { tools } = fixture({}, { agents: [{ ...template, maxTokens: 1200 }] });
    await runChild(tools, { templateId: template.id, capabilities: [] }, options);
    expect(model.doGenerateCalls[0].maxOutputTokens).toBeGreaterThan(0);
    expect(model.doGenerateCalls[0].maxOutputTokens).toBeLessThan(1200);
});

it('执行助手可单次写入 6000 字符并收尾', async () => {
    const content = '文'.repeat(6000);
    const write = vi.fn(async () => ({ ok: true }));
    const Write = tool({ inputSchema: z.object({ content: z.string() }), execute: write });
    const { tools } = fixture({}, { extraTools: () => ({ Write }), toolApproval: async () => 'approved' as const });
    const model = new MockLanguageModelV4({
        doGenerate: [
            {
                ...textResult(''),
                content: [
                    { type: 'tool-call', toolCallId: 'long', toolName: 'Write', input: JSON.stringify({ content }) }
                ],
                finishReason: { unified: 'tool-calls', raw: undefined }
            },
            textResult('完成')
        ]
    });
    vi.mocked(createModel).mockReturnValue(model);
    expect(await runChild(tools, { capabilities: ['write'], requiredTools: ['Write'] }, options)).toMatchObject({
        ok: true
    });
    expect(model.doGenerateCalls[0].maxOutputTokens).toBeGreaterThan(6000);
    expect(write).toHaveBeenCalledWith({ content }, expect.anything());
});

it.each([
    ['Grep', { matched: false }],
    ['Glob', { files: [] }],
    ['LS', { entries: [] }],
    ['Read', { content: '' }]
] as const)('复核允许 %s 成功返回空结果', async (name, output) => {
    const model = new MockLanguageModelV4({
        doGenerate: [
            {
                ...textResult(''),
                content: [{ type: 'tool-call', toolName: name, toolCallId: 'read', input: '{"path":"doc"}' }],
                finishReason: { unified: 'tool-calls', raw: undefined }
            },
            submission('submit_review', { verdict: 'pass', summary: '已核对' })
        ]
    });
    vi.mocked(createModel).mockReturnValue(model);
    const { tools } = fixture(
        { [name]: tool({ inputSchema: z.object({ path: z.string() }), execute: async () => output }) },
        { agents: [{ ...template, maxSteps: 2, maxTokens: 50000, allowedTools: [name] }] }
    );
    expect(
        await runChild(tools, { mode: 'review', capabilities: ['read'], templateId: 'worker' }, options)
    ).toMatchObject({ ok: true });
    expect(model.doGenerateCalls[1].toolChoice).toMatchObject({ type: 'required' });
});
