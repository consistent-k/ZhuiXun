import { ArrowLeftOutlined, RightOutlined } from '@ant-design/icons';
import type { AgentRun } from '@zhuixun/shared';
import { useRequest } from 'ahooks';
import { App, Button, Drawer, Space, Tag } from 'antd';
import { useState } from 'react';
import { useNavigate } from 'react-router';

import { EmptyState, LoadFailure, LoadingState } from '@/components/ContentState';
import { SUCCESS_CODE } from '@/constant/code';
import { cancelRun, fetchRuns } from '@/services/delegation';
import { hasComposerDraft, useComposerDraftStore } from '@/stores/composerDraftStore';
import dayjs from '@/utils/dayjs';
const states = {
    queued: '排队中',
    proposed: '待审批',
    applying: '写入校验中',
    denied: '已拒绝',
    conflict: '版本冲突',
    running: '执行中',
    canceled: '已取消',
    completed: '已返回',
    failed: '未完成',
    interrupted: '已中断'
};
function usage(r: AgentRun) {
    return [
        r.steps + ' 步',
        r.tokens == null ? '用量未知' : r.tokens.toLocaleString('zh-CN') + ' Token',
        r.cost ? r.cost.currency + ' ' + Number(r.cost.amount.toPrecision(5)) : '费用未知'
    ].join(' · ');
}
export function Runs({ back }: { back: () => void }) {
    const { message } = App.useApp();
    const navigate = useNavigate();
    const [id, select] = useState<string>();
    const { data, error, refresh, loading } = useRequest(
        async () => {
            const r = await fetchRuns();
            if (r.code !== SUCCESS_CODE || !r.data) throw Error();
            return r.data;
        },
        { pollingInterval: 2500, pollingWhenHidden: false }
    );
    const run = data?.find((r) => r.id === id);
    const retry = (row: AgentRun) => {
        const session = row.sessionId;
        if (!session) return;
        const store = useComposerDraftStore.getState();
        if (hasComposerDraft(store.drafts[session])) {
            message.warning('原会话有未发送的草稿，请先处理');
            return;
        }
        store.update(session, (draft) => ({
            ...draft,
            text: [
                '请先核对会话中的原始要求及已完成的工作，只重试未完成的子任务。',
                row.description,
                'Task 参数 ' +
                    JSON.stringify({
                        subagent_type: row.role,
                        retryOf: row.id,
                        taskId: row.taskId,
                        criteria: row.criteria
                    })
            ].join('\n')
        }));
        navigate('/chat/' + encodeURIComponent(session));
    };
    return (
        <>
            <header>
                <div className="agent-head">
                    <Button type="text" icon={<ArrowLeftOutlined />} onClick={back} aria-label="返回智能体" />
                    <h2>执行记录</h2>
                </div>
                <span className="agent-note">保留最近 100 条已结束记录</span>
            </header>
            {error ? (
                <LoadFailure title="记录同步失败" retry={refresh} />
            ) : !data && loading ? (
                <LoadingState />
            ) : !data?.length ? (
                <EmptyState title="还没有执行记录" hint="主助手委派子任务后，进度和结果会显示在这里。" />
            ) : (
                data.map((r) => (
                    <button key={r.id} className="agent-row" onClick={() => select(r.id)}>
                        <div className="agent-row-text">
                            {r.description}
                            <div className="agent-note">
                                {r.name} · {r.model} · {dayjs(r.createdAt).format('MM-DD HH:mm')}
                            </div>
                        </div>
                        <span className="agent-note">{usage(r)}</span>
                        <Tag>{states[r.state]}</Tag>
                        <RightOutlined />
                    </button>
                ))
            )}
            <Drawer
                getContainer={false}
                open={!!run}
                title={run?.description}
                onClose={() => select(undefined)}
                size="min(378px, 100%)"
            >
                {run && (
                    <Space orientation="vertical" size={16} style={{ width: '100%' }}>
                        <div>
                            {run.name} · {run.model} · {states[run.state]}
                        </div>
                        <div>
                            {run.automation ? '定时任务' : '会话委派'} · 第 {run.attempt} 次尝试 ·{' '}
                            {run.endedAt
                                ? Math.max(0, (run.endedAt - run.createdAt) / 1000).toFixed(1) + ' 秒'
                                : dayjs(run.createdAt).format('HH:mm:ss') + ' 开始'}
                        </div>
                        <div>{usage(run)}</div>
                        {run.taskId && <div>关联任务 #{run.taskId}</div>}
                        {run.acceptance && <div>验收依据 · {run.acceptance}</div>}
                        {run.criteria && <div>验收要求 · {run.criteria}</div>}
                        {run.tools.length > 0 && (
                            <div style={{ overflowWrap: 'anywhere' }}>工具调用 · {run.tools.join(' → ')}</div>
                        )}
                        <div style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>
                            {run.error || run.result}
                        </div>
                        {run.state === 'queued' || run.state === 'running' ? (
                            <Button
                                danger
                                onClick={async () => {
                                    await cancelRun(run.id);
                                    refresh();
                                }}
                            >
                                取消子任务
                            </Button>
                        ) : (
                            run.canRetry && <Button onClick={() => retry(run)}>回到原会话准备重试</Button>
                        )}
                    </Space>
                )}
            </Drawer>
        </>
    );
}
