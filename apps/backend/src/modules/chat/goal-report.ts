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
    work: WorkspaceSummary[]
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
            parts.filter((p) => getToolName(p) === 'Task').map((p) => p.output)
        )
    };
    const ids = new Set(goal.rounds.flatMap((r) => r.taskIds));
    for (const task of after) if (!before.some((t) => t.id === task.id)) ids.add(task.id);
    let failure = false;
    let rejectedReview = false;
    const proposals = new Set<string>();
    // 同一步可能并行执行多个工具，数组先后顺序不能证明 reviewer 看过同一步的写入。
    let step = 0;
    const steps = new Map<string, number>();
    for (const item of message.parts) {
        if (item.type === 'step-start') step++;
        if (isToolUIPart(item)) steps.set(item.toolCallId, step);
    }
    let lastChange = -1;
    let reviewStep = -1;
    for (const part of parts) {
        const name = getToolName(part);
        const out = part.output as
            | {
                  role?: string;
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
                        Object.keys(item).every((key) => ['taskId', 'status', 'acceptance', 'activeForm'].includes(key))
                )
            )
                continue;
        }
        if (name === 'Task') {
            const taskId = (part.input as { taskId?: string } | undefined)?.taskId;
            if (taskId && after.some((t) => t.id === taskId)) ids.add(taskId);
            if (out?.proposal?.proposal_id) proposals.add(out.proposal.proposal_id);
            if (out?.role === 'reviewer') {
                // 同步审查有分歧仍拒绝，后续步骤的复审可替代旧结论。
                const current = steps.get(part.toolCallId) ?? 0;
                if (current > reviewStep) rejectedReview = false;
                reviewStep = current;
                // 仅有通过标记不能证明已复核，必须能追溯到子任务并有独立的复核说明。
                const lines = typeof out.result === 'string' ? out.result.trim().split('\n') : [];
                if (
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
                'read_memory',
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
        else if (failure) report.issue = '本轮有未成功的工具调用，请复核实际结果';
        else if ([...ids].some((id) => !after.some((t) => t.id === id && t.status === 'completed')))
            report.issue = '关联清单尚未全部完成';
        else if (goal.requireArtifact && !work.some((w) => w.artifacts.length)) report.issue = '尚未登记交付文件';
        else if (goal.requireReview && !report.reviewed) report.issue = '请让 reviewer 对当前成果独立复核并确认通过';
    }
    return report;
}
