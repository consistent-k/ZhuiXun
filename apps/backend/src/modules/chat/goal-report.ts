import type { GoalRound, GoalView, Task, AgentRun, WorkspaceSummary } from '@zhuixun/shared';
import { getToolName, isToolUIPart, type UIMessage } from 'ai';

import { executionUsage } from '@/agent/runtime/usage';

/** 只统计本轮服务端生成的消息。任务工具返回的是整份会话清单，不能把旧待办误认成本轮创建的任务。 */
export function goalReport(
    goal: GoalView,
    turnId: string,
    message: UIMessage,
    done: boolean,
    pending: boolean,
    before: Task[],
    after: Task[],
    work: WorkspaceSummary[],
    evidence?: { unclaimed: string[]; reviews: Map<string, { result: string; sources: string[] }> }
): GoalRound {
    const parts = message.parts.filter(isToolUIPart);
    const metadata = message.metadata as { turnTokens?: number; estimatedCost?: AgentRun['cost'] } | undefined;
    const text = message.parts
        .filter((p) => p.type === 'text')
        .map((p) => p.text)
        .join('\n')
        .trim();
    const summary = text.replace(/<goal_(done|wait)>$/, '').trim();
    const endedAt = Date.now();
    const report: GoalRound = {
        turnId,
        endedAt,
        elapsedMs: Math.max(0, endedAt - (goal.lastRoundAt ?? endedAt)),
        summary: summary.slice(0, 800),
        taskIds: [],
        ...executionUsage(
            metadata?.turnTokens,
            metadata?.estimatedCost,
            parts.length,
            parts.filter((p) => getToolName(p) === 'wait_agent').map((p) => p.output)
        )
    };
    const ids = new Set(goal.rounds.flatMap((r) => r.taskIds));
    for (const task of after) if (!before.some((t) => t.id === task.id)) ids.add(task.id);
    let failure = false;
    let rejectedReview = false;
    const proposals = new Set<string>();
    // 同一步可能并行执行多个工具，数组先后顺序不能证明 独立复核任务 看过同一步的写入。
    let step = 0;
    const steps = new Map<string, number>();
    for (const item of message.parts) {
        if (item.type === 'step-start') step++;
        if (isToolUIPart(item)) steps.set(item.toolCallId, step);
    }
    const started = new Map<string, number>();
    const uncollected = new Set<string>();
    let lastChange = -1;
    let reviewStep = -1;
    // 批量结果逐项沿用原工具调用的步骤，不能把领取步骤当成审查开始时间。
    const expanded = parts.flatMap<(typeof parts)[number]>((part) => {
        const batch = (part.output as { results?: unknown[] } | undefined)?.results;
        if (part.state !== 'output-available') return [part];
        return ['spawn_agent', 'wait_agent'].includes(getToolName(part)) && Array.isArray(batch) && batch.length
            ? batch.map((output) => ({ ...part, output }))
            : [part];
    });
    for (const part of expanded) {
        const name = getToolName(part);
        const out = part.output as
            | {
                  mode?: string;
                  agentId?: string;
                  taskId?: string;
                  tools?: string[];
                  runId?: string;
                  ok?: boolean;
                  success?: boolean;
                  isError?: boolean;
                  exitCode?: number;
                  proposal?: { proposal_id?: string };
                  result?: string;
                  failed?: unknown[];
              }
            | undefined;
        if (
            part.state !== 'output-available' ||
            out?.ok === false ||
            out?.success === false ||
            out?.isError === true ||
            (name === 'Bash' && typeof out?.exitCode === 'number' && out.exitCode !== 0) ||
            out?.failed?.length
        )
            failure = true;
        if (name === 'TaskUpdate') {
            const updates = (part.input as { updates?: Array<{ taskId: string; status?: string }> } | undefined)
                ?.updates;
            if (Array.isArray(updates))
                for (const item of updates)
                    if (item?.taskId && after.some((t) => t.id === String(item.taskId))) ids.add(String(item.taskId));
            // 复核后常会批量登记完成与验收依据，这不改变成果。混入任务内容或依赖变更仍须复审。
            // 先收集关联清单，工具失败与未完成项仍由统一验收逻辑拦截。
            if (
                Array.isArray(updates) &&
                updates.length &&
                updates.every(
                    (item) =>
                        item?.taskId &&
                        item.status === 'completed' &&
                        Object.keys(item).every((key) =>
                            ['taskId', 'status', 'acceptance', 'activeForm', 'takeoverOf'].includes(key)
                        )
                )
            )
                continue;
        }
        if (name === 'spawn_agent' || name === 'resume_agent') {
            if (out?.runId) {
                started.set(out.runId, steps.get(part.toolCallId) ?? 0);
                uncollected.add(out.runId);
            }
            continue;
        }
        if (name === 'wait_agent') {
            if (out?.runId) uncollected.delete(out.runId);
            if (
                out?.tools?.some(
                    (name) =>
                        !['Read', 'LS', 'Glob', 'Grep', 'WebFetch', 'WebSearch', 'list_skills', 'load_skill'].includes(
                            name
                        )
                )
            )
                lastChange = steps.get(part.toolCallId) ?? 0;
            const taskId = out?.taskId;
            if (taskId && after.some((t) => t.id === taskId)) ids.add(taskId);
            if (out?.proposal?.proposal_id) proposals.add(out.proposal.proposal_id);
            if (out?.mode === 'review') {
                // 同步审查有分歧仍拒绝，后续步骤的复审可替代旧结论。
                // 审查以派发时点为准，晚领取的旧结果不能为期间发生的修改背书。
                const current = started.get(out.runId ?? '') ?? -1;
                if (current < reviewStep) continue;
                if (current > reviewStep) rejectedReview = false;
                reviewStep = current;
                // 仅有通过标记不能证明已复核，必须能追溯到子任务并有独立的复核说明。
                // 工具名和通过标签不是执行凭据。必须对应本轮已领取且实际取证的复核记录。
                const proof = evidence?.reviews.get(out.runId ?? '');
                const artifacts = goal.requireArtifact
                    ? ([...work].reverse().find((w) => w.artifacts.length)?.artifacts ?? [])
                    : [];
                const lines = typeof out.result === 'string' ? out.result.trim().split('\n') : [];
                if (
                    !proof ||
                    !proof.sources.length ||
                    proof.result !== out.result ||
                    artifacts.some((file) => file.kind !== 'workspace' || !proof.sources.includes(file.path)) ||
                    out.ok !== true ||
                    typeof out.runId !== 'string' ||
                    !out.runId.trim() ||
                    lines.pop()?.trim() !== '<review_pass>' ||
                    !lines.some((line) => line.trim() && line.trim() !== '<review_pass>')
                )
                    rejectedReview = true;
            }
        } else if (
            ![
                'Read',
                'Grep',
                'Glob',
                'LS',
                'WebFetch',
                'WebSearch',
                'read_memory',
                'list_agents',
                'send_message',
                'stop_agent',
                'close_agent',
                'TaskList',
                'TaskGet',
                'JobList',
                'JobStatus',
                'CronList'
            ].includes(name)
        )
            lastChange = steps.get(part.toolCallId) ?? 0;
    }
    if (reviewStep >= 0) report.reviewed = !rejectedReview && reviewStep > lastChange;
    if (proposals.size) report.proposalIds = [...proposals];
    report.taskIds = [...ids];
    if (pending) report.pendingApproval = true;
    if (pending || text.endsWith('<goal_wait>')) {
        report.needsInput = true;
        report.issue = '等待用户确认，请打开原会话处理';
    } else if (!done && failure) report.issue = '工具调用未成功，请检查原因并调整方案';
    else if (!done && !parts.length && summary && goal.rounds.at(-1)?.summary === report.summary) {
        report.needsInput = true;
        report.issue = '等待用户确认，连续两轮没有新的进展';
    } else if (done) {
        if (!summary) report.issue = '缺少交付说明，请说明实际结果和验收依据';
        else if (uncollected.size || evidence?.unclaimed.length) report.issue = '仍有子任务结果未领取';
        else if (failure) report.issue = '本轮有未成功的工具调用，请复核实际结果';
        else if ([...ids].some((id) => !after.some((t) => t.id === id && t.status === 'completed')))
            report.issue = '关联清单尚未全部完成';
        else if (goal.requireArtifact && !work.some((w) => w.artifacts.length)) report.issue = '尚未登记交付文件';
        else if (goal.requireReview && !report.reviewed)
            report.issue = '请让 独立复核任务 对当前成果独立复核并确认通过';
    }
    return report;
}
