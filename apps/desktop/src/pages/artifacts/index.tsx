import {
    DownloadOutlined,
    FileTextOutlined,
    MoreOutlined,
    ReloadOutlined,
    SearchOutlined,
    StarFilled,
    StarOutlined
} from '@ant-design/icons';
import type { ArtifactEntry, ArtifactPatch } from '@zhuixun/shared';
import { App, Button, Checkbox, Dropdown, Form, Input, Pagination, Select } from 'antd';
import { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router';

import { EmptyState, LoadFailure, LoadingState } from '@/components/ContentState';
import Modal from '@/components/Modal';
import PageHeader, { PageTitle } from '@/components/PageHeader';
import { SUCCESS_CODE } from '@/constant/code';
import { usePendingKeys } from '@/hooks/usePendingKeys';
import { useFileDownload } from '@/pages/home/components/WorkspacePanel/useFileDownload';
import {
    fetchArtifactsApi,
    relocateArtifactApi,
    resolveWorkspaceFileApi,
    updateArtifactApi
} from '@/services/workspace';
import { useProjectStore } from '@/stores';
import { useWorkspacePanelStore } from '@/stores/workspacePanelStore';
import dayjs from '@/utils/dayjs';

import { type ArtifactFilters, fileExtension, filterArtifacts } from './filter';
import { useCitations } from './reuse';
import ReuseDialog from './ReuseDialog';
import useStyles from './styles';
import Versions from './Versions';

const pageSize = 24;
function options(values: (string | undefined)[], labels?: Map<string, string>) {
    return [...new Set(values)]
        .filter((value): value is string => !!value)
        .map((value) => ({ value, label: labels?.get(value) ?? value }));
}

function Download({ entry }: { entry: ArtifactEntry }) {
    const { download, downloading } = useFileDownload(entry.conversationId, entry.reference);
    return (
        <Button
            type="text"
            icon={<DownloadOutlined />}
            loading={downloading}
            aria-label={`下载 ${entry.title}`}
            title="下载"
            onClick={() => void download()}
        />
    );
}

/** 跨会话浏览正式交付的文件，读取始终使用来源会话的权限。 */
export default function ArtifactsPage() {
    const { styles, cx } = useStyles();
    const { message } = App.useApp();
    const navigate = useNavigate();
    const projects = useProjectStore((state) => state.projects);
    const [entries, setEntries] = useState<ArtifactEntry[]>([]);
    const [error, setError] = useState('');
    const [loading, setLoading] = useState(true);
    const [revision, setRevision] = useState(0);
    const [history, setHistory] = useState<ArtifactEntry>();
    const [relocate, setRelocate] = useState<ArtifactEntry>();
    const [location, setLocation] = useState('');
    const [reuse, setReuse] = useState(false);
    const { items, replace } = useCitations();
    const [editing, setEditing] = useState<ArtifactEntry>();
    const [form] = Form.useForm<{ title: string }>();
    const [filters, setFilters] = useState<ArtifactFilters>({});
    const [asOf, setAsOf] = useState(Date.now);
    const [page, setPage] = useState(1);
    const { pending, run } = usePendingKeys();
    const opening = useRef<AbortController | null>(null);
    useEffect(() => {
        const controller = new AbortController();
        void fetchArtifactsApi(controller.signal).then((result) => {
            if (controller.signal.aborted) return;
            if (result.code === SUCCESS_CODE && result.data) {
                setAsOf(Date.now());
                setEntries(result.data);
                setError('');
            } else setError(result.message || '无法加载成果');
            setLoading(false);
        });
        return () => {
            controller.abort();
            opening.current?.abort();
        };
    }, [revision]);

    const refresh = () => {
        setLoading(true);
        setRevision((n) => n + 1);
    };
    const save = (entry: ArtifactEntry, patch: ArtifactPatch) =>
        run(entry.id, async () => {
            const result = await updateArtifactApi(entry.id, patch);
            if (result.code !== SUCCESS_CODE || !result.data?.ok) {
                message.error(result.message || '修改失败');
                return;
            }
            setEntries((current) => current.map((item) => (item.id === entry.id ? { ...item, ...patch } : item)));
            if (patch.title) setEditing(undefined);
        });
    const open = async (entry: ArtifactEntry) => {
        opening.current?.abort();
        const controller = new AbortController();
        opening.current = controller;
        const { conversationId, reference } = entry;
        await useWorkspacePanelStore.getState().initialize();
        if (controller.signal.aborted) return;
        if (!useWorkspacePanelStore.getState().instance) return message.error('工作区身份不可用，请重试');
        const result = await resolveWorkspaceFileApi(conversationId, reference, controller.signal);
        if (controller.signal.aborted) return;
        if (result.code !== SUCCESS_CODE || !result.data) {
            message.error(result.message || '无法打开成果');
            if (result.code === 404) {
                setLocation('');
                setRelocate(entry);
            }
            return;
        }
        useWorkspacePanelStore.getState().openFile(conversationId, reference, result.data.resourceKey);
        void navigate('/chat/' + encodeURIComponent(conversationId));
    };

    const filtered = filterArtifacts(entries, filters, asOf);
    const current = Math.min(page, Math.max(1, Math.ceil(filtered.length / pageSize)));
    const names = new Map(projects.map((project) => [project.id, project.name]));
    return (
        <section className={cx('artifacts-page', styles.toString())}>
            <PageHeader>
                <PageTitle>成果</PageTitle>
                <Button type="primary" onClick={() => setReuse(true)}>
                    引用成果{items.length ? ' · ' + items.length : ''}
                </Button>
                <Button
                    type="text"
                    aria-label="刷新成果"
                    title="刷新"
                    icon={<ReloadOutlined />}
                    disabled={loading || pending.size > 0}
                    onClick={refresh}
                />
            </PageHeader>
            <main>
                <Form
                    className="filters"
                    onValuesChange={(_, values) => {
                        setAsOf(Date.now());
                        setFilters(values);
                        setPage(1);
                    }}
                >
                    <Form.Item name="query" className="query">
                        <Input
                            prefix={<SearchOutlined />}
                            placeholder="搜索成果、文件或会话"
                            allowClear
                            aria-label="搜索成果"
                        />
                    </Form.Item>
                    <Form.Item name="projectId">
                        <Select
                            placeholder="项目"
                            aria-label="项目"
                            allowClear
                            options={options(
                                entries.flatMap((e) => [e.projectId, e.linkedProjectId ?? undefined]),
                                names
                            )}
                        />
                    </Form.Item>
                    <Form.Item name="taskId">
                        <Select
                            placeholder="任务"
                            aria-label="任务"
                            allowClear
                            showSearch
                            options={options(entries.map((e) => e.taskId))}
                        />
                    </Form.Item>
                    <Form.Item name="extension">
                        <Select
                            placeholder="类型"
                            aria-label="文件类型"
                            allowClear
                            options={options(entries.map(fileExtension))}
                        />
                    </Form.Item>
                    <Form.Item name="days">
                        <Select
                            placeholder="时间"
                            aria-label="时间范围"
                            allowClear
                            options={[1, 7, 30, 90].map((value) => ({ value, label: `近 ${value} 天` }))}
                        />
                    </Form.Item>
                    <Form.Item name="favorite" valuePropName="checked" className="favorite">
                        <Checkbox>只看收藏</Checkbox>
                    </Form.Item>
                </Form>
                {loading ? (
                    <LoadingState title="正在加载成果" />
                ) : error ? (
                    <LoadFailure title="成果加载失败" hint={error} retry={refresh} />
                ) : !entries.length ? (
                    <EmptyState title="还没有成果" hint="智能体登记的交付文件会出现在这里。" />
                ) : !filtered.length ? (
                    <EmptyState title="未找到匹配的成果" hint="试试其他关键词或筛选条件。" />
                ) : (
                    <>
                        <ul className="entries">
                            {filtered.slice((current - 1) * pageSize, current * pageSize).map((entry) => {
                                const label = entry.favorite ? '取消收藏' : '收藏';
                                return (
                                    <li key={entry.id} className="entry">
                                        <Checkbox
                                            aria-label={'选择 ' + entry.title}
                                            checked={items.some((i) => i.id === entry.id)}
                                            onChange={(e) => {
                                                if (e.target.checked && items.length >= 10) {
                                                    message.info('一次最多引用 10 份成果');
                                                    return;
                                                }
                                                replace(
                                                    e.target.checked
                                                        ? [...items, { id: entry.id }]
                                                        : items.filter((i) => i.id !== entry.id)
                                                );
                                            }}
                                        />
                                        <button
                                            type="button"
                                            className="file"
                                            title={`预览 ${entry.title}`}
                                            onClick={() => void open(entry)}
                                        >
                                            <FileTextOutlined />
                                            <div>
                                                <strong>{entry.title}</strong>
                                                <small>
                                                    {[
                                                        entry.replacementId && '已重新定位',
                                                        fileExtension(entry),
                                                        entry.projectId && names.get(entry.projectId),
                                                        entry.linkedProjectId &&
                                                            entry.linkedProjectId !== entry.projectId &&
                                                            '关联 ' +
                                                                (names.get(entry.linkedProjectId) ?? '已移除项目'),
                                                        entry.conversationTitle,
                                                        dayjs(entry.updatedAt).format('YYYY-MM-DD HH:mm')
                                                    ]
                                                        .filter(Boolean)
                                                        .join(' · ')}
                                                </small>
                                            </div>
                                        </button>
                                        <Button
                                            type="text"
                                            icon={entry.favorite ? <StarFilled /> : <StarOutlined />}
                                            aria-pressed={entry.favorite}
                                            title={label}
                                            aria-label={label + ' ' + entry.title}
                                            loading={pending.has(entry.id)}
                                            onClick={() => void save(entry, { favorite: !entry.favorite })}
                                        />
                                        <Download entry={entry} />
                                        <Dropdown
                                            trigger={['click']}
                                            menu={{
                                                items: [
                                                    { key: 'history', label: '版本与修改' },
                                                    {
                                                        key: 'project',
                                                        label: '关联项目',
                                                        disabled:
                                                            pending.has(entry.id) ||
                                                            (!projects.length && !entry.linkedProjectId),
                                                        children: [
                                                            ...projects.map((p) => ({
                                                                key: 'project/' + p.id,
                                                                label:
                                                                    (entry.linkedProjectId === p.id ? '✓ ' : '') +
                                                                    p.name
                                                            })),
                                                            {
                                                                key: 'project/',
                                                                label: '取消关联',
                                                                disabled: !entry.linkedProjectId
                                                            }
                                                        ]
                                                    },
                                                    { key: 'source', label: '打开原会话' },
                                                    {
                                                        key: 'relocate',
                                                        label: entry.replacementId ? '打开新位置' : '重新定位'
                                                    },
                                                    { key: 'rename', label: '重命名', disabled: pending.has(entry.id) }
                                                ],
                                                onClick: ({ key }) => {
                                                    if (key.startsWith('project/'))
                                                        void save(entry, { linkedProjectId: key.slice(8) || null });
                                                    else if (key === 'history') setHistory(entry);
                                                    else if (key === 'relocate') {
                                                        const replacement = entries.find(
                                                            (e) => e.id === entry.replacementId
                                                        );
                                                        if (replacement) void open(replacement);
                                                        else {
                                                            setLocation('');
                                                            setRelocate(entry);
                                                        }
                                                    } else if (key === 'source') {
                                                        opening.current?.abort();
                                                        void navigate(
                                                            '/chat/' + encodeURIComponent(entry.conversationId)
                                                        );
                                                    } else setEditing(entry);
                                                }
                                            }}
                                        >
                                            <Button
                                                type="text"
                                                aria-label={`更多操作 ${entry.title}`}
                                                icon={<MoreOutlined />}
                                            />
                                        </Dropdown>
                                    </li>
                                );
                            })}
                        </ul>
                        <Pagination
                            current={current}
                            pageSize={pageSize}
                            showSizeChanger={false}
                            total={filtered.length}
                            showTotal={(n) => `共 ${n} 项`}
                            onChange={setPage}
                        />
                    </>
                )}
            </main>
            {reuse && <ReuseDialog onClose={() => setReuse(false)} />}
            {history && <Versions entry={history} onClose={() => setHistory(undefined)} />}
            <Modal
                open={!!relocate}
                title="重新定位已移动的成果"
                onCancel={() => setRelocate(undefined)}
                confirmLoading={!!relocate && pending.has(relocate.id)}
                okText="确认登记新位置"
                okButtonProps={{ disabled: !location.trim() }}
                onOk={() => {
                    if (!relocate) return;
                    void run(relocate.id, async () => {
                        const result = await relocateArtifactApi(relocate.id, location);
                        if (result.code !== SUCCESS_CODE || !result.data) return;
                        message.success('已登记新位置');
                        setRelocate(undefined);
                        setRevision((n) => n + 1);
                    });
                }}
            >
                <p>
                    原位置已失效时，可以填写原会话可访问的新文件路径。新位置单独登记，不会迁移历史版本、授权或模板引用。
                </p>
                <Input
                    value={location}
                    placeholder={relocate?.reference.path}
                    aria-label="新文件路径"
                    maxLength={4096}
                    onChange={(e) => setLocation(e.target.value)}
                />
            </Modal>
            <Modal
                title="重命名成果"
                open={!!editing}
                onCancel={() => setEditing(undefined)}
                onOk={() => form.submit()}
                confirmLoading={!!editing && pending.has(editing.id)}
            >
                <Form
                    form={form}
                    initialValues={{ title: editing?.title }}
                    preserve={false}
                    onFinish={({ title }) => {
                        if (editing) void save(editing, { title: title.trim() });
                    }}
                >
                    <Form.Item
                        name="title"
                        extra="仅修改成果展示名称，原文件名保持不变。"
                        rules={[{ required: true, whitespace: true, message: '请输入成果名称' }]}
                    >
                        <Input maxLength={200} aria-label="成果名称" autoFocus />
                    </Form.Item>
                </Form>
            </Modal>
        </section>
    );
}
