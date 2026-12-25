import { DownOutlined, ToolOutlined, WarningFilled } from '@ant-design/icons';
import { memo, useContext, useEffect, useMemo, useRef, useState } from 'react';

import Disclosure from '@/components/Disclosure';

import { usePendingApprovalIds } from '../chat-context';
import { ChatScrollContext } from '../chat-scroll-context';

import useStyles from './ActivityGroup/styles';
import { formatDuration } from './format';
import { CATEGORY_LABEL, readInput, readString, summarizeWork, type ToolItem } from './model';
import { TimelineToolItem } from './TimelineToolItem';

interface ActivityGroupProps {
    items: ToolItem[];
    streaming: boolean;
}

function countsText(summary: ReturnType<typeof summarizeWork>): string {
    return summary.counts.map(({ category, count }) => `${CATEGORY_LABEL[category]} ${count}`).join(' · ');
}

/**
 * 连续工具调用的聚合组。
 *
 * 默认显示组头摘要，待审批的工具在折叠时也保留操作入口。
 */
export const ActivityGroup = memo(function ActivityGroup({ items, streaming }: ActivityGroupProps) {
    const { styles, cx } = useStyles();
    const { stopScroll } = useContext(ChatScrollContext);
    const summary = useMemo(() => summarizeWork(items), [items]);
    const [expanded, setExpanded] = useState(false);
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
    const visibleItems = expanded ? items : pendingItems;
    const [retainedItems, setRetainedItems] = useState<ToolItem[]>([]);
    // 收起期间保留刚才可见的行，不能因最后一个审批结束而突然塞入所有历史工具。
    if (visibleItems.length > 0 && retainedItems !== visibleItems) setRetainedItems(visibleItems);
    const statusLabel = summary.allSettled ? '已结束' : '正在执行';
    const label = hasPending
        ? `${pendingItems.length} 项待确认`
        : !summary.allSettled && !anyRunning
          ? `${items.length} 个操作 · 未完成`
          : `${statusLabel} ${items.length} 个操作`;
    const attention = [
        summary.errorCount ? `失败 ${summary.errorCount}` : '',
        summary.warningCount ? `需注意 ${summary.warningCount}` : ''
    ]
        .filter(Boolean)
        .join(' · ');
    // 折叠时只展示文件名，长路径、命令和正文留在展开详情中。
    const single = items.length === 1 ? items[0] : undefined;
    const filename =
        single && ['Read', 'Write', 'Edit'].includes(single.toolName) && summary.allSettled
            ? readString(readInput(single), ['path', 'file_path']).split(/[\\/]/).at(-1)
            : undefined;
    const counts = single && filename ? CATEGORY_LABEL[single.category] + ' · ' + filename : countsText(summary);

    return (
        <div className={cx('activity-group', (hasPending || attention) && 'has-attention', styles.toString())}>
            <button
                type="button"
                className="activity-group-header"
                aria-expanded={expanded}
                onClick={() => {
                    stopScroll();
                    setExpanded(!expanded);
                }}
            >
                <ToolOutlined className="activity-group-icon" />
                <span className="activity-group-label">{label}</span>
                {durationMs != null && <span className="activity-group-duration">· {formatDuration(durationMs)}</span>}
                {counts && (
                    <span className="activity-group-counts" title={counts}>
                        {counts}
                    </span>
                )}
                {anyRunning && !hasPending && summary.running && (
                    <span className="activity-group-running" title={summary.running.detail}>
                        {summary.running.detail}
                    </span>
                )}
                {summary.autoApprovedCount > 0 && (
                    <span className="activity-group-auto">自动放行 {summary.autoApprovedCount}</span>
                )}
                {summary.deniedCount > 0 && <span className="activity-group-auto">已拒绝 {summary.deniedCount}</span>}
                {attention && (
                    <span className="activity-group-attention">
                        <WarningFilled /> {attention}
                    </span>
                )}
                <DownOutlined className={cx('activity-group-chevron', expanded && 'is-expanded')} />
            </button>
            <Disclosure open={expanded || hasPending}>
                <div className="activity-group-body">
                    {(visibleItems.length > 0 ? visibleItems : retainedItems).map((item) => (
                        <TimelineToolItem key={item.toolCallId} item={item} streaming={streaming} />
                    ))}
                </div>
            </Disclosure>
        </div>
    );
});

export default ActivityGroup;
