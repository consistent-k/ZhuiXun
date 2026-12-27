import type { GoalArmRequest, GoalView } from '@zhuixun/shared';
import { useRequest } from 'ahooks';
import { App, Button, Drawer, Input, Popconfirm, Segmented, Space, Tag, Typography } from 'antd';
import { ChevronRight, CircleAlert, CircleCheck, Clock, Plus } from 'lucide-react';
import { useRef, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router';

import { EmptyState, LoadingState, LoadFailure } from '@/components/ContentState';
import PageSearch from '@/components/PageTabs/PageSearch';
import { SUCCESS_CODE } from '@/constant/code';
import { runAutomationApi } from '@/services/automation';
import { cancelRun } from '@/services/delegation';
import { getCenter, getDetail, controlGoal, cancelJob } from '@/services/task-center';
import dayjs from '@/utils/dayjs';

import { displayLabels, displayState, matchesTask, rows, finished, usage, type Row } from '../center';
import useStyles from '../styles';

import { Delivery } from './Delivery';
import GoalEditor from './GoalEditor';
const date = (value: number) => (value ? dayjs(value).format('MM-DD HH:mm') : '时间未知');
const statusColors: Partial<Record<keyof typeof displayLabels, string>> = {
    running: 'processing',
    failed: 'error',
    waiting: 'warning',
    pendingReview: 'warning',
    accept: 'success',
    revise: 'processing'
};
const polling = { pollingInterval: 4000, pollingWhenHidden: false, pollingErrorRetryCount: 2 };
function Evidence({
    goal,
    act,
    group
}: {
    group: GoalView[];
    goal: GoalView;
    act: (f: () => Promise<{ code: number }>) => Promise<void>;
}) {
    const { data, error, refresh } = useRequest(
        async () => {
            const r = await getDetail(goal.executionId);
            if (r.code !== SUCCESS_CODE || !r.data) throw Error();
            return r.data;
        },
        goal.resolution && !goal.inFlight ? {} : polling
    );
    if (error) return <LoadFailure title="任务详情加载失败" retry={refresh} />;
    if (!data) return <LoadingState />;
    return (
        <>
            {!!data.tasks.length && (
                <section>
                    <h4>任务清单</h4>
                    {data.tasks.map((t) => (
                        <p key={t.id}>
                            {t.status === 'completed' ? <CircleCheck /> : <Clock />} {t.subject}
                        </p>
                    ))}
                </section>
            )}
            {!!data.runs.length && (
                <section>
                    <h4>协作记录</h4>
                    {data.runs.map((r) => (
                        <div key={r.id}>
                            <p>
                                {r.name} · {r.description}
                            </p>
                            <small>{r.error ?? r.acceptance ?? r.result ?? '等待结果'}</small>
                            {!goal.resolution && ['running', 'queued'].includes(r.state) && (
                                <Button size="small" onClick={() => void act(() => cancelRun(r.id))}>
                                    停止子任务
                                </Button>
                            )}
                        </div>
                    ))}
                </section>
            )}
            <Delivery goal={goal} group={group} data={data} act={act} refresh={refresh} />
            {data.work.some((w) => w.sources.length) && (
                <section>
                    <h4>参考来源</h4>
                    {data.work.map((w) => (
                        <div key={w.turnId}>
                            {w.sources.map((x) => (
                                <p key={x.id}>
                                    {x.name}
                                    {x.url ? ' · ' + x.url : ''}
                                </p>
                            ))}
                        </div>
                    ))}
                    <small>在原会话中打开来源</small>
                </section>
            )}
        </>
    );
}
type Draft = Omit<GoalArmRequest, 'sessionId'>;
function Detail({
    row,
    refresh,
    copy,
    group
}: {
    group: GoalView[];
    row: Row;
    refresh: () => void;
    copy: (draft: Draft) => void;
}) {
    const { message } = App.useApp();
    const navigate = useNavigate();
    const g = row.goal;
    const [edit, setEdit] = useState<{ original: string; text: string }>();
    const saved = g?.instruction ?? '';
    const instruction = edit?.text ?? saved;
    const changedElsewhere = edit && edit.original !== saved && edit.text.trim() !== saved;
    const lock = useRef(false);
    const [busy, setBusy] = useState(false);
    const act = async (fn: () => Promise<{ code: number }>) => {
        if (lock.current) return;
        lock.current = true;
        setBusy(true);
        try {
            const r = await fn();
            if (r.code === SUCCESS_CODE) message.success('操作已提交');
        } catch {
            message.error('未能确认操作结果，请刷新后核对');
        } finally {
            refresh();
            setBusy(false);
            lock.current = false;
        }
    };
    return (
        <div className="execution-detail">
            <section>
                <h3>{row.title}</h3>
                <small>
                    {row.source} · {displayLabels[displayState(row)]} · {date(row.at)}
                    {row.end ? ' — ' + date(row.end) : ''}
                </small>
                {row.detail && g?.resolution !== 'completed' && <p>{row.detail}</p>}
                {row.usage && (
                    <p>{usage({ rounds: [{ ...row.usage, elapsedMs: Math.max(0, (row.end ?? row.at) - row.at) }] })}</p>
                )}
                {row.steps != null && <small>执行 {row.steps} 步</small>}
            </section>
            <Space wrap>
                {row.session && (
                    <Button onClick={() => navigate('/chat/' + encodeURIComponent(row.session!))}>
                        {g?.awaitingApproval ? '前往确认' : '打开原会话'}
                    </Button>
                )}
                {row.job && !finished(row) && (
                    <Popconfirm
                        icon={<CircleAlert />}
                        title="取消后台任务？"
                        onConfirm={() => act(() => cancelJob(row.job!.id))}
                    >
                        <Button danger disabled={busy}>
                            取消任务
                        </Button>
                    </Popconfirm>
                )}
                {row.rule && finished(row) && (
                    <Popconfirm
                        icon={<CircleAlert />}
                        title="按当前自动化规则再执行一次？"
                        description="请先确认之前的写入或发送结果。"
                        onConfirm={() => act(() => runAutomationApi(row.rule!))}
                    >
                        <Button disabled={busy}>再次运行</Button>
                    </Popconfirm>
                )}
                {g && !finished(row) && (
                    <>
                        {g.awaitingApproval ? (
                            <Tag color="warning">等待会话确认</Tag>
                        ) : g.canResume ? (
                            g.inFlight ? (
                                <Tag>当前轮结束后可继续</Tag>
                            ) : (
                                <Popconfirm
                                    icon={<CircleAlert />}
                                    title="确认已核对上次执行结果？"
                                    description="继续使用剩余轮数，不会撤销已经生效的操作。"
                                    onConfirm={() => act(() => controlGoal(g, 'resume'))}
                                >
                                    <Button type="primary" disabled={busy}>
                                        继续执行
                                    </Button>
                                </Popconfirm>
                            )
                        ) : (
                            g.roundsStarted < g.maxRounds && (
                                <Button disabled={busy} onClick={() => void act(() => controlGoal(g, 'pause'))}>
                                    暂停后续
                                </Button>
                            )
                        )}
                        <Popconfirm
                            icon={<CircleAlert />}
                            title="停止后续轮次？"
                            description="当前轮仍会执行到结束。"
                            onConfirm={() => act(() => controlGoal(g, 'disarm'))}
                        >
                            <Button danger disabled={busy}>
                                停止后续
                            </Button>
                        </Popconfirm>
                    </>
                )}
                {finished(row) && (g || row.job) && (
                    <Button
                        onClick={() =>
                            copy({
                                goal: g?.instruction ? g.goal + '\n' + g.instruction : (g?.goal ?? row.job!.prompt),
                                criteria: g?.criteria,
                                limits: g?.limits,
                                maxRounds: g?.maxRounds,
                                requireArtifact: g?.requireArtifact,
                                requireReview: g?.requireReview
                            })
                        }
                    >
                        复制为新任务
                    </Button>
                )}
            </Space>
            {g && (
                <>
                    <section>
                        <h4>
                            执行进度 · {g.roundsStarted}/{g.maxRounds} 轮
                        </h4>
                        <small>{usage(g)}</small>
                        {g.criteria && <p>验收标准 · {g.criteria}</p>}
                        {g.requireReview && <Tag>独立复核</Tag>}
                        {g.requireArtifact && <Tag>登记交付文件</Tag>}
                    </section>
                    {!finished(row) && g.roundsStarted < g.maxRounds ? (
                        <section>
                            <h4>补充要求</h4>
                            <Input.TextArea
                                disabled={busy}
                                maxLength={2000}
                                rows={3}
                                value={instruction}
                                placeholder="下一轮开始生效，请保留仍需执行的要求"
                                onChange={(e) => setEdit({ original: edit?.original ?? saved, text: e.target.value })}
                            />
                            {changedElsewhere && (
                                <p>
                                    其他窗口已更新要求。
                                    <Button type="link" onClick={() => setEdit(undefined)}>
                                        载入最新要求
                                    </Button>
                                </p>
                            )}
                            <Button
                                disabled={
                                    busy ||
                                    !!changedElsewhere ||
                                    !instruction.trim() ||
                                    instruction.trim() === g.instruction
                                }
                                onClick={() =>
                                    void act(async () => {
                                        const r = await controlGoal(g, 'amend', instruction.trim());
                                        if (r.code === SUCCESS_CODE) setEdit(undefined);
                                        return r;
                                    })
                                }
                            >
                                保存要求
                            </Button>
                        </section>
                    ) : (
                        g.instruction && <p>{g.instruction}</p>
                    )}
                    <Evidence
                        key={(g.resolution ?? g.status) + String(g.inFlight) + (g.decision?.action ?? '')}
                        goal={g}
                        act={act}
                        group={group}
                    />
                    {!!g.rounds.length && (
                        <section>
                            <h4>执行过程</h4>
                            {g.rounds.map((r, i) => (
                                <div key={r.turnId}>
                                    <small>
                                        第 {i + 1} 轮 · {date(r.endedAt)} ·{' '}
                                        {r.tokens?.toLocaleString('zh-CN') ?? '未知'} Token
                                    </small>
                                    <p>{r.summary || '未返回文字摘要'}</p>
                                    {r.issue && <p>{r.issue}</p>}
                                </div>
                            ))}
                        </section>
                    )}
                </>
            )}
        </div>
    );
}
export default function ExecutionList({ history }: { history: boolean }) {
    const { styles, cx } = useStyles();
    const [params, setParams] = useSearchParams();
    const [query, setQuery] = useState('');
    const options = history
        ? (['pendingReview', 'accept', 'revise', 'done', 'failed', 'stopped'] as const)
        : (['running', 'queued', 'waiting', 'paused'] as const);
    const filter = options.find((key) => key === params.get('filter')) ?? 'all';
    const setFilter = (value: string) =>
        setParams(
            { tab: history ? 'history' : 'tasks', ...(value === 'all' ? {} : { filter: value }) },
            { replace: true }
        );
    const [draft, setDraft] = useState<Draft>();
    const { data, error, refresh } = useRequest(async () => {
        const r = await getCenter();
        if (r.code !== SUCCESS_CODE || !r.data) throw Error();
        return rows(r.data);
    }, polling);
    const list = data?.filter((r) => finished(r) === history);
    const term = query.trim().toLocaleLowerCase();
    const visible = list?.filter((r) => matchesTask(r, filter, term));
    const pending = data?.filter((r) => displayState(r) === 'pendingReview').length ?? 0;
    const selected = data?.find((r) => r.key === params.get('task'));
    const select = (key?: string) =>
        setParams(
            {
                tab: history ? 'history' : 'tasks',
                ...(filter !== 'all' ? { filter } : {}),
                ...(key ? { task: key } : {})
            },
            { replace: true }
        );
    return (
        <>
            <div className="automations-scroll">
                <div className="automations-toolbar">
                    <Segmented
                        aria-label="筛选任务"
                        value={filter}
                        options={[
                            { value: 'all', label: '全部' },
                            ...options.map((value) => ({ value, label: displayLabels[value] }))
                        ]}
                        onChange={setFilter}
                    />
                    <div className="execution-tools">
                        <PageSearch
                            aria-label="搜索任务"
                            placeholder={history ? '搜索任务、状态或验收意见' : '搜索任务或来源'}
                            value={query}
                            onChange={(e) => setQuery(e.target.value)}
                        />
                        {!history && (
                            <Button type="primary" icon={<Plus />} onClick={() => setDraft({ goal: '' })}>
                                新建任务
                            </Button>
                        )}
                    </div>
                </div>
                {!history && pending > 0 && !error && (
                    <Button type="link" onClick={() => setParams({ tab: 'history', filter: 'pendingReview' })}>
                        查看 {pending} 项待验收交付 <ChevronRight />
                    </Button>
                )}
                {error ? (
                    <LoadFailure title="任务同步失败" retry={refresh} />
                ) : !visible ? (
                    <LoadingState title="正在加载任务" />
                ) : !visible.length ? (
                    <EmptyState
                        icon={<Clock />}
                        title={
                            term || filter !== 'all' ? '没有匹配的任务' : history ? '暂无执行历史' : '没有进行中的任务'
                        }
                        hint={
                            term || filter !== 'all'
                                ? '请修改关键词或筛选条件。'
                                : history
                                  ? '任务结束后，可在这里查看结果和执行过程。'
                                  : '新建自主任务，或在聊天中让追寻持续推进一个目标。'
                        }
                    />
                ) : (
                    visible.map((r) => {
                        const state = displayState(r);
                        return (
                            <button type="button" key={r.key} className="execution-row" onClick={() => select(r.key)}>
                                <div>
                                    <Typography.Text ellipsis>{r.title}</Typography.Text>
                                    <small>
                                        {r.source} · {date(r.end ?? r.at)}
                                        {r.goal ? ' · ' + r.goal.roundsStarted + '/' + r.goal.maxRounds + ' 轮' : ''}
                                    </small>
                                    {r.detail && <small>{r.detail}</small>}
                                </div>
                                <Tag color={statusColors[state]}>{displayLabels[state]}</Tag>
                                <ChevronRight />
                            </button>
                        );
                    })
                )}
            </div>
            <Drawer
                rootClassName={cx('automation-drawer', styles.toString())}
                size="default"
                open={!!selected}
                title="任务详情"
                onClose={() => select()}
            >
                {selected && (
                    <Detail
                        key={selected.key}
                        row={selected}
                        group={(data ?? [])
                            .flatMap(({ goal }) =>
                                goal &&
                                selected.goal &&
                                goal.sessionId === selected.goal.sessionId &&
                                (goal.deliveryGroup ?? goal.executionId) ===
                                    (selected.goal.deliveryGroup ?? selected.goal.executionId)
                                    ? [goal]
                                    : []
                            )
                            .reverse()}
                        refresh={refresh}
                        copy={(v) => {
                            select();
                            setDraft(v);
                        }}
                    />
                )}
            </Drawer>
            {draft && (
                <GoalEditor
                    initial={draft}
                    close={() => setDraft(undefined)}
                    created={(id) => {
                        setDraft(undefined);
                        setQuery('');
                        setParams({ tab: 'tasks', task: id }, { replace: true });
                        refresh();
                    }}
                />
            )}
        </>
    );
}
