import { randomUUID } from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';

import { afterEach, expect, it } from 'vitest';
import type { z } from 'zod';

import { createApprovalPipeline } from '@/agent/tools/core/approval-pipeline';
import { workerProposal, proposalFingerprint } from '@/agent/tools/delegation/worker-proposal';
import { createEditSearchTools } from '@/agent/tools/shell/edit-search-tools';
import { paths } from '@/config/paths';
import { buildToolApproval } from '@/modules/chat/agents/assembly/approval';
import { getCheckpointStore } from '@/modules/conversations';
import { delegationOptions, listRuns, proposalHandler, rejectProposal, updatePlan } from '@/modules/delegation';
import { flushPermissionAudit } from '@/modules/permission/policy';
import { getTaskStore } from '@/modules/tasks';

const text = { file_path: 'a.txt', old_string: 'before', new_string: 'after' };
it('Worker 只可提议已经读取且唯一匹配的替换；有界面需确认，无界面拒绝，deny 优先', async () => {
    expect(workerProposal(text, new Map())).toBeUndefined();
    expect(workerProposal(text, new Map([['a.txt', 'beforebefore']]))).toBeUndefined();
    const input = workerProposal(text, new Map([['a.txt', 'before']]));
    for (const hasUi of [true, false]) {
        const fn = createApprovalPipeline({ hasUi, danger: false, mode: 'full-access', fallback: () => 'approved' });
        expect(await fn({ toolCall: { toolName: 'Edit', input } })).toMatchObject({
            type: hasUi ? 'user-approval' : 'denied'
        });
    }
    const deny = createApprovalPipeline({
        hasUi: true,
        danger: false,
        policy: async () => ({ decision: 'deny', reason: '禁止' }),
        fallback: () => 'approved'
    });
    expect(await deny({ toolCall: { toolName: 'Edit', input } })).toMatchObject({ type: 'denied', reason: '禁止' });
});
it('同版本两个并发提案只写入一次，支持按会话检查点回滚', async () => {
    const session = randomUUID();
    const dir = path.join(paths.sessionsDir(), session);
    const target = path.join(dir, 'a.txt');
    await fs.mkdir(dir, { recursive: true });
    await fs.writeFile(target, 'before');
    const store = getCheckpointStore();
    const edit = createEditSearchTools(dir, store.recorder(session, 'turn')).Edit;
    const input = workerProposal(text, new Map([['a.txt', 'before']]))!;
    const run = () => edit.execute!(input, { toolCallId: randomUUID(), messages: [], context: {} });
    const results = await Promise.allSettled([run(), run()]);
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    expect(await fs.readFile(target, 'utf8')).toBe('after');
    await store.rewind(session, ['turn']);
    expect(await fs.readFile(target, 'utf8')).toBe('before');
});
it.each(['completed', 'conflict', 'denied', 'failed'])(
    '提案与会话和内容绑定，只有写入并验证才能验收 %s',
    async (state) => {
        const session = randomUUID(),
            dir = path.join(paths.sessionsDir(), session),
            target = path.join(dir, 'a.txt');
        await fs.mkdir(dir, { recursive: true });
        await fs.writeFile(target, 'before');
        const [task] = await getTaskStore().create(session, [{ subject: '修改' }]);
        const r = {
            id: randomUUID(),
            mode: 'propose' as const,
            name: '执行',
            sessionId: session,
            taskId: task.id,
            state: 'queued' as const,
            model: 'sample',
            description: '修改',
            tools: [],
            steps: 0,
            attempt: 1,
            automation: false,
            createdAt: Date.now()
        };
        const service = await delegationOptions();
        const input = { ...workerProposal(text, new Map([['a.txt', 'before']]))!, proposal_id: r.id };
        expect(await service.startRun(r, new AbortController())).toBeUndefined();
        await service.recordRun({ ...r, state: 'proposed' }, proposalFingerprint(input));
        await service.collectRuns([r.id]);
        const finish = async () =>
            (await updatePlan(session, [{ taskId: task.id, status: 'completed', acceptance: '已核对' }])).ok;
        expect(await finish()).toBe(false);
        const run = async (id: string = session, data = input) =>
            createEditSearchTools(dir, getCheckpointStore().recorder(session, 'turn'), [], proposalHandler(id))
                .apply_proposal.execute!(data, { toolCallId: randomUUID(), messages: [], context: {} });
        await expect(run(randomUUID())).rejects.toThrow();
        await expect(run(session, { ...input, new_string: 'changed' })).rejects.toThrow();
        if (state === 'denied') await rejectProposal(session, input);
        if (state === 'conflict') await fs.writeFile(target, 'other');
        if (state === 'failed') await fs.unlink(target);
        if (state === 'completed') await run();
        else await expect(run()).rejects.toThrow();
        await expect(run()).rejects.toThrow();
        expect((await listRuns()).find((x) => x.id === r.id)?.state).toBe(state);
        expect(await finish()).toBe(state === 'completed');
        if (state !== 'failed')
            expect(await fs.readFile(target, 'utf8')).toBe(
                state === 'completed' ? 'after' : state === 'conflict' ? 'other' : 'before'
            );
    }
);
it('被拒后成功重试覆盖旧提案，裁剪展示记录不丢失验收事实，回滚使其失效', async () => {
    const { unresolvedProposals, clearRuns } = await import('@/modules/delegation');
    const sessionId = randomUUID();
    const service = await delegationOptions();
    const first = {
        id: randomUUID(),
        mode: 'propose' as const,
        name: '执行',
        sessionId,
        state: 'queued' as const,
        model: 'sample',
        description: '修改',
        tools: [],
        steps: 0,
        attempt: 1,
        automation: false,
        createdAt: Date.now()
    };
    const input = { ...workerProposal(text, new Map([['a.txt', 'before']]))!, proposal_id: first.id };
    await service.startRun(first, new AbortController());
    await service.recordRun({ ...first, state: 'proposed' }, proposalFingerprint(input));
    await rejectProposal(sessionId, input);
    expect(await unresolvedProposals(sessionId, [first.id])).toEqual([first.id]);
    const retry = { ...first, id: randomUUID(), retryOf: first.id };
    expect(await service.startRun(retry, new AbortController())).toBeUndefined();
    const edit = { ...input, proposal_id: retry.id };
    await service.recordRun({ ...retry, state: 'proposed' }, proposalFingerprint(edit));
    await proposalHandler(sessionId)(edit, async () => true);
    const file = path.join(paths.sessionsDir(), '.delegation', 'runs.json');
    const db = JSON.parse(await fs.readFile(file, 'utf8'));
    await fs.writeFile(file, JSON.stringify({ ...db, history: [] }));
    expect(await unresolvedProposals(sessionId, [first.id, retry.id])).toEqual([]);
    await clearRuns(sessionId, true);
    expect(await unresolvedProposals(sessionId, [first.id])).toEqual([first.id]);
});

it('普通编辑不接受提案字段，提案工具即使完全访问仍要求人工确认', async () => {
    const dir = paths.sessionsDir();
    const session = randomUUID();
    const tools = createEditSearchTools(dir, undefined, [], proposalHandler(session));
    const input = { ...workerProposal(text, new Map([['a.txt', 'before']]))!, proposal_id: randomUUID() };
    expect(tools.Edit.description).toContain('apply_proposal');
    expect((tools.Edit.inputSchema as z.ZodType).safeParse(input).success).toBe(false);
    expect((tools.apply_proposal.inputSchema as z.ZodType).safeParse(input).success).toBe(true);
    const approve = buildToolApproval(session, { primaryDir: dir }, { approvalMode: 'full-access' });
    expect(
        await approve({ toolCall: { toolName: 'apply_proposal', input } } as Parameters<typeof approve>[0])
    ).toMatchObject({ type: 'user-approval' });
});

// 等待审批审计落盘，再由测试环境回收临时目录。
afterEach(() => flushPermissionAudit());

it('拒绝把提案正文或 Markdown 代码块作为工具输入', () => {
    const reads = new Map([['a.txt', 'before']]);
    expect(workerProposal(JSON.stringify(text), reads)).toBeUndefined();
    expect(workerProposal('~~~json\n' + JSON.stringify(text) + '\n~~~', reads)).toBeUndefined();
});
