import { LoadingOutlined, ThunderboltOutlined } from '@ant-design/icons';
import { App, Button, Tag, Tooltip } from 'antd';
import { useEffect } from 'react';
import { useNavigate } from 'react-router';

import { usePendingKeys } from '@/hooks/usePendingKeys';
import { changeGoalApi } from '@/services/goal';
import { useChatStore, useSessionRuntimeStore } from '@/stores';

import useStyles from './styles';

/**
 * 自驱循环（Goal）状态条：显示当前会话是否在自动推进、轮次进度，并提供「停止」。
 *
 * 状态由后端维护，重启后需明确继续，这里只做镜像：打开会话时拉一次，之后靠 session SSE 更新。
 */
export function GoalBanner() {
    const navigate = useNavigate();
    const { styles, cx } = useStyles();
    const { message } = App.useApp();
    const { pending, run } = usePendingKeys();
    const sessionId = useChatStore((s) => s.currentConversationId);
    const goal = useSessionRuntimeStore((s) => (sessionId ? s.goals[sessionId] : undefined));
    const loadGoal = useSessionRuntimeStore((s) => s.loadGoal);
    const disarmGoal = useSessionRuntimeStore((s) => s.disarmGoal);

    // 打开会话时补拉一次：SSE 只推变化，历史状态要靠这里补齐。
    useEffect(() => {
        if (sessionId) void loadGoal(sessionId);
    }, [sessionId, loadGoal]);

    if (!sessionId || !goal || goal.status === 'disarmed') return null;

    const running = goal.status === 'running';
    const blocked = goal.status === 'blocked';
    const tagColor = blocked ? 'default' : running ? 'processing' : 'blue';
    const status = goal.awaitingApproval
        ? '待确认'
        : goal.resolution === 'completed'
          ? '已完成'
          : goal.canResume
            ? '自驱已暂停'
            : '自驱已停止';
    const label =
        goal.resolution === 'completed'
            ? '目标已完成'
            : blocked
              ? `${status}${goal.note ? ` · ${goal.note}` : ''}`
              : running
                ? `自驱进行中 · 第 ${goal.roundsStarted}/${goal.maxRounds} 轮`
                : `自驱已开启 · ${goal.roundsStarted}/${goal.maxRounds} 轮`;

    const change = async (action: 'pause' | 'resume') => {
        try {
            await changeGoalApi(sessionId, action, goal);
        } finally {
            await loadGoal(sessionId);
        }
    };
    const handleStop = async () => {
        // 请求失败会返回错误信封；只有服务端确认解除才显示成功。
        const stopped = await disarmGoal(sessionId);
        if (stopped && useChatStore.getState().currentConversationId === sessionId) message.success('已停止自驱循环');
    };

    return (
        <div className={cx('goal-banner', styles.toString())}>
            <Tag
                color={tagColor}
                icon={running ? <LoadingOutlined /> : <ThunderboltOutlined />}
                className="goal-banner-tag"
            >
                {label}
            </Tag>
            {goal.executionId && (
                <Button
                    size="small"
                    type="text"
                    onClick={() =>
                        navigate(
                            '/automations?tab=' + (goal.resolution ? 'history' : 'tasks') + '&task=' + goal.executionId
                        )
                    }
                >
                    详情
                </Button>
            )}
            <Tooltip title={goal.goal}>
                <span className="goal-banner-text">{goal.goal}</span>
            </Tooltip>
            {(goal.canResume || (!blocked && goal.roundsStarted < goal.maxRounds)) && (
                <Tooltip
                    title={blocked ? '先核对已执行的操作，继续使用剩余轮数' : '本轮执行完后暂停，不会撤销已执行的操作'}
                >
                    <Button
                        size="small"
                        type="text"
                        disabled={pending.has(sessionId) || !!(blocked && goal.inFlight)}
                        onClick={() => void run(sessionId, () => change(blocked ? 'resume' : 'pause'))}
                    >
                        {blocked ? `继续 (${goal.roundsStarted}/${goal.maxRounds})` : '暂停后续'}
                    </Button>
                </Tooltip>
            )}
            <Button
                size="small"
                type="text"
                className="goal-banner-stop"
                loading={pending.has(sessionId)}
                onClick={() => void run(sessionId, handleStop)}
            >
                {goal.resolution ? '关闭' : '停止'}
            </Button>
        </div>
    );
}
