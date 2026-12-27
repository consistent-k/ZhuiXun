import { useRequest } from 'ahooks';
import { Alert, App, Button, Popconfirm, Switch, Table, Tag } from 'antd';
import type { ColumnsType } from 'antd/es/table';
import { CircleAlert, RefreshCw, ShieldCheck } from 'lucide-react';

import { EmptyState, LoadFailure, LoadingState } from '@/components/ContentState';
import { SUCCESS_CODE } from '@/constant/code';
import { fetchHookAuditApi, fetchHooksApi, updateHooksTrustApi } from '@/services';
import type { HookAuditEntry, HooksStatus } from '@/types/hooks';
import dayjs from '@/utils/dayjs';

import useStyles from './styles';

const STATUS_META: Record<HooksStatus, { label: string; color: string }> = {
    absent: { label: '未配置', color: 'default' },
    error: { label: '解析错误', color: 'error' },
    untrusted: { label: '待信任', color: 'warning' },
    disabled: { label: '已停用', color: 'default' },
    active: { label: '已启用', color: 'success' }
};

const DECISION_COLOR: Record<string, string> = { deny: 'error', ask: 'warning', allow: 'success', error: 'error' };

const columns: ColumnsType<HookAuditEntry> = [
    {
        title: '时间',
        dataIndex: 'ts',
        width: 160,
        render: (ts: string) => dayjs(ts).format('MM-DD HH:mm:ss')
    },
    {
        title: '事件',
        dataIndex: 'event',
        width: 120,
        render: (event: string, row) => (
            <span>
                {event}
                {row.toolName ? ` · ${row.toolName}` : ''}
            </span>
        )
    },
    { title: '命令', dataIndex: 'command', render: (cmd: string) => <code className="hooks-panel-code">{cmd}</code> },
    {
        title: '结果',
        key: 'result',
        width: 150,
        render: (_: unknown, row) => (
            <span>
                <Tag color={DECISION_COLOR[row.decision]}>{row.decision}</Tag>
                <span className="hooks-panel-meta">
                    {row.timedOut ? '超时' : `退出 ${row.exitCode ?? '-'}`} · {row.durationMs}ms
                </span>
            </span>
        )
    }
];

/**
 * 设置页「Hooks」：hooks.json 仅手工编辑，这里只读展示配置与状态、信任当前 hash、切换总开关，并列出最近执行记录。
 */
export function HooksPanel() {
    const { styles, cx } = useStyles();
    const { message } = App.useApp();

    const {
        data: view,
        error,
        loading,
        mutate,
        refresh
    } = useRequest(async () => {
        const res = await fetchHooksApi();
        if (res.code !== SUCCESS_CODE || !res.data) throw new Error('Hooks 配置加载失败');
        return res.data;
    });
    const {
        data: audit,
        refresh: refreshAudit,
        error: auditError,
        loading: auditLoading
    } = useRequest(async () => {
        const res = await fetchHookAuditApi(50);
        if (res.code !== SUCCESS_CODE || !res.data) throw new Error('执行记录加载失败');
        return res.data;
    });

    const { run: update, loading: saving } = useRequest(
        async (patch: { hash: string } | { enabled: boolean }) => {
            const res = await updateHooksTrustApi(patch);
            if (res.code !== SUCCESS_CODE || !res.data) {
                // 文件变化或连接中断后重新读取，不再对旧内容显示信任入口。
                refresh();
                return;
            }
            mutate(res.data);
            message.success('hash' in patch ? '已信任当前配置' : res.data.enabled ? '已开启 Hooks' : '已关闭 Hooks');
        },
        { manual: true }
    );

    const status = view ? STATUS_META[view.status] : undefined;
    const canTrust = !!view?.hash && !view.trusted && view.status === 'untrusted';

    return (
        <div className={cx('hooks-panel', styles.toString())}>
            {error ? (
                <LoadFailure title="Hooks 配置加载失败" retry={refresh} loading={loading} />
            ) : !view ? (
                <LoadingState />
            ) : (
                <>
                    <div className="hooks-panel-row">
                        <div>
                            <div className="hooks-panel-title">
                                Hooks {status && <Tag color={status.color}>{status.label}</Tag>}
                            </div>
                            <div className="hooks-panel-hint">
                                在工具调用前后、回答结束时以本机 shell
                                执行命令（如格式化、lint、通知）。配置文件仅可手工编辑，内容变化后需重新信任才会执行。
                            </div>
                        </div>
                        <Switch
                            aria-label="启用 Hooks"
                            checked={view.enabled}
                            onChange={(enabled) => update({ enabled })}
                            disabled={loading || saving}
                        />
                    </div>

                    <div className="hooks-panel-path">
                        配置文件：<code className="hooks-panel-code">{view?.path ?? '-'}</code>
                        <Button
                            type="text"
                            size="small"
                            disabled={saving || loading}
                            icon={<RefreshCw />}
                            onClick={() => {
                                refresh();
                                refreshAudit();
                            }}
                        >
                            刷新
                        </Button>
                    </div>

                    {view?.error && <Alert className="hooks-panel-alert" type="error" showIcon title={view.error} />}
                    {view?.status === 'untrusted' && (
                        <Alert
                            className="hooks-panel-alert"
                            type="warning"
                            showIcon
                            title="配置未被信任，当前不会执行任何 hook"
                            description="请先审阅下方完整内容，确认每条命令都是你预期的，再点「信任当前配置」。"
                        />
                    )}

                    {view?.content !== undefined ? (
                        <>
                            <div className="hooks-panel-section">
                                配置内容
                                {view.counts && (
                                    <span className="hooks-panel-meta">
                                        PreToolUse {view.counts.PreToolUse} · PostToolUse {view.counts.PostToolUse} ·
                                        Stop {view.counts.Stop}
                                    </span>
                                )}
                            </div>
                            <pre className="hooks-panel-content">{view.content}</pre>
                            {canTrust && (
                                <Popconfirm
                                    icon={<CircleAlert />}
                                    title="信任当前配置？"
                                    description="hook 将以本机 shell 执行任意命令，并能读到工具入参与产出。"
                                    okText="信任"
                                    cancelText="取消"
                                    key={view.hash}
                                    disabled={saving || loading}
                                    onConfirm={() => {
                                        if (view.hash) update({ hash: view.hash });
                                    }}
                                >
                                    <Button
                                        disabled={loading || saving}
                                        size="small"
                                        type="primary"
                                        icon={<ShieldCheck />}
                                    >
                                        信任当前配置
                                    </Button>
                                </Popconfirm>
                            )}
                        </>
                    ) : (
                        view?.status === 'absent' && <EmptyState title="尚未创建 hooks.json" />
                    )}
                </>
            )}
            <div className="hooks-panel-section">最近执行记录</div>
            {auditError ? (
                <LoadFailure title="执行记录加载失败" retry={refreshAudit} loading={auditLoading} />
            ) : !audit ? (
                <LoadingState />
            ) : (
                <Table
                    size="small"
                    loading={auditLoading}
                    scroll={{ x: 660 }}
                    rowKey={(row) => `${row.ts}-${row.command}-${row.event}`}
                    columns={columns}
                    dataSource={audit ?? []}
                    pagination={false}
                    locale={{ emptyText: <EmptyState title="暂无执行记录" /> }}
                />
            )}
        </div>
    );
}

export default HooksPanel;
