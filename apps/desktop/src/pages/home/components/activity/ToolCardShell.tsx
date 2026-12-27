import { Tag } from 'antd';
import { Ban, ChevronDown, CircleCheck, CircleX, LoaderCircle, Shield, TriangleAlert } from 'lucide-react';
import { memo, useEffect, useState } from 'react';

import Disclosure from '@/components/Disclosure';

import { bashExitCode, isSoftFailure, readOutput, type ToolItem, type ToolRunStatus } from './model';
import type { ToolPresentation } from './presentation';
import useStyles from './ToolCardShell/styles';

interface StatusView {
    icon: React.ReactNode;
    text: string;
}

function statusView(item: ToolItem): StatusView {
    const status: ToolRunStatus = item.status;
    switch (status) {
        case 'preparing':
            return { icon: <LoaderCircle />, text: '准备中' };
        case 'waiting-approval':
            return { icon: <Shield />, text: '待确认' };
        case 'running':
            return { icon: <LoaderCircle />, text: '执行中' };
        case 'warning': {
            if (item.toolName === 'wait_agent') return { icon: <TriangleAlert />, text: '未完成' };
            const output = readOutput(item);
            if (item.toolName === 'Bash') {
                const exitCode = bashExitCode(output);
                if (exitCode != null) return { icon: <TriangleAlert />, text: `退出码 ${exitCode}` };
            }
            return { icon: <TriangleAlert />, text: isSoftFailure(output) ? '未生效' : '需注意' };
        }
        case 'error':
            return { icon: <CircleX />, text: '失败' };
        case 'denied':
            return { icon: <Ban />, text: '已拒绝' };
        case 'canceled':
            return { icon: <Ban />, text: '已取消' };
        default:
            if (item.toolName === 'wait_agent' && (readOutput(item) as { pending?: boolean } | undefined)?.pending)
                return { icon: <CircleCheck />, text: '已唤醒' };
            if (item.toolName === 'wait_agent' && (readOutput(item) as { proposal?: unknown } | undefined)?.proposal)
                return { icon: <CircleCheck />, text: '提案已生成' };
            return { icon: <CircleCheck />, text: '完成' };
    }
}

export interface ToolCardShellProps {
    streaming: boolean;
    item: ToolItem;
    presentation: ToolPresentation;
}

/**
 * 工具卡统一骨架：摘要行 + 懒详情。
 *
 * - 收起态只渲染摘要，不解析 input/output、不挂高亮；
 * - `Body` 存在才可展开；错误/拒绝态由 `autoOpen=attention` 自动展开一次；
 * - 卡片整体 memo，流式中非活动工具卡不随 token 重渲染。
 */
export const ToolCardShell = memo(function ToolCardShell({ item, presentation, streaming }: ToolCardShellProps) {
    const { styles, cx } = useStyles();
    const [expanded, setExpanded] = useState(false);
    const canToggle = Boolean(presentation.Body);
    const attention = item.status === 'error' || item.status === 'denied' || item.status === 'warning';

    useEffect(() => {
        if (presentation.autoOpen === 'attention' && attention) setExpanded(true);
    }, [attention, presentation.autoOpen]);

    // 停止或断流时可能没有工具结果，不把历史记录当成仍在执行的任务。
    const status =
        !streaming && (item.status === 'preparing' || item.status === 'running')
            ? { icon: <Ban />, text: '未收到结果' }
            : statusView(item);
    const Body = presentation.Body;

    return (
        <div className={cx('tool-card', `is-${item.status}`, styles.toString())} data-tool-call-id={item.toolCallId}>
            <button
                type="button"
                className="tool-card-header"
                disabled={!canToggle}
                aria-expanded={canToggle ? expanded : undefined}
                onClick={() => {
                    if (canToggle) setExpanded((value) => !value);
                }}
            >
                <span className="tool-card-icon">{presentation.icon}</span>
                <span className="tool-card-kind">{presentation.kindLabel}</span>
                <span
                    className="tool-card-primary"
                    title={typeof presentation.primary === 'string' ? presentation.primary : undefined}
                >
                    {presentation.primary}
                </span>
                {presentation.secondary && presentation.secondary !== presentation.primary && (
                    <span
                        className="tool-card-secondary"
                        title={typeof presentation.secondary === 'string' ? presentation.secondary : undefined}
                    >
                        {presentation.secondary}
                    </span>
                )}
                {presentation.sourceLabel && presentation.sourceLabel !== '内置' && (
                    <Tag variant="filled" className="tool-card-source">
                        {presentation.sourceLabel}
                    </Tag>
                )}
                {item.autoApproved && (
                    <Tag variant="filled" className="tool-card-source">
                        自动放行
                    </Tag>
                )}
                <span
                    key={item.status}
                    className={cx('motion-status', 'tool-card-status', `tool-card-status--${item.status}`)}
                >
                    {status.icon} {status.text}
                </span>
                {canToggle && <ChevronDown className={cx('tool-card-chevron', expanded && 'is-expanded')} />}
            </button>
            {canToggle && Body && (
                <Disclosure open={expanded}>
                    <div className="tool-card-body">
                        <Body item={item} />
                    </div>
                </Disclosure>
            )}
        </div>
    );
});

export default ToolCardShell;
