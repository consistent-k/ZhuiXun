import type { GoalView, GoalDetail, WorkspaceFileReference } from '@zhuixun/shared';
import { Alert, Button, Drawer, Input, Popconfirm, Space, Tag } from 'antd';
import { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router';

import { SUCCESS_CODE } from '@/constant/code';
import { FileTurnContext, StandalonePreview } from '@/pages/home/components/WorkspacePanel/file-reference';
import { FilePreview } from '@/pages/home/components/WorkspacePanel/FilePreview';
import useStyles from '@/pages/home/components/WorkspacePanel/styles';
import { useFileDownload } from '@/pages/home/components/WorkspacePanel/useFileDownload';
import { decideDelivery } from '@/services/task-center';
import dayjs from '@/utils/dayjs';

import { deliveryLabel } from '../center';

function DeliveryFiles({ id, files }: { id: string; files: WorkspaceFileReference[] }) {
    const [preview, setPreview] = useState<WorkspaceFileReference>();
    const { download, downloading } = useFileDownload(id);
    const task = useRef<AbortController | null>(null);
    const [batch, setBatch] = useState(false);
    const { styles, cx } = useStyles();
    useEffect(() => () => task.current?.abort(), []);
    const downloadAll = async () => {
        if (task.current) return;
        const controller = new AbortController();
        task.current = controller;
        setBatch(true);
        try {
            // 顺序申请独立下载凭据，拒绝或出错立即停止，不能凭首个文件的确认下载其他文件。
            for (const file of files) if (controller.signal.aborted || !(await download(file))) break;
        } finally {
            task.current = null;
            if (!controller.signal.aborted) setBatch(false);
        }
    };
    return (
        <section>
            <h4>本次交付 · {files.length} 份文件</h4>
            {files.map((file, i) => (
                <div key={i}>
                    <p>{file.name}</p>
                    <Space>
                        <Button size="small" onClick={() => setPreview(file)}>
                            预览
                        </Button>
                        <Button size="small" onClick={() => void download(file)} disabled={downloading || batch}>
                            下载
                        </Button>
                    </Space>
                </div>
            ))}
            {files.length > 1 && (
                <Popconfirm
                    title="依次下载全部交付文件？"
                    description="每份文件将分别检查权限。取消确认或遇到错误时停止。"
                    onConfirm={downloadAll}
                >
                    <Button disabled={downloading || batch} loading={batch}>
                        全部下载
                    </Button>
                </Popconfirm>
            )}
            <Drawer open={!!preview} title="交付预览" size="large" onClose={() => setPreview(undefined)}>
                {preview && (
                    <div className={cx(styles.toString(), 'chat-workspace')} style={{ height: '100%' }}>
                        <Alert.ErrorBoundary>
                            <StandalonePreview.Provider value>
                                <FileTurnContext.Provider value={preview.turnId}>
                                    <FilePreview
                                        id={id}
                                        tab={{
                                            id:
                                                'delivery:' +
                                                preview.turnId +
                                                ':' +
                                                (preview.kind === 'workspace' ? preview.path : preview.attachmentId),
                                            reference: preview
                                        }}
                                        changed=""
                                    />
                                </FileTurnContext.Provider>
                            </StandalonePreview.Provider>
                        </Alert.ErrorBoundary>
                    </div>
                )}
            </Drawer>
        </section>
    );
}

export function Delivery({
    goal,
    group,
    data,
    act,
    refresh
}: {
    goal: GoalView;
    group: GoalView[];
    data: GoalDetail;
    act: (fn: () => Promise<{ code: number }>) => Promise<void>;
    refresh: () => void;
}) {
    const navigate = useNavigate();
    const [feedback, setFeedback] = useState('');
    const check = data.delivery;
    const files = [...data.work].reverse().find((w) => w.artifacts.length)?.artifacts;
    const go = (g: GoalView) =>
        navigate(
            '/automations?tab=' + (g.resolution ? 'history' : 'tasks') + '&task=' + encodeURIComponent(g.executionId!)
        );
    const submit = (action: 'accept' | 'revise') =>
        act(async () => {
            const result = await decideDelivery(goal.executionId!, {
                action,
                evidence: check!.evidence,
                revision: goal.revision ?? 0,
                feedback: feedback.trim()
            });
            if (result.code === SUCCESS_CODE && result.data && action === 'revise') void go(result.data);
            else refresh();
            return result;
        });
    return (
        <>
            {goal.decision && check && check.evidence !== goal.decision.evidence && (
                <Alert
                    showIcon
                    type="warning"
                    title="文件已变化或无法访问"
                    description="验收记录仅对应当时核对的文件。下方预览和下载使用当前位置的文件。"
                />
            )}
            {!!files?.length && <DeliveryFiles id={goal.sessionId} files={files} />}
            {goal.resolution && goal.resolution !== 'stopped' && !goal.inFlight && check && !goal.decision && (
                <section>
                    <h4>
                        人工验收 <Tag>{deliveryLabel(goal) ?? '执行未完成'}</Tag>
                    </h4>
                    {check.issue && <Alert type="warning" title={check.issue} showIcon />}
                    <p>{goal.rounds?.at(-1)?.summary || '请根据原会话和交付文件核对结果'}</p>
                    <Input.TextArea
                        placeholder="验收说明，要求重新交付时请填写修改意见"
                        rows={3}
                        value={feedback}
                        maxLength={2000}
                        onChange={(e) => setFeedback(e.target.value)}
                    />
                    <Space wrap>
                        <Popconfirm title="确认已核对本次交付和验收标准？" onConfirm={() => submit('accept')}>
                            <Button type="primary" disabled={!!check.issue || goal.resolution !== 'completed'}>
                                验收通过
                            </Button>
                        </Popconfirm>
                        <Popconfirm
                            title="提交修改意见并启动新一轮执行？"
                            description={
                                '在原会话按原预算重新计费，最多 ' + goal.maxRounds + ' 轮。已执行的操作不会撤销。'
                            }
                            onConfirm={() => submit('revise')}
                        >
                            <Button disabled={!feedback.trim()}>要求重新交付</Button>
                        </Popconfirm>
                        <Button type="link" onClick={refresh}>
                            重新核对
                        </Button>
                    </Space>
                </section>
            )}
            {group.some((g) => g.decision) && (
                <section>
                    <h4>交付与验收记录</h4>
                    {goal.decision && (
                        <Button type="link" size="small" onClick={refresh}>
                            核对当前位置
                        </Button>
                    )}
                    {group.map((g, i) => (
                        <div key={g.executionId}>
                            <small>
                                第 {i + 1} 次 · {deliveryLabel(g) ?? (g.resolution ? '执行未完成' : '执行中')} ·{' '}
                                {dayjs(g.decision?.at ?? g.createdAt).format('YYYY-MM-DD HH:mm')}
                            </small>
                            {!!g.decision?.files.length && <p>{g.decision.files.join('、')}</p>}
                            {g.decision?.feedback && <p>{g.decision.feedback}</p>}
                            {g.decision && (
                                <small title={g.decision.evidence}>
                                    文件核对标识 · {g.decision.evidence.slice(0, 12)}
                                </small>
                            )}
                            {g.executionId !== goal.executionId && (
                                <Button type="link" size="small" onClick={() => void go(g)}>
                                    查看执行详情
                                </Button>
                            )}
                        </div>
                    ))}
                </section>
            )}
        </>
    );
}
