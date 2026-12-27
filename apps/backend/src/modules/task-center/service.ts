import type { TaskCenterView, GoalDetail } from '@zhuixun/shared';

import { getAutomationService } from '@/modules/automation';
import { getConversationStore } from '@/modules/conversations';
import { listRuns, profiles } from '@/modules/delegation';
import type { getGoalService } from '@/modules/goal';
import { checkDelivery } from '@/modules/goal';
import type { getJobService } from '@/modules/jobs';
import { getTaskStore } from '@/modules/tasks';
import { workspaceSummaries } from '@/modules/workspace';

export async function taskCenter(
    goals: typeof getGoalService,
    jobsService: typeof getJobService
): Promise<TaskCenterView> {
    const [jobs, automations] = await Promise.all([jobsService().list(), getAutomationService().executions()]);
    return { goals: goals().history(), jobs, automations } satisfies TaskCenterView;
}
export async function goalDetail(goals: typeof getGoalService, executionId: string): Promise<GoalDetail | null> {
    const r = goals()
        .history()
        .find((g) => g.executionId === executionId);
    if (!r) return null;
    const ids = new Set(r.rounds.flatMap((x) => x.taskIds));
    const runs = new Set(r.rounds.flatMap((x) => x.runIds));
    const turns = new Set(r.rounds.map((x) => x.turnId));
    const [tasks, all, work] = await Promise.all([
        getTaskStore().list(r.sessionId),
        listRuns(),
        workspaceSummaries(r.sessionId, turns)
    ]);
    return {
        tasks: tasks.filter((t) => ids.has(t.id)),
        work,
        delivery: r.resolution && !r.inFlight ? await checkDelivery(r, work) : undefined,
        runs: all.filter(
            (x) =>
                x.sessionId === r.sessionId &&
                !x.automation &&
                (runs.has(x.id) || (r.inFlight && x.createdAt >= (r.lastRoundAt ?? Infinity)))
        )
    } satisfies GoalDetail;
}
function reject(status: 404 | 409, message: string) {
    return { ok: false, status, message } as const;
}
export async function decideGoal(
    goals: typeof getGoalService,
    id: string,
    input: { action: 'accept' | 'revise'; feedback: string; revision: number; evidence: string }
) {
    const { revision, action, feedback, evidence } = input;
    const service = goals();

    const goal = service.history().find((g) => g.executionId === id);
    if (!goal) return reject(404, '目标记录已失效');
    if (!goal.resolution || goal.inFlight || goal.decision || revision !== goal.revision)
        return reject(409, '任务状态已变化，请刷新后核对');
    const conversation = await getConversationStore().get(goal.sessionId);
    if (!conversation) return reject(404, '会话不存在');
    if (conversation.approvalTurn?.pending) return reject(409, '请先处理会话中的待确认操作');
    if (action === 'revise' && goal.requireReview && !(await profiles()).some((p) => p.id === 'reviewer' && p.enabled))
        return reject(409, '请先在能力中心启用审查助手');
    const turns = new Set(goal.rounds.map((r) => r.turnId));
    const work = await workspaceSummaries(goal.sessionId, turns);
    const check = await checkDelivery(goal, work);
    if (check.evidence !== evidence) return reject(409, '交付文件已变化，请刷新后重新核对');
    if (action === 'accept' && check.issue) return reject(409, check.issue);
    const result = await service.decideDelivery(id, revision, {
        action,
        feedback,
        evidence,
        files: check.files,
        at: Date.now()
    });
    return result ? ({ ok: true, value: result } as const) : reject(409, '任务已更新或会话忙碌，请刷新后重试');
}
