import type { GoalView, TaskCenterView, JobView, ExecutionUsage } from '@zhuixun/shared';
export const labels = {
    queued: '排队中',
    running: '执行中',
    waiting: '待处理',
    paused: '已暂停',
    done: '已完成',
    failed: '未完成',
    stopped: '已停止'
};
export type State = keyof typeof labels;
export interface Row {
    key: string;
    title: string;
    session?: string;
    source: '自主任务' | '后台任务' | '自动化';
    state: State;
    at: number;
    end?: number;
    detail?: string;
    goal?: GoalView;
    job?: JobView;
    rule?: string;
    steps?: number;
    usage?: ExecutionUsage;
}
export function goalState(g: GoalView): State {
    if (g.resolution === 'completed') return 'done';
    if (g.resolution === 'stopped' || g.status === 'disarmed') return 'stopped';
    if (g.resolution === 'exhausted') return 'failed';
    if (g.status === 'armed') return 'queued';
    if (g.status === 'blocked') return g.pausedByUser ? 'paused' : 'waiting';
    return 'running';
}
export const finished = (r: Row) => ['done', 'failed', 'stopped'].includes(r.state);
export function rows(data: TaskCenterView) {
    const result: Row[] = [];
    for (const g of data.goals)
        result.push({
            key: g.executionId,
            title: g.goal,
            source: '自主任务',
            session: g.sessionId,
            state: goalState(g),
            at: g.createdAt,
            end: g.endedAt,
            detail: g.resolution === 'completed' ? g.rounds.at(-1)?.summary : (g.note ?? g.rounds.at(-1)?.issue),
            goal: g
        });
    for (const j of data.jobs)
        result.push({
            key: 'job-' + j.id,
            source: '后台任务',
            title: j.title,
            session: j.conversationId ?? j.ownerSessionId,
            usage: j.usage,
            state:
                j.status === 'queued'
                    ? 'queued'
                    : j.status === 'failed'
                      ? 'failed'
                      : j.status === 'cancelled'
                        ? 'stopped'
                        : j.status === 'succeeded'
                          ? 'done'
                          : 'running',
            at: j.startedAt ?? j.createdAt,
            end: j.endedAt,
            detail: j.error ?? j.result,
            job: j,
            steps: j.steps
        });
    for (const a of data.automations)
        result.push({
            key: 'auto-' + a.runId,
            source: '自动化',
            title: a.title,
            rule: a.automationId,
            session: a.conversationId,
            usage: a.usage,
            state: a.outcome === 'succeeded' ? 'done' : a.outcome,
            at: a.startedAt ?? a.scheduledAt,
            end: a.endedAt,
            detail: a.error,
            steps: a.steps
        });
    return result.sort((a, b) => (b.end ?? b.at) - (a.end ?? a.at));
}
export function usage(g: Pick<GoalView, 'limits'> & { rounds: (ExecutionUsage & { elapsedMs: number })[] }) {
    const { rounds } = g;
    if (!rounds.length) return '首轮结束后显示用量';
    const total = (key: 'tokens' | 'tools' | 'agents' | 'elapsedMs') => rounds.reduce((n, r) => n + (r[key] ?? 0), 0);
    const amount = (currency: 'CNY' | 'USD') => rounds.reduce((n, r) => n + (r.costs[currency] ?? 0), 0);
    const meter = (n: number, max?: number) =>
        n.toLocaleString('zh-CN') + (max ? ' / ' + max.toLocaleString('zh-CN') : '');
    const limits = g.limits;
    return [
        rounds.some((r) => r.tokens == null) ? 'Token 统计不完整' : meter(total('tokens'), limits?.tokens) + ' Token',
        meter(total('tools'), limits?.tools) + ' 次主工具调用',
        meter(total('agents'), limits?.agents) + ' 次委派',
        meter(Math.ceil(total('elapsedMs') / 1000), limits?.minutes ? limits.minutes * 60 : undefined) + ' 秒',
        ...(['CNY', 'USD'] as const)
            .filter((c) => rounds.some((r) => r.costs[c] != null) || (limits?.currency === c && limits.amount))
            .map(
                (c) =>
                    c +
                    ' ' +
                    Number(amount(c).toPrecision(5)) +
                    (c === limits?.currency && limits.amount ? ' / ' + limits.amount : '')
            ),
        ...(rounds.some((r) => r.missingPrice) ? ['费用统计不完整'] : [])
    ].join(' · ');
}

export const displayLabels = { ...labels, pendingReview: '待验收', accept: '已验收', revise: '已要求修改' };

function deliveryState(goal: GoalView) {
    if (goal.decision) return goal.decision.action;
    if (goal.resolution === 'completed') return 'pendingReview';
}

export function deliveryLabel(goal: GoalView) {
    const state = deliveryState(goal);
    return state && displayLabels[state];
}

// 历史列表、筛选器与详情使用同一状态，避免“已完成”掩盖仍待人工验收的交付。
export function displayState(row: Row) {
    return (row.goal && deliveryState(row.goal)) || row.state;
}

export function matchesTask(row: Row, filter: string, term: string) {
    const state = displayState(row);
    return (
        (filter === 'all' || filter === state) &&
        (!term ||
            [row.title, row.source, row.detail, displayLabels[state], row.goal?.decision?.feedback].some((value) =>
                value?.toLocaleLowerCase().includes(term)
            ))
    );
}
