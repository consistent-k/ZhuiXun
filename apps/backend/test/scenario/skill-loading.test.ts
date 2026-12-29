import { randomUUID } from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';

import { tool, type UIMessage } from 'ai';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { z } from 'zod';

import type * as ProviderModule from '@/agent/model/provider';
import {
    addProvider,
    deleteProvider,
    listProviders,
    saveSearchSettings,
    setActiveModel,
    updateAppSettings,
    updateWebSettings
} from '@/config/settings-store';
import { WORKSPACE_DIR } from '@/config/shell';
import { desktopApprovalGrants } from '@/modules/chat/approval-grants';
import { getConversationStore } from '@/modules/conversations';
import { getPermissionStore } from '@/modules/permission';
import type { LoadedSkill, SkillMetadata } from '@/modules/skills';
import { WebAccessError } from '@/platform/web';
import type * as WebModule from '@/platform/web';
import type * as FetchModule from '@/platform/web/fetcher';

import {
    approvalOf,
    expectStopReason,
    expectToolSequence,
    fakeRegistry,
    runScenarioTurn,
    scriptedModel,
    userMessage
} from '../helpers/scenario';

const state = vi.hoisted(() => ({ model: undefined as unknown, fetch: vi.fn(), search: vi.fn() }));
vi.mock('@/agent/model/provider', async (original) => ({
    ...(await original<typeof ProviderModule>()),
    createModel: () => state.model
}));
// 只替换网页抓取边界；WebFetch schema、执行映射、SDK 循环和审批均走生产实现。
vi.mock('@/platform/web/fetcher', async (original) => ({
    ...(await original<typeof FetchModule>()),
    requestUrl: state.search
}));
vi.mock('@/platform/web', async (original) => ({
    ...(await original<typeof WebModule>()),
    fetchReadablePage: state.fetch
}));

const meta: SkillMetadata = {
    id: 'multi-search-engine',
    name: 'Search workflow',
    description: 'Synthetic search workflow',
    dirPath: '/synthetic/shared-skills/multi-search-engine',
    loaded: false,
    source: 'builtin',
    editable: false,
    disabled: false
};
const skill: LoadedSkill = {
    id: meta.id,
    name: meta.name,
    description: meta.description,
    systemPrompt: '使用 web_fetch 读取 https://search.invalid/?q=synthetic，并按来源回答。',
    tools: {},
    toolInfo: []
};

function registryFixture() {
    const registry = fakeRegistry();
    registry.getCatalog = () => `## 可用技能\n- ${meta.id}: ${meta.description}`;
    registry.getMetadataById = (id) => (id === meta.id ? meta : undefined);
    registry.listMetadata = () => [meta];
    registry.get = vi.fn(async () => skill);
    registry.loadEnabled = async () => [skill];
    registry.listResourceFiles = async () => ['references/advanced-search.md'];
    return registry;
}

beforeEach(async () => {
    for (const provider of listProviders()) deleteProvider(provider.name);
    addProvider({
        name: 'scenario',
        kind: 'openai-compatible',
        baseURL: 'https://model.invalid/v1',
        apiKey: 'synthetic',
        models: ['scripted']
    });
    setActiveModel('scenario/scripted');
    updateAppSettings({ maxAgentSteps: 10, repeatErrorLimit: 3, autoCompactEnabled: false });
    updateWebSettings({
        enabled: true,
        fetchEnabled: true,
        allowedHosts: ['search.invalid'],
        requireApproval: 'never'
    });
    await getPermissionStore().setRules({ deny: [], ask: [], allow: [] });
    state.fetch.mockReset().mockResolvedValue({
        url: 'https://search.invalid/?q=synthetic',
        content: 'Synthetic search evidence',
        truncated: false
    });
});

describe('scenario: skill loading and SDK call repair', () => {
    it.each(['routed', 'progressive'] as const)(
        '%s repairs a skill id call, uses existing WebFetch and persists a successful turn',
        async (agentMode) => {
            const model = scriptedModel([
                { toolCalls: [{ name: meta.id, input: { query: 'synthetic' }, id: 'misnamed-call' }] },
                { toolCalls: [{ name: 'WebFetch', input: { url: 'https://search.invalid/?q=synthetic' } }] },
                { text: '根据检索来源，已找到信息。' }
            ]);
            state.model = model;
            const sessionId = randomUUID();
            const result = await runScenarioTurn(
                { messages: [userMessage('用共享搜索技能查资料')], sessionId, agentMode },
                registryFixture()
            );
            expectToolSequence(result, ['load_skill', 'WebFetch']);
            expect(approvalOf(result, 'load_skill')).toBe('executed');
            expect(approvalOf(result, 'WebFetch')).toBe('executed');
            expectStopReason(result, undefined);
            expect(result.chunks.some((chunk) => chunk.type === 'error' || chunk.type === 'tool-output-error')).toBe(
                false
            );
            const nextPrompt = JSON.stringify(model.doStreamCalls[1].prompt);
            expect(nextPrompt).toContain('instructions');
            expect(nextPrompt).toContain('web_fetch 应按 WebFetch');
            expect(nextPrompt).not.toContain('references/advanced-search.md');
            expect(nextPrompt).toContain('当前沙盒仅提供技能说明');
            expect(nextPrompt).toContain('skillTools');
            expect(nextPrompt).toContain('runtimeTools');
            expect(state.fetch).toHaveBeenCalledOnce();
            expect(JSON.stringify(model.doStreamCalls[2].prompt)).toContain('Synthetic search evidence');
            await vi.waitFor(async () => {
                const saved = await getConversationStore().get(sessionId);
                const reply = saved?.messages.at(-1);
                expect(reply?.role).toBe('assistant');
                expect((reply?.metadata as Record<string, unknown> | undefined)?.stopReason).toBeUndefined();
                expect(reply?.parts).toContainEqual(
                    expect.objectContaining({
                        type: 'tool-load_skill',
                        toolCallId: 'misnamed-call',
                        input: { skillId: meta.id },
                        state: 'output-available'
                    })
                );
            });
        }
    );

    describe.each(['routed', 'progressive'] as const)('%s web evidence flow', (agentMode) => {
        it('loads the workflow before fetching and passes the result to the next model step', async () => {
            const model = scriptedModel([
                { toolCalls: [{ name: 'load_skill', input: { skillId: meta.id }, id: 'workflow' }] },
                {
                    toolCalls: [
                        { name: 'WebFetch', input: { url: 'https://search.invalid/?q=synthetic' }, id: 'fetch' }
                    ]
                },
                { text: '场景完成。' }
            ]);
            state.model = model;
            const sessionId = randomUUID();
            const result = await runScenarioTurn(
                { messages: [userMessage('使用搜索技能查资料')], sessionId, agentMode },
                registryFixture()
            );
            expectToolSequence(result, ['load_skill', 'WebFetch']);
            expect(approvalOf(result, 'WebFetch')).toBe('executed');
            expectStopReason(result, undefined);
            expect(JSON.stringify(model.doStreamCalls[1].prompt)).toContain(skill.systemPrompt);
            expect(JSON.stringify(model.doStreamCalls[2].prompt)).toContain('Synthetic search evidence');
            await vi.waitFor(async () => {
                const reply = (await getConversationStore().get(sessionId))?.messages.at(-1);
                expect(reply?.parts).toContainEqual(
                    expect.objectContaining({
                        type: 'tool-WebFetch',
                        toolCallId: 'fetch',
                        state: 'output-available',
                        output: expect.objectContaining({ ok: true, content: 'Synthetic search evidence' })
                    })
                );
            });
        });

        it.each([
            new WebAccessError('EMPTY_CONTENT', '未抽取到可读正文'),
            new WebAccessError('TOO_LARGE', '响应超过上限'),
            new WebAccessError('HTTP_ERROR', 'HTTP 429', 429)
        ])('passes %s to model context and persistence without disguising it as success', async (error) => {
            state.fetch.mockRejectedValueOnce(error);
            const model = scriptedModel([
                { toolCalls: [{ name: 'load_skill', input: { skillId: meta.id } }] },
                { toolCalls: [{ name: 'WebFetch', input: { url: 'https://search.invalid/' }, id: 'failed-fetch' }] },
                { text: '场景结束。' }
            ]);
            state.model = model;
            const sessionId = randomUUID();
            const result = await runScenarioTurn(
                { messages: [userMessage('使用技能查询近期公开信息')], sessionId, agentMode },
                registryFixture()
            );
            expectToolSequence(result, ['load_skill', 'WebFetch']);
            // 工具正常产出业务失败不等于审批拒绝；这里只验证编排和证据传递，不用脚本文本证明模型事实性。
            expect(approvalOf(result, 'WebFetch')).toBe('executed');
            expectStopReason(result, undefined);
            const output = result.chunks.find(
                (chunk) => chunk.type === 'tool-output-available' && chunk.toolCallId === 'failed-fetch'
            );
            expect(output).toMatchObject({ output: { ok: false, code: error.code, status: error.status } });
            const nextPrompt = JSON.stringify(model.doStreamCalls[2].prompt);
            expect(nextPrompt).toContain(error.code);
            expect(nextPrompt).toContain(error.message);
            expect(nextPrompt).not.toContain('Synthetic search evidence');
            expect(state.fetch).toHaveBeenCalledOnce();
            await vi.waitFor(async () => {
                const reply = (await getConversationStore().get(sessionId))?.messages.at(-1);
                expect(reply?.parts).toContainEqual(
                    expect.objectContaining({
                        type: 'tool-WebFetch',
                        toolCallId: 'failed-fetch',
                        state: 'output-available',
                        output: expect.objectContaining({ ok: false, code: error.code })
                    })
                );
            });
        });

        it('stops consecutive structured WebFetch failures even when request URLs differ', async () => {
            state.fetch.mockRejectedValue(new WebAccessError('EMPTY_CONTENT', '未抽取到可读正文'));
            const model = scriptedModel([
                { toolCalls: [{ name: 'load_skill', input: { skillId: meta.id } }] },
                ...['one', 'two', 'three'].map((path) => ({
                    toolCalls: [{ name: 'WebFetch', input: { url: `https://search.invalid/${path}` } }]
                }))
            ]);
            state.model = model;
            const sessionId = randomUUID();
            const result = await runScenarioTurn(
                { messages: [userMessage('查询来源')], sessionId, agentMode },
                registryFixture()
            );
            expectToolSequence(result, ['load_skill', 'WebFetch', 'WebFetch', 'WebFetch']);
            expectStopReason(result, 'repeated-error');
            expect(result.metadata?.steps).toBe(4);
            expect(state.fetch).toHaveBeenCalledTimes(3);
            expect(model.doStreamCalls).toHaveLength(4);
            expect(JSON.stringify(model.doStreamCalls[3].prompt)).toContain('连续失败 2 次');
            await vi.waitFor(async () => {
                const reply = (await getConversationStore().get(sessionId))?.messages.at(-1);
                expect(reply?.metadata).toMatchObject({ stopReason: 'repeated-error', steps: 4 });
            });
        });
    });

    it.each(['deny', 'ask'] as const)('Progressive loads Edit without bypassing %s', async (decision) => {
        await getPermissionStore().setRules({ deny: [], ask: [], allow: [], [decision]: ['Edit'] });
        const registry = registryFixture();
        registry.get = vi.fn(async () => ({ ...skill, allowedTools: ['Edit'] }));
        const model = scriptedModel([
            { toolCalls: [{ name: 'load_skill', input: { skillId: meta.id } }] },
            { toolCalls: [{ name: 'Edit', input: { file_path: 'sample.txt', old_string: 'old', new_string: 'new' } }] },
            { text: '未进行修改。' }
        ]);
        state.model = model;
        const sessionId = randomUUID();
        const result = await runScenarioTurn(
            { messages: [userMessage('按技能编辑示例')], sessionId, agentMode: 'progressive' },
            registry
        );
        expectToolSequence(result, ['load_skill', 'Edit']);
        expect(model.doStreamCalls[0].tools?.some((t) => t.name === 'Edit')).toBe(false);
        expect(model.doStreamCalls[1].tools?.some((t) => t.name === 'Edit')).toBe(true);
        expect(approvalOf(result, 'Edit')).toBe(decision === 'deny' ? 'denied' : 'requested');
        await vi.waitFor(async () => {
            expect((await getConversationStore().get(sessionId))?.messages.at(-1)?.role).toBe('assistant');
        });
    });

    it.each(['deny', 'ask'] as const)('preserves %s policy for the repaired load_skill call', async (decision) => {
        await getPermissionStore().setRules({ deny: [], ask: [], allow: [], [decision]: ['load_skill'] });
        state.model = scriptedModel([{ toolCalls: [{ name: meta.id, input: {} }] }, { text: '技能尚未加载。' }]);
        const registry = registryFixture();
        const sessionId = randomUUID();
        const result = await runScenarioTurn({ messages: [userMessage('加载搜索技能')], sessionId }, registry);
        expectToolSequence(result, ['load_skill']);
        expect(approvalOf(result, 'load_skill')).toBe(decision === 'deny' ? 'denied' : 'requested');
        expect(registry.get).not.toHaveBeenCalled();
        expect(state.fetch).not.toHaveBeenCalled();
        // onEnd 落库异步于流结束；等到当前轮持久化完成，避免临时 HOME 清理与写盘竞争。
        await vi.waitFor(async () => {
            expect((await getConversationStore().get(sessionId))?.messages.at(-1)?.role).toBe('assistant');
        });
    });
});

describe('scenario: user skill resources in the default workspace', () => {
    const userMeta: SkillMetadata = {
        ...meta,
        id: 'script-search',
        dirPath: path.join(process.env.SKILLS_USER_DIR!, 'script-search'),
        source: 'user',
        editable: true
    };
    const userSkill: LoadedSkill = {
        ...skill,
        id: userMeta.id,
        systemPrompt: '运行 python scripts/search.py "<query>"'
    };

    function userRegistry() {
        const registry = fakeRegistry();
        registry.getCatalog = () => `## 可用技能\n- ${userMeta.id}: ${userMeta.description}`;
        registry.getMetadataById = (id) => (id === userMeta.id ? userMeta : undefined);
        registry.listMetadata = () => [userMeta];
        registry.get = vi.fn(async () => userSkill);
        registry.loadEnabled = async () => [userSkill];
        registry.getSkillsDir = () => process.env.SKILLS_USER_DIR!;
        registry.getUserSkillDirNames = () => ({ enabled: ['script-search'], disabled: [] });
        registry.listResourceFiles = async () => ['references/engines.md', 'scripts/search.py', 'tools/index.js'];
        return registry;
    }

    beforeEach(async () => {
        await fs.rm(path.join(WORKSPACE_DIR, 'script-search'), { recursive: true, force: true });
        for (const [file, content] of Object.entries({
            'SKILL.md': '# script search',
            'references/engines.md': 'engines',
            'scripts/search.py': 'print("synthetic search")',
            'tools/index.js': 'export default {}'
        })) {
            await fs.mkdir(path.dirname(path.join(userMeta.dirPath, file)), { recursive: true });
            await fs.writeFile(path.join(userMeta.dirPath, file), content);
        }
    });

    it.each(['routed', 'progressive'] as const)(
        '%s reports the actual command capability for a workflow without tool declarations',
        async (agentMode) => {
            const model = scriptedModel([
                { toolCalls: [{ name: 'load_skill', input: { skillId: userMeta.id }, id: 'workflow' }] },
                { text: '已读取流程。' }
            ]);
            state.model = model;
            const sessionId = randomUUID();
            const approvalGrant = desktopApprovalGrants.grant(sessionId);
            const result = await runScenarioTurn(
                {
                    messages: [userMessage('读取脚本技能说明')],
                    sessionId,
                    agentMode,
                    approvalMode: 'full-access',
                    approvalGrant
                },
                userRegistry()
            ).finally(() => desktopApprovalGrants.revoke(sessionId));
            expectToolSequence(result, ['load_skill']);
            const hasShell = agentMode === 'routed';
            const next = model.doStreamCalls[1];
            expect(next.tools?.some((tool) => tool.name === 'Bash')).toBe(hasShell);
            const message = next.prompt.find((entry) => entry.role === 'tool');
            expect(message).toMatchObject({
                content: [
                    {
                        toolName: 'load_skill',
                        output: {
                            type: 'json',
                            value: {
                                skillTools: [],
                                runtimeTools: hasShell
                                    ? expect.arrayContaining(['Bash', 'Read'])
                                    : expect.not.arrayContaining(['Bash']),
                                guidance: expect.stringContaining(hasShell ? '通过 Bash 执行' : '当前未挂载 Bash')
                            }
                        }
                    }
                ]
            });
            await vi.waitFor(async () => {
                expect((await getConversationStore().get(sessionId))?.messages.at(-1)?.role).toBe('assistant');
            });
        }
    );

    // 回归会话 0cef64d1：工作区只有同名 .md 副本时，模型在 cwd 下找不到 scripts/*.py。
    it('returns the complete workspace copy so the model can reach bundled scripts by relative path', async () => {
        const model = scriptedModel([
            { toolCalls: [{ name: 'load_skill', input: { skillId: userMeta.id }, id: 'load' }] },
            { toolCalls: [{ name: 'Read', input: { path: 'script-search/scripts/search.py' }, id: 'read' }] },
            { text: '脚本可用。' }
        ]);
        state.model = model;
        const sessionId = randomUUID();
        // 只有经宿主确认的本机模式才提供完整技能脚本副本。
        const approvalGrant = desktopApprovalGrants.grant(sessionId);
        const result = await runScenarioTurn(
            {
                messages: [userMessage('用脚本搜索')],
                sessionId,
                agentMode: 'routed',
                approvalMode: 'full-access',
                approvalGrant
            },
            userRegistry()
        ).finally(() => desktopApprovalGrants.revoke(sessionId));
        expectToolSequence(result, ['load_skill', 'Read']);
        expect(approvalOf(result, 'Read')).toBe('executed');
        const loaded = result.chunks.find(
            (chunk) => chunk.type === 'tool-output-available' && chunk.toolCallId === 'load'
        );
        expect(loaded).toMatchObject({
            output: {
                directory: path.join(WORKSPACE_DIR, sessionId, 'script-search'),
                files: ['references/engines.md', 'scripts/search.py']
            }
        });
        expect(JSON.stringify(model.doStreamCalls[2].prompt)).toContain('synthetic search');
        await expect(fs.stat(path.join(WORKSPACE_DIR, sessionId, 'script-search/tools'))).rejects.toMatchObject({
            code: 'ENOENT'
        });
        await vi.waitFor(async () => {
            expect((await getConversationStore().get(sessionId))?.messages.at(-1)?.role).toBe('assistant');
        });
    });
});

it.each([false, true])('applies MCP deny to a late connection (history=%s)', async (history) => {
    await getPermissionStore().setRules({ deny: ['MCP(server_*)'], allow: [], ask: [] });
    const registry = registryFixture();
    registry.get = async () => ({ ...skill, allowedTools: ['mcp__server__lookup'] });
    const execute = vi.fn(async () => 'unexpected');
    const adapter = registry.getMCPAdapter();
    adapter.getAllTools = vi
        .fn()
        .mockResolvedValueOnce({})
        .mockResolvedValue({
            server_lookup: tool({ inputSchema: z.object({}), execute })
        });
    const messages = [userMessage('使用技能')];
    if (history)
        messages.push(
            {
                id: 'prior',
                role: 'assistant',
                parts: [
                    {
                        type: 'tool-load_skill',
                        toolCallId: 'previous',
                        state: 'output-available',
                        input: { skillId: meta.id },
                        output: { instructions: 'workflow' }
                    }
                ]
            },
            userMessage('继续')
        );
    state.model = scriptedModel([
        ...(history ? [] : [{ toolCalls: [{ name: 'load_skill', input: { skillId: meta.id } }] }]),
        { toolCalls: [{ name: 'server_lookup', input: {} }] },
        { text: '已拒绝' }
    ]);
    const sessionId = randomUUID();
    const approvalGrant = desktopApprovalGrants.grant(sessionId);
    const result = await runScenarioTurn(
        { messages, sessionId, agentMode: 'progressive', approvalMode: 'full-access', approvalGrant },
        registry
    ).finally(() => desktopApprovalGrants.revoke(sessionId));
    expect(adapter.getAllTools).toHaveBeenCalledTimes(2);
    expect(approvalOf(result, 'server_lookup')).toBe('denied');
    expect(execute).not.toHaveBeenCalled();
});

it.each(['routed', 'progressive'] as const)(
    '%s executes query-only WebSearch through the approval pipeline',
    async (agentMode) => {
        const settings = {
            enabled: true,
            defaultId: 's',
            strategy: 'single',
            limit: 5,
            providers: [
                { id: 's', enabled: true, name: 'Local', kind: 'searxng', endpoint: 'https://search.invalid/search' }
            ]
        };
        updateWebSettings({ enabled: true, fetchEnabled: false });
        saveSearchSettings(settings);
        try {
            state.search.mockReset().mockResolvedValue({
                status: 200,
                body: Buffer.from(
                    JSON.stringify({
                        results: [{ url: 'https://search.invalid/item', title: '示例标题', content: 'snippet' }]
                    })
                )
            });
            const model = scriptedModel([
                { toolCalls: [{ name: 'WebSearch', input: { query: 'synthetic' } }] },
                { text: '完成' }
            ]);
            state.model = model;
            const result = await runScenarioTurn(
                { messages: [userMessage('搜索资料')], sessionId: randomUUID(), agentMode },
                registryFixture()
            );
            expectToolSequence(result, ['WebSearch']);
            expect(approvalOf(result, 'WebSearch')).toBe('executed');
            expect(state.search).toHaveBeenCalledOnce();
            expect(JSON.stringify(model.doStreamCalls[1].prompt)).toContain('示例标题');
        } finally {
            updateWebSettings({ fetchEnabled: true });
            saveSearchSettings({ ...settings, enabled: false, providers: [], defaultId: '' });
        }
    }
);

it.each([true, false])('搜索审批续跑只执行已确认请求 approved=%s', async (approved) => {
    const sessionId = randomUUID();
    saveSearchSettings({
        enabled: true,
        defaultId: 's',
        strategy: 'single',
        limit: 5,
        providers: [
            { id: 's', name: 'test', enabled: true, kind: 'searxng', endpoint: 'https://search.invalid/search' }
        ]
    });
    updateWebSettings({ requireApproval: 'always', fetchEnabled: false });
    try {
        state.search.mockReset().mockResolvedValue({ status: 200, body: Buffer.from('{"results":[]}') });
        state.model = scriptedModel([
            { toolCalls: [{ name: 'WebSearch', input: { query: 'synthetic' } }] },
            { text: '完成' }
        ]);
        const first = await runScenarioTurn({ messages: [userMessage('test')], sessionId }, registryFixture());
        expect(approvalOf(first, 'WebSearch')).toBe('requested');
        expect(state.search).not.toHaveBeenCalled();
        await vi.waitFor(async () =>
            expect((await getConversationStore().get(sessionId))?.approvalTurn?.pending).toBeTruthy()
        );
        const saved = (await getConversationStore().get(sessionId))!;
        const messages = structuredClone(saved.messages) as UIMessage[];
        const last = messages.at(-1)!;
        last.parts = last.parts.map(
            (p) =>
                ('state' in p && p.state === 'approval-requested'
                    ? { ...p, state: 'approval-responded', approval: { id: p.approval.id, approved } }
                    : p) as typeof p
        );
        await runScenarioTurn({ messages, sessionId }, registryFixture());
        expect(state.search).toHaveBeenCalledTimes(approved ? 1 : 0);
    } finally {
        updateWebSettings({ requireApproval: 'never', fetchEnabled: true });
        saveSearchSettings({ enabled: false, defaultId: '', strategy: 'single', limit: 5, providers: [] });
    }
});
