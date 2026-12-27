import type { ArtifactEntry, ArtifactPatch } from '@zhuixun/shared';
import { App, Drawer, Button, Checkbox, Dropdown, Form, Input, Pagination, Select } from 'antd';
import { CircleX, DownloadIcon, EllipsisVertical, FileText, RefreshCw, Search, Star } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router';

import { EmptyState, LoadFailure, LoadingState } from '@/components/ContentState';
import Modal from '@/components/Modal';
import { SUCCESS_CODE } from '@/constant/code';
import { usePendingKeys } from '@/hooks/usePendingKeys';
import { useFileDownload } from '@/pages/home/components/WorkspacePanel/useFileDownload';
import {
    fetchArtifactsApi,
    relocateArtifactApi,
    resolveWorkspaceFileApi,
    updateArtifactApi
} from '@/services/workspace';
import { useChatStore, useProjectStore } from '@/stores';
import dayjs from '@/utils/dayjs';

import FileDrawer from './FileDrawer';
import { groupFiles, type ArtifactFilters, fileExtension, filterArtifacts } from './filter';
import { addReferences } from './reuse';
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
            icon={<DownloadIcon />}
            loading={downloading}
            aria-label={`下载 ${entry.title}`}
            title="下载"
            onClick={() => void download()}
        />
    );
}

/** 跨会话浏览正式交付的文件，读取始终使用来源会话的权限。 */
export default function ProjectFiles({
    group,
    onClose,
    initialSelection = [],
    onPick,
    picker = false
}: {
    group: { name: string; id: string | null };
    onClose: () => void;
    picker?: boolean;
    initialSelection?: ArtifactEntry[];
    onPick?: (files: ArtifactEntry[]) => void;
}) {
    const [scope, setScope] = useState<'project' | 'recent' | 'all'>('project');
    const currentId = useChatStore((s) => s.currentConversationId);
    const [selected, setSelected] = useState<ArtifactEntry[]>(initialSelection);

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
    const [preview, setPreview] = useState<ArtifactEntry>();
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
            } else setError(result.message || '无法加载文件');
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
        const result = await resolveWorkspaceFileApi(conversationId, reference, controller.signal);
        if (controller.signal.aborted) return;
        if (result.code !== SUCCESS_CODE || !result.data) {
            message.error(result.message || '无法打开文件');
            if (result.code === 404) {
                setLocation('');
                setRelocate(entry);
            }
            return;
        }
        setPreview(entry);
    };

    const visible = groupFiles(entries, group.id, scope, asOf);
    const filtered = filterArtifacts(visible, filters, asOf);
    const add = () => {
        if (selected.some((item) => !entries.some((e) => e.id === item.id))) {
            message.error('选择中有文件已移除，请重新选择');
            return;
        }
        if (onPick) {
            onPick(selected);
            onClose();
            return;
        }
        const id = currentId || crypto.randomUUID();
        const projectId = currentId ? useProjectStore.getState().currentProjectId : group.id;
        try {
            addReferences(
                id,
                selected.map((e) => ({ id: e.id, title: e.title })),
                projectId
            );
            if (!currentId) useProjectStore.getState().setCurrentProject(projectId);
            onClose();
            void navigate('/chat/' + encodeURIComponent(id));
        } catch (e) {
            message.error(e instanceof Error ? e.message : '无法添加文件');
        }
    };
    const current = Math.min(page, Math.max(1, Math.ceil(filtered.length / pageSize)));
    const names = new Map(projects.map((project) => [project.id, project.name]));
    return (
        <Drawer
            open
            onClose={onClose}
            title={picker ? '引用已有文件' : group.name + ' · 文件'}
            size="min(610px,100%)"
            footer={
                <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end' }}>
                    <span style={{ alignSelf: 'center' }}>仅可引用文本文件</span>
                    <Button type="primary" disabled={!selected.length} onClick={add}>
                        {onPick ? '添加到任务' : currentId ? '添加到当前对话' : '添加到新对话'}
                        {selected.length ? ' · ' + selected.length : ''}
                    </Button>
                </div>
            }
        >
            <section className={cx('project-files', styles.toString())}>
                <main>
                    <div
                        style={{
                            display: 'flex',
                            alignItems: 'center',
                            justifyContent: 'space-between',
                            marginBottom: 12
                        }}
                    >
                        {picker ? (
                            <Select
                                value={scope}
                                style={{ minWidth: 155 }}
                                onChange={setScope}
                                options={[
                                    { value: 'project', label: group.id ? '当前项目' : '未分组' },
                                    { value: 'recent', label: '近 7 天交付' },
                                    { value: 'all', label: '全部项目' }
                                ]}
                            />
                        ) : (
                            <span>此分组各会话生成的交付文件</span>
                        )}
                        <Button type="text" aria-label="刷新文件" icon={<RefreshCw />} onClick={refresh} />
                    </div>
                    {!!selected.length && (
                        <div style={{ display: 'flex', gap: 4, flexWrap: 'wrap', marginBottom: 12 }}>
                            {selected.map((e) => (
                                <Button
                                    key={e.id}
                                    size="small"
                                    title={'移除 ' + e.title}
                                    style={{ maxWidth: '100%', overflow: 'hidden' }}
                                    onClick={() => setSelected((items) => items.filter((item) => item.id !== e.id))}
                                >
                                    {e.title} ×
                                </Button>
                            ))}
                        </div>
                    )}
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
                                prefix={<Search />}
                                placeholder="搜索文件名或来源会话"
                                allowClear={{ clearIcon: <CircleX /> }}
                                aria-label="搜索文件"
                            />
                        </Form.Item>
                        <Form.Item name="extension">
                            <Select
                                placeholder="类型"
                                aria-label="文件类型"
                                allowClear={{ clearIcon: <CircleX /> }}
                                options={options(visible.map(fileExtension))}
                            />
                        </Form.Item>
                        <Form.Item name="days">
                            <Select
                                placeholder="时间"
                                aria-label="时间范围"
                                allowClear={{ clearIcon: <CircleX /> }}
                                options={[1, 7, 30, 90].map((value) => ({ value, label: `近 ${value} 天` }))}
                            />
                        </Form.Item>
                        <Form.Item name="favorite" valuePropName="checked" className="favorite">
                            <Checkbox>只看收藏</Checkbox>
                        </Form.Item>
                    </Form>
                    {loading ? (
                        <LoadingState title="正在加载文件" />
                    ) : error ? (
                        <LoadFailure title="文件加载失败" hint={error} retry={refresh} />
                    ) : !visible.length ? (
                        <EmptyState title="还没有文件" hint="让智能体生成一份报告，交付后会显示在这里。" />
                    ) : !filtered.length ? (
                        <EmptyState title="未找到匹配的文件" hint="试试其他关键词或筛选条件。" />
                    ) : (
                        <>
                            <ul className="entries">
                                {filtered.slice((current - 1) * pageSize, current * pageSize).map((entry) => {
                                    const label = entry.favorite ? '取消收藏' : '收藏';
                                    return (
                                        <li key={entry.id} className="entry">
                                            <Checkbox
                                                disabled={/^(pdf|docx?|xlsx?|png|jpe?g|gif|webp|mp[34]|mov|zip)$/.test(
                                                    fileExtension(entry)
                                                )}
                                                aria-label={'选择 ' + entry.title}
                                                checked={selected.some((e) => e.id === entry.id)}
                                                onChange={(e) => {
                                                    if (e.target.checked && selected.length >= 10) {
                                                        message.info('一次最多引用 10 份文件');
                                                        return;
                                                    }
                                                    setSelected(
                                                        e.target.checked
                                                            ? [...selected, entry]
                                                            : selected.filter((i) => i.id !== entry.id)
                                                    );
                                                }}
                                            />
                                            <button
                                                type="button"
                                                className="file"
                                                title={`预览 ${entry.title}`}
                                                onClick={() => void open(entry)}
                                            >
                                                <FileText />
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
                                                icon={<Star fill={entry.favorite ? 'currentColor' : 'none'} />}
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
                                                        {
                                                            key: 'rename',
                                                            label: '重命名',
                                                            disabled: pending.has(entry.id)
                                                        }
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
                                                            onClose();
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
                                                    icon={<EllipsisVertical />}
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
                {preview && (
                    <FileDrawer
                        id={preview.conversationId}
                        preview={preview.reference}
                        onClose={() => setPreview(undefined)}
                    />
                )}
                {history && <Versions entry={history} onClose={() => setHistory(undefined)} />}
                <Modal
                    open={!!relocate}
                    title="重新定位已移动的文件"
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
                        原位置已失效时，可以填写原会话可访问的新文件路径。新位置单独登记，不会继承原文件的历史版本或授权。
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
                    title="重命名文件"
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
                            extra="仅修改文件展示名称，原文件名保持不变。"
                            rules={[{ required: true, whitespace: true, message: '请输入文件名称' }]}
                        >
                            <Input maxLength={200} aria-label="文件名称" autoFocus />
                        </Form.Item>
                    </Form>
                </Modal>
            </section>
        </Drawer>
    );
}
