import { useRequest } from 'ahooks';
import { App, Button, Flex, Listy, Popconfirm, Space, Spin, Typography } from 'antd';
import { CircleAlert, RefreshCw } from 'lucide-react';
import { useRef, useState } from 'react';

import { EmptyState, LoadFailure, LoadingState } from '@/components/ContentState';
import { SUCCESS_CODE } from '@/constant/code';
import { fetchProjectsApi } from '@/services';
import { useProjectStore } from '@/stores';
import type { ProjectMeta } from '@/types/project';

/**
 * 项目回收站（设置页全局模块）：列出软删项目，支持恢复或彻底删除。
 * 软删时会话已复位未分组，故彻底删除默认非级联（不动会话）。
 */
export function RecycleBinPanel() {
    const { message } = App.useApp();
    const { data, loading, refresh, error } = useRequest(async () => {
        const res = await fetchProjectsApi(true);
        if (res.code !== SUCCESS_CODE || !res.data) throw new Error('回收站加载失败');
        return res.data.filter((p) => p.deleted);
    });
    const deleted: ProjectMeta[] = data ?? [];

    const pending = useRef(false);
    const [acting, setActing] = useState<string>();
    // 恢复和彻底删除是互斥操作。读回新列表前不能对同一项目再次执行操作。
    const apply = async (id: string, action: 'restore' | 'delete') => {
        if (pending.current || loading || error) return;
        pending.current = true;
        setActing(id);
        try {
            const store = useProjectStore.getState();
            const ok = action === 'restore' ? await store.restoreProject(id) : await store.hardDeleteProject(id, false);
            if (ok) message.success(action === 'restore' ? '项目已恢复' : '项目已彻底删除');
            refresh();
        } finally {
            setActing(undefined);
            pending.current = false;
        }
    };
    if (error) return <LoadFailure title="项目回收站加载失败" retry={refresh} loading={loading} />;
    if (!data) return <LoadingState />;
    const busy = !!acting || loading;

    return (
        <div>
            <div className="settings-page-toolbar">
                <span className="settings-page-hint">
                    恢复项目会保留项目指令与记忆。已移至未分组的会话不会自动移回。
                </span>
                <Button size="small" icon={<RefreshCw />} disabled={busy} onClick={refresh}>
                    刷新
                </Button>
            </div>
            <Spin spinning={busy}>
                {deleted.length === 0 ? (
                    <EmptyState title="回收站为空" />
                ) : (
                    <Listy
                        className="settings-page-recycle-list"
                        items={deleted}
                        rowKey="id"
                        rowHoverable={false}
                        styles={{ item: { paddingInline: 0 } }}
                        itemRender={(p) => (
                            <Flex justify="space-between" align="center" gap="small" wrap>
                                <div style={{ flex: '1 1 180px', minWidth: 0, overflowWrap: 'anywhere' }}>
                                    <div>{p.name}</div>
                                    <Typography.Text type="secondary">
                                        {p.roots?.length ? `${p.roots.length} 个工作目录` : '无工作目录'}
                                    </Typography.Text>
                                </div>
                                <Space size="small" style={{ flexShrink: 0 }}>
                                    <Button type="link" disabled={busy} onClick={() => apply(p.id, 'restore')}>
                                        恢复
                                    </Button>
                                    <Popconfirm
                                        icon={<CircleAlert />}
                                        title="彻底删除该项目？"
                                        description="将连同项目指令与项目记忆一并永久删除，不可恢复。其会话已在删除时移到未分组、不受影响。"
                                        okText="彻底删除"
                                        okButtonProps={{ danger: true }}
                                        disabled={busy}
                                        onConfirm={() => apply(p.id, 'delete')}
                                    >
                                        <Button disabled={busy} type="link" danger>
                                            彻底删除
                                        </Button>
                                    </Popconfirm>
                                </Space>
                            </Flex>
                        )}
                    />
                )}
            </Spin>
        </div>
    );
}

export default RecycleBinPanel;
