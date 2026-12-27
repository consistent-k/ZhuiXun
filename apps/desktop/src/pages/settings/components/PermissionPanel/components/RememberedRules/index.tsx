import { useRequest } from 'ahooks';
import { App, Button, Popconfirm, Spin, Switch, Tag } from 'antd';
import { CircleAlert, Trash2 } from 'lucide-react';

import { EmptyState, LoadFailure, LoadingState } from '@/components/ContentState';
import { SUCCESS_CODE } from '@/constant/code';
import { deletePermissionApi, fetchPermissionsApi, setAutoApprovalApi } from '@/services';
import dayjs from '@/utils/dayjs';

import useStyles from './styles';

/** 「已记住的授权」：Bash 免确认的自动放行总开关与已记住的永久命令头 / 写入目录规则。 */
export function RememberedRules() {
    const { styles, cx } = useStyles();
    const { message } = App.useApp();

    // 读取失败时不猜测授权状态，写入确认后再显示新值。
    const { data, loading, mutate, refresh, error } = useRequest(async () => {
        const res = await fetchPermissionsApi();
        if (res.code !== SUCCESS_CODE || !res.data) throw new Error('授权加载失败');
        return res.data;
    });

    const { run: change, loading: saving } = useRequest(
        async (action: { enabled: boolean } | { id: string }) => {
            if ('enabled' in action) {
                const res = await setAutoApprovalApi(action.enabled);
                if (res.code !== SUCCESS_CODE || !res.data) {
                    refresh();
                    return;
                }
                mutate(res.data);
                message.success(res.data.autoApprovalEnabled ? '已开启自动放行' : '已关闭自动放行');
            } else {
                const res = await deletePermissionApi(action.id);
                if (res.code === SUCCESS_CODE) message.success('已删除规则');
                refresh();
            }
        },
        { manual: true }
    );
    if (error) return <LoadFailure title="已记住的授权加载失败" retry={refresh} loading={loading} />;
    if (!data) return <LoadingState />;
    const enabled = data.autoApprovalEnabled;
    const bashRules = data.bash.allow;
    const writeRules = data.write.allow;

    return (
        <Spin spinning={loading || saving} className={cx('remembered-rules', styles.toString())}>
            <div className="remembered-rules-row">
                <div>
                    <div className="remembered-rules-title">自动放行</div>
                    <div className="remembered-rules-hint">
                        开启后，已记住的命令和写入目录可自动放行。关闭后保留记录，策略规则和项目信任仍独立生效。
                    </div>
                </div>
                <Switch
                    aria-label="自动放行"
                    disabled={loading || saving}
                    checked={enabled}
                    onChange={(value) => change({ enabled: value })}
                />
            </div>

            <div className="remembered-rules-list-header">
                已记住的命令（{bashRules.length}）
                <span className="remembered-rules-hint">
                    匹配按命令头前缀；含 && / | / 重定向的复合命令与高危命令（rm / sudo 等）不会被记住。
                </span>
            </div>

            {bashRules.length === 0 ? (
                <EmptyState title="暂无已记住的命令" />
            ) : (
                <div className="remembered-rules-list">
                    {bashRules.map((rule) => (
                        <div key={rule.id} className="remembered-rules-item">
                            <div className="remembered-rules-item-main">
                                <code className="remembered-rules-item-head">{rule.head}</code>
                                <Tag className="remembered-rules-item-tag">命令头前缀</Tag>
                            </div>
                            <div className="remembered-rules-item-meta">
                                <span className="remembered-rules-item-time">
                                    {dayjs(rule.createdAt).format('YYYY-MM-DD HH:mm:ss')}
                                </span>
                                <Popconfirm
                                    icon={<CircleAlert />}
                                    title="删除此规则？"
                                    description="删除后不再依据此记录自动放行"
                                    onConfirm={() => change({ id: rule.id })}
                                    okText="删除"
                                    cancelText="取消"
                                    okButtonProps={{ danger: true }}
                                >
                                    <Button
                                        disabled={loading || saving}
                                        type="text"
                                        size="small"
                                        danger
                                        icon={<Trash2 />}
                                    >
                                        删除
                                    </Button>
                                </Popconfirm>
                            </div>
                        </div>
                    ))}
                </div>
            )}

            <div className="remembered-rules-list-header">
                已记住的写入目录（{writeRules.length}）
                <span className="remembered-rules-hint">
                    写入目标落在该目录或其子目录内时免确认；系统目录与应用配置目录不会被记住。
                </span>
            </div>

            {writeRules.length === 0 ? (
                <EmptyState title="暂无已记住的写入目录" />
            ) : (
                <div className="remembered-rules-list">
                    {writeRules.map((rule) => (
                        <div key={rule.id} className="remembered-rules-item">
                            <div className="remembered-rules-item-main">
                                <code className="remembered-rules-item-head">{rule.dir}</code>
                                <Tag className="remembered-rules-item-tag">目录前缀</Tag>
                            </div>
                            <div className="remembered-rules-item-meta">
                                <span className="remembered-rules-item-time">
                                    {dayjs(rule.createdAt).format('YYYY-MM-DD HH:mm:ss')}
                                </span>
                                <Popconfirm
                                    icon={<CircleAlert />}
                                    title="删除此规则？"
                                    description="删除后不再依据此记录自动放行"
                                    onConfirm={() => change({ id: rule.id })}
                                    okText="删除"
                                    cancelText="取消"
                                    okButtonProps={{ danger: true }}
                                >
                                    <Button
                                        disabled={loading || saving}
                                        type="text"
                                        size="small"
                                        danger
                                        icon={<Trash2 />}
                                    >
                                        删除
                                    </Button>
                                </Popconfirm>
                            </div>
                        </div>
                    ))}
                </div>
            )}
        </Spin>
    );
}

export default RememberedRules;
