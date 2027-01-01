import { Alert, Button, Drawer, Pagination, Tag } from 'antd';
import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router';

import { EmptyState, LoadFailure, LoadingState } from '@/components/ContentState';
import { SUCCESS_CODE } from '@/constant/code';
import { fetchAutomationRunsApi, subscribeAutomationEvents } from '@/services';
import type { AutomationRunView, AutomationView } from '@/types/automation';
import dayjs from '@/utils/dayjs';

import { outcomeTag } from '../helpers';
import useStyles from '../styles';

interface RunHistoryDrawerProps {
    /** 目标任务；为 null 时抽屉关闭 */
    automation: AutomationView | null;
    onClose: () => void;
}

const PAGE_SIZE = 10;

/** 两个 epoch ms 的耗时文案 */
function duration(start?: number, end?: number): string {
    if (!start || !end) return '-';
    const ms = end - start;
    if (ms < 1000) return `${ms}ms`;
    return `${(ms / 1000).toFixed(1)}s`;
}

export default function RunHistoryDrawer({ automation, onClose }: RunHistoryDrawerProps) {
    const navigate = useNavigate();
    const { styles, cx } = useStyles();
    const [page, setPage] = useState(1);
    // 抽屉不遮挡任务列表，用户可直接切换任务。结果必须与任务和页码绑定，避免读取失败时串记录。
    const [result, setResult] = useState<{ key: string; runs: AutomationRunView[]; total: number }>();
    const [failure, setFailure] = useState<string>();

    // 任务切换时回到第一页：渲染期调整 state（React 推荐写法），不放进 effect。
    const [trackedId, setTrackedId] = useState(automation?.id);
    if (automation?.id !== trackedId) {
        setTrackedId(automation?.id);
        setPage(1);
        setResult(undefined);
        setFailure(undefined);
    }

    const fetchKey = automation ? `${automation.id}:${page}` : '';
    const current = result?.key === fetchKey ? result : undefined;
    const failed = failure === fetchKey;
    const loading = !!automation && !failed && !current;

    // 抽屉自身的台账只按 [automation, page] 拉取，不随列表 store 刷新；订阅 SSE 在本任务有
    // dispatch/settle/changed 事件时自增 refreshTick 触发重拉，避免跑完后仍停在「执行中」。
    const [refreshTick, setRefreshTick] = useState(0);
    useEffect(() => {
        if (!automation) return;
        const id = automation.id;
        return subscribeAutomationEvents(
            (event) => {
                if (event.automationId === id) setRefreshTick((n) => n + 1);
            },
            undefined,
            () => setRefreshTick((n) => n + 1)
        );
    }, [automation]);

    useEffect(() => {
        if (!automation) return;
        let ignore = false;
        void fetchAutomationRunsApi(automation.id, { page, pageSize: PAGE_SIZE })
            .then((res) => {
                if (ignore) return;
                if (res.code !== SUCCESS_CODE || !res.data) {
                    setFailure(fetchKey);
                    return;
                }
                setResult({ key: fetchKey, runs: res.data.runs, total: res.data.total });
                setFailure(undefined);
            })
            .catch(() => {
                if (!ignore) setFailure(fetchKey);
            });
        return () => {
            ignore = true;
        };
    }, [automation, page, fetchKey, refreshTick]);

    const retry = () => {
        setFailure(undefined);
        setRefreshTick((n) => n + 1);
    };
    return (
        <Drawer
            rootClassName={cx('automation-drawer', styles.toString())}
            // 不要遮罩：抽屉下方列表仍可操作，也不会用半透明层盖住页面。
            mask={false}
            title={automation ? `运行历史 · ${automation.title}` : '运行历史'}
            open={!!automation}
            onClose={onClose}
            size="min(640px, 100%)"
        >
            {failed && current && (
                <Alert
                    type="warning"
                    showIcon
                    title="刷新失败，当前显示上次加载的记录"
                    action={
                        <Button size="small" onClick={retry}>
                            重试
                        </Button>
                    }
                />
            )}
            {failed && !current ? (
                <LoadFailure title="运行历史加载失败" retry={retry} />
            ) : loading ? (
                <LoadingState title="正在加载运行记录" />
            ) : current?.runs.length === 0 ? (
                <EmptyState title="暂无运行记录" />
            ) : (
                <>
                    <ul className="automation-history" aria-label="运行记录">
                        {current?.runs.map((run) => {
                            const partial =
                                run.delivery === 'fallback' || (run.delivery === 'system' && run.outcome === 'failed');
                            const outcome = outcomeTag(run.outcome);
                            return (
                                <li key={run.runId}>
                                    <div className="automation-title">
                                        <span>计划时间 {dayjs(run.scheduledAt).format('YYYY-MM-DD HH:mm:ss')}</span>
                                        <Tag color={partial ? 'warning' : outcome.color}>
                                            {partial ? '部分送达' : outcome.text}
                                        </Tag>
                                    </div>
                                    <div className="automation-history-meta">
                                        耗时 {duration(run.startedAt, run.endedAt)}{' '}
                                        {run.delivery
                                            ? ' · ' +
                                              {
                                                  both: '系统已展示，已写入会话',
                                                  system: '系统已展示',
                                                  chat: '已写入会话',
                                                  fallback: '仅写入会话',
                                                  failed: '未送达'
                                              }[run.delivery]
                                            : ' · 步数 ' + (run.steps ?? '—')}
                                    </div>
                                    {run.conversationId && (
                                        <Button
                                            type="link"
                                            size="small"
                                            onClick={() => {
                                                onClose();
                                                void navigate('/chat/' + encodeURIComponent(run.conversationId!));
                                            }}
                                        >
                                            查看结果会话
                                        </Button>
                                    )}
                                    {run.error && <div className="automation-last-error">{run.error}</div>}
                                </li>
                            );
                        })}
                    </ul>
                    <Pagination
                        size="small"
                        simple={{ readOnly: true }}
                        hideOnSinglePage
                        current={page}
                        pageSize={PAGE_SIZE}
                        total={current?.total ?? 0}
                        onChange={(next) => {
                            setFailure(undefined);
                            setPage(next);
                        }}
                        showSizeChanger={false}
                    />
                </>
            )}
        </Drawer>
    );
}
