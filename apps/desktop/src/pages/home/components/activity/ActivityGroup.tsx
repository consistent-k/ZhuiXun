import { getToolName } from 'ai';
import { ChevronRight, TriangleAlert } from 'lucide-react';
import { memo, useContext, useEffect, useMemo, useRef, useState } from 'react';

import Disclosure from '@/components/Disclosure';
import type { TaskToolOutput } from '@/types/task';

import { usePendingApprovalIds } from '../chat-context';
import { ChatScrollContext } from '../chat-scroll-context';
import { StreamingMarkdown } from '../StreamingMarkdown';
import { TaskListCard } from '../TaskListCard';
import { ThinkingBlock } from '../ThinkingBlock';

import useStyles from './ActivityGroup/styles';
import { formatDuration } from './format';
import { isSoftFailure, isActiveStatus, activityLabel, summarizeWork, type ActivityStep, type ToolItem } from './model';
import { TimelineToolItem } from './TimelineToolItem';

interface ActivityGroupProps {
    items: ToolItem[];
    steps: ActivityStep[];
    searchTerm?: string;
    showProgress: boolean;
    streaming: boolean;
}

type TaskStep = Extract<ActivityStep, { kind: 'task' }>;

function taskOutput({ part }: TaskStep) {
    return 'output' in part ? (part.output as TaskToolOutput | undefined) : undefined;
}

function taskFailed(step: TaskStep) {
    return step.part.state === 'output-error' || isSoftFailure(taskOutput(step));
}

/** 清单是整轮最新快照，失败记录单独计数，不把同一份任务列表重复计入操作。 */
function taskSummary(steps: ActivityStep[]) {
    const records = steps.filter((step) => step.kind === 'task');
    const snapshot = records.find((step) => !taskFailed(step));
    const tasks = snapshot && taskOutput(snapshot)?.tasks;
    const total = tasks?.length ?? 0;
    const done = tasks?.filter((task) => task.status === 'completed').length ?? 0;
    const complete = total > 0 && total === done;
    const label = complete ? `已完成 ${done} 项任务` : total ? `任务进度 ${done}/${total}` : '任务清单';
    // 最新快照代表整轮进度，展开时放在顶部；其余记录保持原始时间顺序。
    const details = snapshot ? [snapshot, ...steps.filter((step) => step !== snapshot)] : steps;
    return { complete, label: records.length ? label : '', errors: records.filter(taskFailed).length, details };
}

export const ActivityGroup = memo(function ActivityGroup({
    items,
    steps,
    streaming,
    searchTerm,
    showProgress
}: ActivityGroupProps) {
    const { styles, cx } = useStyles();
    const { stopScroll } = useContext(ChatScrollContext);
    const summary = useMemo(() => summarizeWork(items), [items]);
    const tasks = useMemo(() => taskSummary(steps), [steps]);
    const [expanded, setExpanded] = useState(false);
    const notes = steps.filter((step) => step.kind === 'text');
    const latest = notes.at(-1);
    const matched =
        !!searchTerm && notes.some((note) => note.part.text.toLowerCase().includes(searchTerm.toLowerCase()));
    // 搜索可以临时展开命中项，但不能锁住用户的折叠按钮或改写原有展开偏好。
    const [dismissed, setDismissed] = useState<string>();
    if (dismissed && dismissed !== searchTerm) setDismissed(undefined);
    const open = expanded || (matched && dismissed !== searchTerm);
    const activeSinceRef = useRef<number | null>(null);
    const accumulatedRef = useRef(0);
    const [durationMs, setDurationMs] = useState<number | null>(null);
    // 只累计「工具真正在执行」的时间，排除等待用户审批的空档；否则用户思考 5 分钟会显示成工具跑了 5 分钟
    // 已批准的工具可能仍在等待同组审批，续跑失败后也不应一直计时。
    const anyRunning = streaming && !!summary.running;

    useEffect(() => {
        if (anyRunning) {
            activeSinceRef.current ??= Date.now();
            return;
        }
        if (activeSinceRef.current != null) {
            accumulatedRef.current += Date.now() - activeSinceRef.current;
            activeSinceRef.current = null;
        }
        if (summary.allSettled && accumulatedRef.current > 0) {
            setDurationMs(accumulatedRef.current);
        }
    }, [anyRunning, summary.allSettled]);

    const pendingIds = usePendingApprovalIds();
    // 旧轮次残留的 approval-requested 只作为历史记录，不应让折叠组一直显示等待审批。
    const pendingItems = useMemo(
        () =>
            items.filter(
                ({ status, part }) =>
                    status === 'waiting-approval' &&
                    'approval' in part &&
                    part.approval &&
                    pendingIds.has(part.approval.id)
            ),
        [items, pendingIds]
    );
    const hasPending = pendingItems.length > 0;
    // 折叠动画结束前保留已显示的内容，审批结束时不能把其它历史工具突然展开。
    const pinnedSteps = useMemo<ActivityStep[]>(() => {
        // 有后续正文时收起历史错误。仍需用户处理的审批、未完成清单和终止错误始终可见。
        const pinned: ActivityStep[] = [];
        for (const step of steps) {
            if (step.kind === 'task') {
                if (streaming || (taskFailed(step) ? showProgress : !tasks.complete)) pinned.push(step);
            } else if (step.kind === 'work') {
                const visibleItems = step.items.filter(
                    (item) => pendingItems.includes(item) || (item.status === 'error' && (streaming || showProgress))
                );
                if (visibleItems.length) pinned.push({ ...step, items: visibleItems });
            }
        }
        return pinned;
    }, [steps, streaming, showProgress, tasks.complete, pendingItems]);
    const visible = open ? tasks.details : pinnedSteps;
    const [retained, setRetained] = useState<ActivityStep[]>([]);
    if (visible.length && visible !== retained) setRetained(visible);
    const unfinished = items.filter((item) => isActiveStatus(item.status)).length;
    const process = steps.some((step) => step.kind === 'reasoning');
    const compact = tasks.label || (summary.counts.length > 1 && process);
    const description = compact
        ? [tasks.label || '执行过程', items.length ? `${items.length} 次操作` : ''].filter(Boolean).join(' · ')
        : (process ? '执行过程 · ' : '') + activityLabel(items, summary);
    const label = hasPending
        ? pendingItems.length + ' 项待确认'
        : anyRunning
          ? '正在执行'
          : !summary.allSettled
            ? unfinished + ' 个操作未完成'
            : description;
    const canceled = items.filter((item) => item.status === 'canceled').length;
    const issues = tasks.errors + summary.errorCount + summary.warningCount;
    const attention = [canceled ? '已取消 ' + canceled : '', issues ? `${issues} 项异常` : '']
        .filter(Boolean)
        .join(' · ');
    return (
        <div className={cx('activity-group', styles.toString())}>
            <button
                type="button"
                className="activity-group-header"
                aria-expanded={open}
                onClick={() => {
                    stopScroll();
                    if (matched) setDismissed(searchTerm);
                    setExpanded(!open);
                }}
            >
                <ChevronRight className={cx('activity-group-chevron', open && 'is-expanded')} />
                <span className="activity-group-label" title={label}>
                    {label}
                </span>
                {durationMs != null && !anyRunning && (
                    <span className="activity-group-duration">· 工具用时 {formatDuration(durationMs)}</span>
                )}
                {anyRunning && !hasPending && summary.running && (
                    <span className="activity-group-running" title={summary.running.detail}>
                        {summary.running.detail}
                    </span>
                )}
                {summary.deniedCount > 0 && <span className="activity-group-auto">已拒绝 {summary.deniedCount}</span>}
                {attention && (
                    <span className="activity-group-attention">
                        <TriangleAlert /> {attention}
                    </span>
                )}
            </button>
            {!open && showProgress && latest && (
                <div className="activity-note">
                    <StreamingMarkdown
                        text={latest.part.text}
                        streaming={streaming && latest.part.state === 'streaming'}
                    />
                </div>
            )}
            <Disclosure open={open || pinnedSteps.length > 0} instant={matched}>
                <div className="activity-group-body">
                    {open && summary.autoApprovedCount > 0 && (
                        <div className="activity-group-auto">自动放行 {summary.autoApprovedCount} 次</div>
                    )}
                    {(visible.length ? visible : retained).map((step) =>
                        step.kind === 'text' ? (
                            <div key={step.key} className="activity-note">
                                <StreamingMarkdown
                                    text={step.part.text}
                                    streaming={streaming && step.part.state === 'streaming'}
                                />
                            </div>
                        ) : step.kind === 'task' ? (
                            <TaskListCard
                                key={step.key}
                                toolName={getToolName(step.part)}
                                state={step.part.state}
                                output={taskOutput(step)}
                                errorText={'errorText' in step.part ? step.part.errorText : undefined}
                            />
                        ) : step.kind === 'reasoning' ? (
                            <ThinkingBlock key={step.key} text={step.part.text} count={step.count} done />
                        ) : (
                            step.items.map((item) => (
                                <TimelineToolItem key={item.toolCallId} item={item} streaming={streaming} />
                            ))
                        )
                    )}
                </div>
            </Disclosure>
        </div>
    );
});

export default ActivityGroup;
