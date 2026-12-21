import { ScheduleOutlined, PlusOutlined } from '@ant-design/icons';
import { Alert, App, Button, Segmented } from 'antd';
import { useEffect, useRef, useState } from 'react';
import { useSearchParams } from 'react-router';

import { EmptyState, LoadFailure, LoadingState } from '@/components/ContentState';
import PageHeader from '@/components/PageHeader';
import { usePendingKeys } from '@/hooks/usePendingKeys';
import { useAutomationStore } from '@/stores';
import type { AutomationFilter, AutomationSchedule, AutomationView } from '@/types/automation';

import AutomationEditModal from './components/AutomationEditModal';
import AutomationTable from './components/AutomationTable';
import ExecutionList from './components/ExecutionList';
import RunHistoryDrawer from './components/RunHistoryDrawer';
import useStyles from './styles';

const FILTER_OPTIONS: { value: AutomationFilter; label: string }[] = [
    { value: 'all', label: '全部' },
    { value: 'enabled', label: '已启用' },
    { value: 'inactive', label: '已停用' }
];

const AutomationsPage = () => {
    const [params, setParams] = useSearchParams();
    const tab =
        params.get('tab') === 'automation' ? 'automation' : params.get('tab') === 'history' ? 'history' : 'tasks';
    const { styles, cx } = useStyles();
    const { message } = App.useApp();
    const {
        automations,
        filter,
        loading,
        loadFailed,
        refresh,
        setFilter,
        create,
        update,
        remove,
        setEnabled,
        runNow,
        subscribe,
        clearUnseen
    } = useAutomationStore();

    const submitting = useRef(false);
    const { pending, run } = usePendingKeys();
    const [saving, setSaving] = useState(false);
    const [editOpen, setEditOpen] = useState(false);
    const [editing, setEditing] = useState<AutomationView | null>(null);
    const [historyTarget, setHistoryTarget] = useState<AutomationView | null>(null);

    // 首次加载 + 挂 SSE：事件到达就地重拉；打开本页即清掉侧栏未读角标
    useEffect(() => {
        void refresh().catch(() => undefined);
        clearUnseen();
        const unsubscribe = subscribe();
        return unsubscribe;
    }, [refresh, subscribe, clearUnseen]);

    const openCreate = () => {
        setEditing(null);
        setEditOpen(true);
    };
    const openEdit = (row: AutomationView) => {
        setEditing(row);
        setEditOpen(true);
    };

    const handleSubmit = async (values: {
        title: string;
        prompt: string;
        schedule: AutomationSchedule;
        enabled: boolean;
    }) => {
        // 连续点击或回车可能在按钮进入 loading 之前重复提交，创建接口会生成多条任务。
        if (submitting.current) return;
        submitting.current = true;
        setSaving(true);
        try {
            const ok = editing ? await update(editing.id, values) : await create(values);
            if (ok) {
                message.success(editing ? '已保存' : '已创建');
                setEditOpen(false);
            }
        } catch {
            message.error('未能确认保存结果，请先核对任务列表');
        } finally {
            submitting.current = false;
            setSaving(false);
        }
    };

    const handleRun = async (row: AutomationView) => {
        const runId = await runNow(row.id);
        if (runId) message.success('已触发一次运行');
    };

    const handleDelete = async (row: AutomationView) => {
        if (!(await remove(row.id))) return;
        message.success('已删除');
    };

    return (
        <div className={cx('automations-page', styles.toString())}>
            <PageHeader className="automations-header">
                <Segmented
                    aria-label="任务中心"
                    value={tab}
                    options={[
                        { value: 'tasks', label: '任务列表' },
                        { value: 'automation', label: '自动化' },
                        { value: 'history', label: '执行历史' }
                    ]}
                    onChange={(value) => {
                        setHistoryTarget(null);
                        setParams({ tab: value }, { replace: true });
                    }}
                />
            </PageHeader>
            <div className="automations-content">
                {tab !== 'automation' ? (
                    <ExecutionList key={tab} history={tab === 'history'} />
                ) : (
                    <div className="automations-scroll">
                        <div className="automations-toolbar">
                            <Segmented
                                aria-label="任务状态"
                                options={FILTER_OPTIONS}
                                value={filter}
                                onChange={(v) => void setFilter(v as AutomationFilter)}
                            />
                            <Button
                                type="primary"
                                icon={<PlusOutlined />}

                                onClick={openCreate}
                            >
                                新建自动化
                            </Button>
                        </div>

                        {loadFailed && automations.length > 0 && (
                            <Alert
                                type="warning"
                                showIcon
                                title="刷新失败，当前显示上次加载的任务"
                                action={
                                    <Button
                                        size="small"
                                        loading={loading}
                                        onClick={() => void refresh().catch(() => undefined)}
                                    >
                                        重试
                                    </Button>
                                }
                            />
                        )}
                        {!automations.length && loadFailed ? (
                            <LoadFailure
                                title="自动化任务加载失败"
                                retry={() => void refresh().catch(() => undefined)}
                                loading={loading}
                            />
                        ) : !automations.length && loading ? (
                            <LoadingState title="正在加载任务" />
                        ) : !automations.length ? (
                            <EmptyState
                                icon={<ScheduleOutlined />}
                                title={filter === 'all' ? '还没有自动化任务' : '没有符合筛选条件的任务'}
                                hint={filter === 'all' ? '设定时间和指令，让追寻定期整理周报或汇总待办。' : undefined}
                            >
                                {filter !== 'all' && (
                                    <Button size="small" onClick={() => void setFilter('all')}>
                                        查看全部任务
                                    </Button>
                                )}
                            </EmptyState>
                        ) : (
                            <AutomationTable
                                data={automations}
                                pending={pending}
                                loading={loading}
                                onToggle={(row, enabled) => void run(row.id, () => setEnabled(row.id, enabled))}
                                onRun={(row) => void run(row.id, () => handleRun(row))}
                                onEdit={openEdit}
                                onDelete={(row) => void handleDelete(row)}
                                onHistory={setHistoryTarget}
                            />
                        )}
                    </div>
                )}

                {/* 运行历史抽屉渲染在此容器内（getContainer={false}），从表头下方展开：
                    PageHeader 是窗口拖拽区(-webkit-app-region: drag)，抽屉若从视口顶部展开，
                    其头部关闭按钮会落进拖拽带、点击被吞，无法关闭。 */}
                <RunHistoryDrawer automation={historyTarget} onClose={() => setHistoryTarget(null)} />
            </div>

            <AutomationEditModal
                open={editOpen}
                saving={saving}
                editing={editing}
                onCancel={() => {
                    if (!submitting.current) setEditOpen(false);
                }}
                onSubmit={(values) => void handleSubmit(values)}
            />
        </div>
    );
};

export default AutomationsPage;
