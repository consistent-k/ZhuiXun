import { tool } from 'ai';
import type { UIMessage } from 'ai';
import { MockLanguageModelV4 } from 'ai/test';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { z } from 'zod';

import type * as ProviderModule from '@/agent/model/provider';
import { ThreadPool } from '@/agent/tools/delegation/threads';
import {
    addProvider,
    deleteProvider,
    listProviders,
    saveSearchSettings,
    setActiveModel,
    updateAppSettings,
    updateMemorySettings,
    updateWebSettings
} from '@/config/settings-store';
import { setGoalService, type GoalService } from '@/modules/goal';
import { setJobService, type JobService } from '@/modules/jobs';
import { getPermissionStore } from '@/modules/permission';
import type * as FetchModule from '@/platform/web/fetcher';

import {
    approvalOf,
    fakeRegistry,
    runScenarioTurn,
    toolSequence,
    userMessage,
    scriptedModel
} from '../helpers/scenario';
import type { ScriptStep } from '../helpers/scenario';

/**
 * 无人值守执行轮的安全底线（设计 §8 / §11 风险项）：
 * 定时任务的 headless runner 不挂任何危险/交互/递归工具，删掉的是能力而不是靠审批兜底。
 *
 * 替换模型和搜索网络请求，工具装配、审批管线与请求组装均走真实实现。
 */
const searchRequest = vi.hoisted(() => vi.fn());
vi.mock('@/platform/web/fetcher', async (original) => ({
    ...(await original<typeof FetchModule>()),
    requestUrl: searchRequest
}));
const scenario = vi.hoisted(() => ({ model: undefined as unknown }));
vi.mock('@/agent/model/provider', async (original) => ({
    ...(await original<typeof ProviderModule>()),
    createModel: () => scenario.model
}));
vi.mock('@/config/danger-mode', () => ({
    isDangerouslySkipPermissions: () => false,
    getDangerModeStatus: () => ({ enabled: false })
}));

function useScript(steps: ScriptStep[]) {
    const model = scriptedModel(steps);
    scenario.model = model;
    return model;
}

beforeEach(async () => {
    for (const p of listProviders()) deleteProvider(p.name);
    addProvider({
        name: 'scenario',
        kind: 'openai-compatible',
        baseURL: 'https://model.invalid/v1',
        apiKey: 'scenario-test-key',
        models: ['scripted']
    });
    setActiveModel('scenario/scripted');
    updateAppSettings({ maxAgentSteps: 10, repeatErrorLimit: 3, autoCompactEnabled: false });
    updateMemorySettings({ enabled: true });
    updateWebSettings({ enabled: true, fetchEnabled: true });
    await getPermissionStore().setRules({ deny: [], ask: [], allow: [] });
});

afterEach(async () => {
    // 落库/标题生成是 onEnd 里的 best-effort 异步任务：等一拍再让全局 teardown 清理临时目录。
    await new Promise((resolve) => setTimeout(resolve, 100));
});

/** 某次模型调用收到的工具名。 */
function toolNamesOf(call: number): string[] {
    const model = scenario.model as { doGenerateCalls?: Array<{ tools?: Array<{ name: string }> }> };
    return (model.doGenerateCalls?.[call]?.tools ?? []).map((t) => t.name);
}

describe('scenario: unattended automation run', () => {
    it('使用定时任务提示词，挂载受控抓取和记忆读写，同时保留无人值守工具边界', async () => {
        const { createAutomationRunAgent } = await import('@/modules/chat/agents/runner');
        const model = useScript([{ text: '执行完成' }]);
        const run = createAutomationRunAgent(fakeRegistry());
        const result = await run('整理今天的待办', {});

        // generate 走 doGenerate（helper 固定返回「场景测试」），这里只关心能力面与「能跑完」。
        expect(result.text).toBeTruthy();
        const instructions = JSON.stringify(model.doGenerateCalls[0]?.prompt);
        expect(instructions).toContain('定时任务执行约束');
        expect(instructions).not.toContain('渠道模式约束');
        const tools = toolNamesOf(0);
        expect(tools).toEqual(expect.arrayContaining(['WebFetch', 'read_memory', 'write_memory']));
        for (const forbidden of [
            'Bash',
            'Write',
            'Edit',
            'Read',
            'Grep',
            'Glob',
            'LS',
            'delete_memory',
            'askUserQuestion',
            'spawn_agent',
            'CronCreate',
            'CronUpdate',
            'CronDelete',
            'JobStart',
            'GoalArm'
        ]) {
            expect(tools).not.toContain(forbidden);
        }
    });

    it('关闭 Web 和记忆设置后，定时任务不挂载相应工具', async () => {
        const { createAutomationRunAgent } = await import('@/modules/chat/agents/runner');
        updateMemorySettings({ enabled: false });
        updateWebSettings({ fetchEnabled: false });
        useScript([{ text: '执行完成' }]);
        const run = createAutomationRunAgent(fakeRegistry());
        await run('整理今天的待办', {});
        expect(toolNamesOf(0)).toEqual(['load_skill', 'list_skills', 'submit_automation']);
    });

    it('Job 使用后台任务提示词与原有工具集', async () => {
        const { createAutomationRunAgent } = await import('@/modules/chat/agents/runner');
        const model = useScript([{ text: '执行完成' }]);
        const run = createAutomationRunAgent(fakeRegistry(), { kind: 'job' });
        const result = await run('整理今天的待办', {});
        expect(result.usage).toMatchObject({ agents: 0, tools: 0, runIds: [] });
        expect(JSON.stringify(model.doGenerateCalls[0]?.prompt)).toContain('后台任务执行约束');
        expect(toolNamesOf(0)).toEqual(['load_skill', 'list_skills']);
    });
});

describe('scenario: automation create locks the turn', () => {
    it('CronCreate 在用户审批前暂停本轮', async () => {
        const model = useScript([
            {
                toolCalls: [
                    {
                        name: 'CronCreate',
                        input: {
                            title: '每日提醒',
                            prompt: '提醒我整理报告',
                            schedule: { kind: 'after', afterSeconds: 60 }
                        }
                    }
                ]
            },
            { text: '已创建，60 秒后执行。' }
        ]);
        const result = await runScenarioTurn({
            messages: [userMessage('一分钟后提醒我')],
            sessionId: crypto.randomUUID()
        });

        expect(toolSequence(result.chunks)).toEqual(['CronCreate']);
        expect(approvalOf(result, 'CronCreate')).toBe('requested');
        expect((model.doStreamCalls?.[0]?.tools ?? []).length).toBeGreaterThan(0);
        expect(model.doStreamCalls).toHaveLength(1);
    });
});

describe('scenario: job / goal tools are mounted in interactive agents', () => {
    it('JobStart 挂载在交互式 agent 并等待人工确认', async () => {
        setJobService({
            start: async (input: { title?: string; prompt: string; ownerSessionId?: string }) => ({
                id: '1',
                title: input.title ?? 't',
                prompt: input.prompt,
                ownerSessionId: input.ownerSessionId,
                status: 'queued',
                createdAt: Date.now()
            }),
            list: async () => [],
            get: async () => null,
            cancel: async () => null
        } as unknown as JobService);

        useScript([
            { toolCalls: [{ name: 'JobStart', input: { title: '后台整理', prompt: '整理资料' } }] },
            { text: '已放到后台' }
        ]);
        const result = await runScenarioTurn({ messages: [userMessage('后台跑一下')], sessionId: crypto.randomUUID() });

        expect(toolSequence(result.chunks)).toEqual(['JobStart']);
        expect(approvalOf(result, 'JobStart')).toBe('requested');
    });

    it.each(['routed', 'progressive'] as const)('后台自驱不能重新开启目标并重置轮数 %s', async (agentMode) => {
        setGoalService({ arm: vi.fn() } as unknown as GoalService);
        const model = useScript([{ text: '已结束' }]);
        await runScenarioTurn({
            messages: [userMessage('继续')],
            sessionId: crypto.randomUUID(),
            agentMode,
            origin: 'goal',
            manageSession: false
        });
        const tools = model.doStreamCalls?.[0]?.tools?.map((t) => t.name);
        expect(tools).toBeDefined();
        expect(tools).toContain('spawn_agent');
        expect(tools).not.toContain('GoalArm');
    });

    it('GoalArm 挂载在交互式 agent 并写入自驱状态', async () => {
        const arm = vi.fn(() => ({
            sessionId: 's',
            goal: '目标',
            status: 'armed' as const,
            executionId: 'a3a65981-c698-48b4-ae4f-75fe17520c71',
            revision: 1,
            createdAt: 1,
            rounds: [],
            roundsStarted: 0,
            maxRounds: 5
        }));
        setGoalService({
            arm,
            disarm: () => null,
            get: () => null,
            list: () => [],
            start: () => {},
            dispose: () => {}
        } as unknown as GoalService);

        useScript([{ toolCalls: [{ name: 'GoalArm', input: { goal: '把报告写完' } }] }, { text: '已开启自驱' }]);
        const result = await runScenarioTurn({
            messages: [userMessage('你自己做完再告诉我')],
            sessionId: crypto.randomUUID()
        });

        expect(toolSequence(result.chunks)).toEqual(['GoalArm']);
        expect(approvalOf(result, 'GoalArm')).toBe('executed');
        expect(arm).toHaveBeenCalledOnce();
    });
});

describe('scenario: 交互会话委派', () => {
    it.each(['routed', 'progressive'] as const)('%s 派发复核任务并接收结论', async (agentMode) => {
        const model = useScript([
            {
                toolCalls: [
                    {
                        name: 'spawn_agent',
                        input: {
                            agents: [
                                {
                                    name: '证据复核员',
                                    instructions: '检查证据',
                                    task: '独立复核样例',
                                    mode: 'review',
                                    capabilities: ['read', 'skills']
                                }
                            ]
                        }
                    }
                ]
            },
            { toolCalls: [{ name: 'wait_agent', input: {} }] },
            { text: '复核结束' }
        ]);
        const original = model.doGenerate.bind(model);
        vi.spyOn(model, 'doGenerate').mockImplementation(async (opts) => {
            const result = await original(opts);
            if (!opts.tools?.some((t) => t.name === 'submit_review')) return result;
            return {
                ...result,
                content: [
                    {
                        type: 'tool-call',
                        toolCallId: 'review',
                        toolName: 'submit_review',
                        input: JSON.stringify({ verdict: 'revise', summary: '场景测试' })
                    }
                ],
                finishReason: { unified: 'tool-calls', raw: undefined }
            };
        });
        const result = await runScenarioTurn({
            messages: [userMessage('请复核样例')],
            agentMode,
            sessionId: crypto.randomUUID()
        });
        expect(toolSequence(result.chunks)).toEqual(['spawn_agent', 'wait_agent']);
        const events = result.chunks.filter((c) => c.type === 'data-agent-progress');
        expect(events[0]).toMatchObject({ transient: true, data: { name: '证据复核员', state: 'queued', steps: 0 } });
        expect(events).toContainEqual(
            expect.objectContaining({ transient: true, data: expect.objectContaining({ state: 'running' }) })
        );
        expect(events.at(-1)).toMatchObject({
            transient: true,
            data: { state: 'completed', result: '场景测试', steps: 1 }
        });
        expect(JSON.stringify(model.doStreamCalls[2].prompt)).not.toContain('data-agent-progress');
        expect(result.chunks).toContainEqual(
            expect.objectContaining({
                type: 'tool-output-available',
                output: expect.objectContaining({ ok: true, mode: 'review', result: '场景测试' })
            })
        );
        const child = model.doGenerateCalls.find(
            (call) => JSON.stringify(call.prompt).includes('独立复核样例') && call.tools?.length
        );
        expect(child?.tools?.map((t) => t.name)).toContain('list_skills');
        expect(child?.tools?.map((t) => t.name)).not.toContain('spawn_agent');
        expect(JSON.stringify(model.doStreamCalls[2].prompt)).toContain('场景测试');
    });
});

it.each([false, true])('清单依赖与并行调研完成后，复核未实际取证不能验收，申请只读能力=%s', async (read) => {
    const { listRuns } = await import('@/modules/delegation');
    const { getTaskStore } = await import('@/modules/tasks');
    const sessionId = crypto.randomUUID();
    const task = (taskId: string, mode = 'task') => ({
        name: 'spawn_agent',
        input: {
            agents: [
                {
                    taskId,
                    mode,
                    name: '材料核查员',
                    instructions: '注明来源',
                    task: '核对材料 ' + taskId,
                    criteria: '注明来源',
                    capabilities: mode === 'review' && read ? ['read'] : []
                }
            ]
        }
    });
    const finish = (...ids: string[]) => ({
        name: 'TaskUpdate',
        input: { updates: ids.map((taskId) => ({ taskId, status: 'completed', acceptance: '已核对来源' })) }
    });
    useScript([
        {
            toolCalls: [
                {
                    name: 'TaskCreate',
                    input: { tasks: [{ subject: '调研 A' }, { subject: '调研 B' }, { subject: '交叉复核' }] }
                }
            ]
        },
        { toolCalls: [{ name: 'TaskUpdate', input: { updates: [{ taskId: '3', addBlockedBy: ['1', '2'] }] } }] },
        { toolCalls: [task('1'), task('2')] },
        { toolCalls: [{ name: 'wait_agent', input: {} }] },
        { toolCalls: [{ name: 'wait_agent', input: {} }] },
        { toolCalls: [finish('1', '2')] },
        { toolCalls: [task('3', 'review')] },
        { toolCalls: [{ name: 'wait_agent', input: {} }] },
        { toolCalls: [finish('3')] },
        { text: '复核结束' }
    ]);
    const result = await runScenarioTurn({ sessionId, messages: [userMessage('调研并核对资料')] });
    expect(toolSequence(result.chunks)).toEqual([
        'TaskCreate',
        'TaskUpdate',
        'spawn_agent',
        'spawn_agent',
        'wait_agent',
        'wait_agent',
        'TaskUpdate',
        'spawn_agent',
        'wait_agent',
        'TaskUpdate'
    ]);
    expect((await getTaskStore().list(sessionId)).map((t) => t.status)).toEqual(['completed', 'completed', 'pending']);
    const records = (await listRuns()).filter((r) => r.sessionId === sessionId);
    expect(records).toHaveLength(read ? 3 : 2);
    expect(records.filter((r) => r.acceptance === '已核对来源')).toHaveLength(2);
});
it('仅在显式启用后向定时任务提供委派入口，Job 不继承', async () => {
    const { changeProfile } = await import('@/modules/delegation');
    const { createAutomationRunAgent } = await import('@/modules/chat/agents/runner');
    const [agent] = await changeProfile(undefined, {
        name: '日报',
        access: 'text',
        instructions: '生成日报',
        enabled: true,
        automation: true,
        maxSteps: 4,
        maxTokens: 4000
    });
    try {
        useScript([{ text: '完成' }]);
        await createAutomationRunAgent(fakeRegistry())('生成日报', {});
        expect(toolNamesOf(0)).toContain('spawn_agent');
        await createAutomationRunAgent(fakeRegistry(), { kind: 'job' })('后台操作', {});
        expect(toolNamesOf(1)).not.toContain('spawn_agent');
    } finally {
        await changeProfile(agent.id);
    }
});

// 模拟执行边界不响应取消，真实收尾流程必须能保存审批并返回已知用量。
function stuckChild() {
    const interrupt = ThreadPool.prototype.interrupt;
    return vi.spyOn(ThreadPool.prototype, 'interrupt').mockImplementation(async function (this: ThreadPool) {
        const child = this.pending()[0];
        if (child) {
            child.terminal = false;
            child.done = new Promise(() => {});
        }
        return interrupt.call(this, 10);
    });
}
it('子任务收尾卡住时仍结束流并保存审批暂停', async () => {
    const { getConversationStore } = await import('@/modules/conversations');
    const sessionId = crypto.randomUUID();
    const mock = stuckChild();
    try {
        useScript([
            {
                toolCalls: [
                    {
                        name: 'spawn_agent',
                        input: { agents: [{ name: '校对', instructions: '核实', task: '检查文字', capabilities: [] }] }
                    },
                    {
                        name: 'CronCreate',
                        input: { title: '提醒', prompt: '提醒整理', schedule: { kind: 'after', afterSeconds: 60 } }
                    }
                ]
            }
        ]);
        const result = await runScenarioTurn({ sessionId, messages: [userMessage('检查并提醒我')] });
        expect(approvalOf(result, 'CronCreate')).toBe('requested');
        expect(mock).toHaveBeenCalled();
        await vi.waitFor(async () =>
            expect(JSON.stringify((await getConversationStore().get(sessionId))?.messages)).toContain(
                'approval-requested'
            )
        );
    } finally {
        mock.mockRestore();
    }
});
it.each([false, true])('无人值守未领取仍结算主子用量，收尾阻塞=%s', async (stuck) => {
    const { createAutomationRunAgent } = await import('@/modules/chat/agents/runner');
    const { changeProfile, listRuns } = await import('@/modules/delegation');
    const profile = (
        await changeProfile(undefined, {
            enabled: true,
            automation: true,
            name: '文本助手',
            instructions: '仅分析材料',
            access: 'text',
            maxSteps: 4,
            maxTokens: 5000
        })
    ).at(-1)!;
    try {
        const base = scriptedModel([]);
        let spawned = false;
        scenario.model = new MockLanguageModelV4({
            doGenerate: async (opts) => {
                const result = await base.doGenerate(opts);
                if (!opts.tools?.some((t) => t.name === 'spawn_agent')) return result;
                if (spawned) {
                    await vi.waitFor(async () =>
                        expect(
                            (await listRuns()).some((r) => r.templateId === profile.id && r.state === 'completed')
                        ).toBe(true)
                    );
                    return result;
                }
                spawned = true;
                return {
                    ...result,
                    finishReason: { unified: 'tool-calls', raw: undefined },
                    content: [
                        {
                            type: 'tool-call',
                            toolCallId: 'spawn',
                            toolName: 'spawn_agent',
                            input: JSON.stringify({
                                agents: [
                                    {
                                        name: '文本助手',
                                        task: '分析材料',
                                        instructions: '仅分析材料',
                                        templateId: profile.id,
                                        capabilities: []
                                    }
                                ]
                            })
                        }
                    ]
                };
            }
        });
        const mock = stuck ? stuckChild() : undefined;
        const result = await createAutomationRunAgent(fakeRegistry())('检查材料', {}).finally(() =>
            mock?.mockRestore()
        );
        expect(result).toMatchObject({
            stopReason: 'uncollected_agents',
            text: expect.any(String),
            usage: { tokens: 45, agents: 1 }
        });
        expect((await listRuns()).find((r) => r.templateId === profile.id)?.state).toBe('completed');
    } finally {
        await changeProfile(profile.id);
    }
});

it.each(['routed', 'progressive'] as const)('目标只接收本轮单独执行的提交 %s', async (agentMode) => {
    const { runChatTurn } = await import('@/modules/chat');
    const submit = { name: 'submit_goal', input: { status: 'done', summary: '核对完成' } };
    for (const status of ['done', 'wait', 'parallel', 'text']) {
        const model = useScript(
            status === 'text'
                ? [{ text: '核对完成\n<goal_done>' }]
                : status === 'parallel'
                  ? [{ toolCalls: [submit, { name: 'list_skills', input: {} }] }, { text: '尚未交付' }]
                  : [{ toolCalls: [{ ...submit, input: { ...submit.input, status } }] }, { text: '不应重试' }]
        );
        const handle = await runChatTurn(
            {
                origin: 'goal',
                goalExecutionId: crypto.randomUUID(),
                sessionId: crypto.randomUUID(),
                messages: [userMessage('核实交付')],
                agentMode
            },
            fakeRegistry()
        );
        for await (const chunk of handle.stream) {
            expect(chunk.type).not.toBe('error');
        }
        expect(handle.result).toEqual({ outcome: 'completed', goalDone: status === 'done' });
        if (status === 'done' || status === 'wait') {
            expect(model.doStreamCalls.length).toBe(1);
            expect(handle.goalOutput?.message.metadata).toMatchObject({ goalStatus: status });
            expect(handle.goalOutput?.message.parts.at(-1)).toMatchObject({ type: 'text', text: '核对完成' });
        }
    }
});
it.each(['completed', 'failed', 'missing'] as const)('自动化通过提交工具报告执行状态 %s', async (status) => {
    const { createAutomationRunAgent } = await import('@/modules/chat/agents/runner');
    await getPermissionStore().setRules({ deny: ['submit_automation'], ask: [], allow: [] });
    const model = useScript([{ text: '测试' }]);
    const generate = model.doGenerate.bind(model);
    vi.spyOn(model, 'doGenerate').mockImplementation(async (opts) => {
        const r = await generate(opts);
        if (status === 'missing') return r;
        return {
            ...r,
            content: [
                {
                    type: 'tool-call',
                    toolCallId: 'submit',
                    toolName: 'submit_automation',
                    input: JSON.stringify({ status, summary: '执行摘要' })
                }
            ],
            finishReason: { unified: 'tool-calls', raw: undefined }
        };
    });
    const result = await createAutomationRunAgent(fakeRegistry())('检查', {});
    expect(result.stopReason).toBe(
        status === 'completed' ? 'stop' : status === 'failed' ? 'automation_failed' : 'missing_submission'
    );
    expect(model.doGenerateCalls).toHaveLength(1);
    if (status !== 'missing') expect(result.text).toBe('执行摘要');
});
it.each([
    [false, false],
    [true, false],
    [false, true],
    [true, true]
])('同一步创建与派发，派发在前=%s，显式独立=%s', async (spawnFirst, independent) => {
    const { listRuns } = await import('@/modules/delegation');
    const { getTaskStore } = await import('@/modules/tasks');
    const sessionId = crypto.randomUUID();
    const create = { name: 'TaskCreate', input: { tasks: [{ subject: '原任务' }] } };
    const spawn = {
        name: 'spawn_agent',
        input: { agents: [{ name: '助手', instructions: '核对材料', task: '读取摘要', capabilities: [], independent }] }
    };
    useScript([
        { toolCalls: spawnFirst ? [spawn, create] : [create, spawn] },
        { toolCalls: [{ name: 'wait_agent', input: { all: true } }] },
        { text: '完成' }
    ]);
    const result = await runScenarioTurn({ sessionId, messages: [userMessage('test')] });
    expect(toolSequence(result.chunks)).toContain('TaskCreate');
    const tasks = await getTaskStore().list(sessionId);
    const runs = (await listRuns()).filter((r) => r.sessionId === sessionId);
    expect(tasks.length + runs.length).toBe(independent ? 2 : 1);
    if (tasks.length) expect(tasks[0].status).toBe('pending');
});

it.each([false, true])('审批续跑恢复同一步清单互斥状态 independent=%s', async (independent) => {
    const { getConversationStore } = await import('@/modules/conversations');
    const { getTaskStore } = await import('@/modules/tasks');
    const { listRuns } = await import('@/modules/delegation');
    const sessionId = crypto.randomUUID();
    await getPermissionStore().setRules({ deny: [], ask: ['TaskCreate'], allow: [] });
    try {
        const create = { name: 'TaskCreate', input: { tasks: [{ subject: 'test' }] } };
        const spawn = {
            name: 'spawn_agent',
            input: {
                agents: [{ name: '助手', instructions: '核对材料', task: '读取摘要', capabilities: [], independent }]
            }
        };
        useScript([
            { toolCalls: [spawn, create] },
            { toolCalls: [{ name: 'wait_agent', input: { all: true } }] },
            { text: '完成' }
        ]);
        const first = await runScenarioTurn({ sessionId, messages: [userMessage('test')] });
        expect(approvalOf(first, 'TaskCreate')).toBe('requested');
        await vi.waitFor(async () =>
            expect((await getConversationStore().get(sessionId))?.approvalTurn?.pending).toBeTruthy()
        );
        const saved = (await getConversationStore().get(sessionId))!;
        const messages = structuredClone(saved.messages) as UIMessage[];
        const last = messages.at(-1)!;
        last.parts = last.parts.map(
            (p) =>
                ('state' in p && p.state === 'approval-requested'
                    ? { ...p, state: 'approval-responded', approval: { id: p.approval.id, approved: true } }
                    : p) as typeof p
        );
        await runScenarioTurn({ messages, sessionId });
        expect((await listRuns()).filter((r) => r.sessionId === sessionId)).toHaveLength(1);
        expect(await getTaskStore().list(sessionId)).toHaveLength(independent ? 1 : 0);
    } finally {
        await getPermissionStore().setRules({ deny: [], ask: [], allow: [] });
    }
});

it.each([19, 1, 18])('业务调用 %i 步后提交，按结果和最后一步结算', async (count) => {
    const { changeProfile } = await import('@/modules/delegation');
    const profile =
        count === 18
            ? (
                  await changeProfile(undefined, {
                      enabled: true,
                      automation: true,
                      name: '文本助手',
                      instructions: '整理',
                      access: 'text',
                      maxSteps: 4,
                      maxTokens: 5000
                  })
              ).at(-1)
            : undefined;
    try {
        const { createAutomationRunAgent } = await import('@/modules/chat/agents/runner');
        const registry = fakeRegistry();
        registry.getMCPAdapter().getAllTools = async () => ({
            lookup: tool({
                inputSchema: z.object({ i: z.number() }),
                execute: async () => {
                    if (count === 1) throw Error('failed');
                    return { ok: true };
                }
            })
        });
        const model = useScript([{ text: 'test' }]);
        const generate = model.doGenerate.bind(model);
        let i = 0;
        vi.spyOn(model, 'doGenerate').mockImplementation(async (opts) => {
            const r = await generate(opts);
            if (!opts.tools?.some((t) => ['lookup', 'wait_agent', 'submit_automation'].includes(t.name))) return r;
            const [toolName, input] =
                i === 17 && profile
                    ? [
                          'spawn_agent',
                          {
                              agents: [
                                  {
                                      name: '文本助手',
                                      instructions: '整理',
                                      task: '整理材料',
                                      templateId: profile.id,
                                      capabilities: []
                                  }
                              ]
                          }
                      ]
                    : i === 18 && profile
                      ? ['wait_agent', { all: true }]
                      : i === 19 || i === count
                        ? ['submit_automation', { status: 'completed', summary: '完成' }]
                        : ['lookup', { i }];
            return {
                ...r,
                content: [
                    {
                        type: 'tool-call',
                        toolName: String(toolName),
                        toolCallId: String(++i),
                        input: JSON.stringify(input)
                    }
                ],
                finishReason: { unified: 'tool-calls', raw: undefined }
            };
        });
        const result = await createAutomationRunAgent(registry)('test', {});
        expect(result).toMatchObject({
            steps: count === 1 ? 2 : 20,
            stopReason: count === 1 ? 'automation_failed' : 'stop'
        });
        if (count !== 1) {
            const main = model.doGenerateCalls.filter((c) =>
                c.tools?.some((t) => ['lookup', 'wait_agent', 'submit_automation'].includes(t.name))
            );
            if (profile) expect(main[18].tools?.map((t) => t.name)).toEqual(['wait_agent']);
            expect(main[19].tools?.map((t) => t.name)).toEqual(['submit_automation']);
            expect(main[19].toolChoice).toMatchObject({ type: 'required' });
        }
    } finally {
        if (profile) await changeProfile(profile.id);
    }
});

it.each(['只读成功', '只读失败', '发送失败', '发送成功'])('调研证据和外部操作分开结算 %s', async (mode) => {
    const { createAutomationRunAgent } = await import('@/modules/chat/agents/runner');
    const settings = {
        enabled: true,
        defaultId: 's',
        strategy: 'single',
        limit: 5,
        providers: [
            { id: 's', enabled: true, name: 'test', kind: 'searxng', endpoint: 'https://search.invalid/search' }
        ]
    };
    saveSearchSettings(settings);
    try {
        searchRequest.mockReset();
        if (mode === '只读失败') searchRequest.mockRejectedValue(new Error('search failed'));
        else
            searchRequest.mockResolvedValue({
                status: 200,
                body: Buffer.from(
                    JSON.stringify({
                        results: [{ url: 'https://search.invalid/item', title: '示例标题', content: 'snippet' }]
                    })
                )
            });
        const registry = fakeRegistry();
        const send = vi.fn(async () => ({ isError: mode === '发送失败' }));
        registry.getMCPAdapter().getAllTools = async () => ({
            send: tool({ inputSchema: z.object({}), execute: send })
        });
        const sending = mode === '发送成功' || mode === '发送失败';
        const calls = [
            { toolName: 'WebSearch', input: { query: 'synthetic' } },
            ...(sending ? [{ toolName: 'send', input: {} }] : []),
            { toolName: 'submit_automation', input: { status: 'completed', summary: '完成' } }
        ];
        const model = useScript([]);
        const generate = model.doGenerate.bind(model);
        let index = 0;
        vi.spyOn(model, 'doGenerate').mockImplementation(async (opts) => {
            const { toolName, input } = calls[index++];
            return {
                ...(await generate(opts)),
                content: [{ type: 'tool-call', toolCallId: String(index), toolName, input: JSON.stringify(input) }],
                finishReason: { unified: 'tool-calls', raw: undefined }
            };
        });
        const result = await createAutomationRunAgent(registry)('调研', { sessionId: crypto.randomUUID() });
        expect(searchRequest).toHaveBeenCalledOnce();
        if (mode !== '只读失败') expect(JSON.stringify(model.doGenerateCalls[1].prompt)).toContain('示例标题');
        expect(send).toHaveBeenCalledTimes(sending ? 1 : 0);
        expect(result.stopReason).toBe(mode === '只读失败' || mode === '发送失败' ? 'automation_failed' : 'stop');
    } finally {
        saveSearchSettings({ ...settings, enabled: false, providers: [], defaultId: '' });
    }
});
it.each([false, true])('领取纯文本结果不可替代实际操作成功，发送失败=%s', async (failed) => {
    const { changeProfile } = await import('@/modules/delegation');
    const profile = (
        await changeProfile(undefined, {
            enabled: true,
            automation: true,
            name: '文本助手',
            instructions: '整理',
            access: 'text',
            maxSteps: 4,
            maxTokens: 5000
        })
    ).at(-1);
    try {
        const { createAutomationRunAgent } = await import('@/modules/chat/agents/runner');
        const registry = fakeRegistry();
        const send = vi.fn(async () => ({ isError: true }));
        registry.getMCPAdapter().getAllTools = async () => ({
            send: tool({
                inputSchema: z.object({ i: z.number() }),
                execute: send
            })
        });
        const model = useScript([{ text: 'test' }]);
        const generate = model.doGenerate.bind(model);
        let i = 0;
        vi.spyOn(model, 'doGenerate').mockImplementation(async (opts) => {
            const r = await generate(opts);
            if (!opts.tools?.some((t) => ['send', 'wait_agent', 'submit_automation'].includes(t.name))) return r;
            const [toolName, input] =
                i === 0 && profile
                    ? [
                          'spawn_agent',
                          {
                              agents: [
                                  {
                                      name: '文本助手',
                                      instructions: '整理',
                                      task: '整理材料',
                                      templateId: profile.id,
                                      capabilities: []
                                  }
                              ]
                          }
                      ]
                    : i === 1 && profile
                      ? ['wait_agent', { all: true }]
                      : i === 3 || !failed
                        ? ['submit_automation', { status: 'completed', summary: '完成' }]
                        : ['send', { i }];
            return {
                ...r,
                content: [
                    {
                        type: 'tool-call',
                        toolName: String(toolName),
                        toolCallId: String(++i),
                        input: JSON.stringify(input)
                    }
                ],
                finishReason: { unified: 'tool-calls', raw: undefined }
            };
        });
        const result = await createAutomationRunAgent(registry)('test', {});
        expect(send).toHaveBeenCalledTimes(failed ? 1 : 0);
        expect(result.stopReason).toBe(failed ? 'automation_failed' : 'stop');
    } finally {
        if (profile) await changeProfile(profile.id);
    }
});
