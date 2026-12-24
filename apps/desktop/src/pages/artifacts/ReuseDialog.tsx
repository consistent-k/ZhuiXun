import type { ArtifactEntry, ArtifactTemplate } from '@zhuixun/shared';
import { Alert, App, Button, Flex, Input, Popconfirm, Select, Space, Typography } from 'antd';
import { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router';

import Modal from '@/components/Modal';
import { SUCCESS_CODE } from '@/constant/code';
import { startGoal } from '@/services/task-center';
import { deleteTemplateApi, fetchArtifactsApi, fetchTemplatesApi, saveTemplateApi } from '@/services/workspace';
import { useChatStore, useProjectStore } from '@/stores';
import { useComposerDraftStore } from '@/stores/composerDraftStore';

import { quotePrompt, type Citation } from './quote';
import { prepareCitation, useCitations } from './reuse';

const actions = [
    '结合资料分析并列出依据',
    '解释选中内容',
    '扩写选中内容',
    '将选中内容翻译成中文',
    '修改选区并保留其他段落'
];
type Prepared = Awaited<ReturnType<typeof prepareCitation>>;
type Props = { onClose: () => void; currentId?: string };

export default function ReuseDialog({ onClose, currentId }: Props) {
    const { modal, message } = App.useApp();
    const navigate = useNavigate();
    const conversations = useChatStore((s) => s.conversations);
    const projects = useProjectStore((s) => s.projects);
    const { items, replace } = useCitations();
    const [entries, setEntries] = useState<ArtifactEntry[]>([]);
    const [templates, setTemplates] = useState<ArtifactTemplate[]>([]);
    const [templateName, setTemplateName] = useState('');
    const [templateId, setTemplateId] = useState<string>();
    const [project, setProject] = useState<string>();
    const [destination, setDestination] = useState(currentId ? 'current' : 'new');
    const [instruction, setInstruction] = useState(actions[0]);
    const [error, setError] = useState('');
    const [busy, setBusy] = useState(false);
    const [review, setReview] = useState<{ prompt: string; prepared: Prepared[] }>();
    const controller = useRef<AbortController | null>(null);
    useEffect(() => {
        const abort = new AbortController();
        controller.current = abort;
        void fetchArtifactsApi(abort.signal).then((r) => {
            if (abort.signal.aborted) return;
            if (r.code === SUCCESS_CODE && r.data) setEntries(r.data);
            else setError(r.message || '加载成果失败');
        });
        void fetchTemplatesApi().then((r) => {
            if (!abort.signal.aborted && r.data) setTemplates(r.data);
        });
        return () => abort.abort();
    }, []);
    const available = conversations.filter((c) => c.origin?.kind !== 'channel' && c.id !== currentId);
    const destinations = [
        ...(currentId ? [{ label: '当前对话', value: 'current' }] : []),
        { label: '新建对话', value: 'new' },
        { label: '创建并启动自主任务', value: 'goal' },
        ...available.map((c) => ({ label: c.title, value: 'chat/' + c.id }))
    ];
    const task = destination === 'goal';
    const changeItems = (ids: string[]) => replace(ids.map((id) => items.find((i) => i.id === id) ?? { id }));
    const run = async (action: (signal: AbortSignal) => Promise<void>) => {
        if (!controller.current || busy) return;
        setBusy(true);
        setError('');
        try {
            await action(controller.current.signal);
        } catch (e) {
            setError(e instanceof Error ? e.message : '处理失败');
            setReview(undefined);
        } finally {
            setBusy(false);
        }
    };
    const save = () =>
        run(async () => {
            const r = await saveTemplateApi({
                name: templateName,
                projectId: destination === 'new' ? project : undefined,
                instruction,
                artifactIds: items.map((i) => i.id)
            });
            if (r.data) {
                setTemplates(r.data);
                setTemplateName('');
                message.success('模板已保存');
            }
        });
    const confirm = (name: string) =>
        new Promise<boolean>((resolve) => {
            const dialog = modal.confirm({
                title: '确认读取来源文件',
                content: name,
                okText: '允许本次读取',
                cancelText: '取消',
                onOk: () => resolve(true),
                onCancel: () => resolve(false),
                afterClose: () => resolve(false)
            });
            controller.current?.signal.addEventListener('abort', () => dialog.destroy(), { once: true });
        });
    const prepare = () =>
        run(async (signal) => {
            const prepared: Prepared[] = [];
            let size = 0;
            for (const item of items) {
                const entry = entries.find((e) => e.id === item.id);
                if (!entry) throw new Error('有成果已移除，请从选择列表中删除失效项');
                const result = await prepareCitation(entry, item, confirm, signal);
                size += result.source.content.length;
                if (size > 64000) throw new Error('引用超过 64000 字，请改用选区或减少文件数量');
                prepared.push(result);
            }
            const prompt = quotePrompt(
                instruction,
                prepared.map((p) => p.source),
                task
            );
            if (task && prompt.length > 12000) throw new Error('任务含引用最多 12000 字，请减少引用内容');
            setReview({ prompt, prepared });
        });
    const submit = () =>
        run(async (signal) => {
            if (!review) return;
            for (const part of review.prepared) await part.verify();
            signal.throwIfAborted();
            if (task) {
                const result = await startGoal({ goal: review.prompt, requireArtifact: true });
                if (result.code !== SUCCESS_CODE || !result.data) throw new Error(result.message || '创建任务失败');
                if (signal.aborted) return;
                void navigate('/automations?tab=tasks&task=' + encodeURIComponent(result.data.executionId ?? ''));
            } else {
                const id =
                    destination === 'new'
                        ? crypto.randomUUID()
                        : destination === 'current'
                          ? currentId
                          : destination.slice(5);
                if (
                    !id ||
                    (destination === 'current' && useChatStore.getState().currentConversationId !== id) ||
                    (destination.startsWith('chat/') &&
                        !useChatStore.getState().conversations.some((c) => c.id === id && c.origin?.kind !== 'channel'))
                )
                    throw new Error('目标会话已变化，请重新选择');
                if (
                    destination === 'new' &&
                    project &&
                    !useProjectStore.getState().projects.some((p) => p.id === project)
                )
                    throw new Error('项目已移除，请重新选择');
                useComposerDraftStore.getState().update(id, (draft) => ({
                    ...draft,
                    projectId:
                        destination === 'new'
                            ? (project ?? null)
                            : destination === 'current'
                              ? useProjectStore.getState().currentProjectId
                              : draft.projectId,
                    text: [draft.text, review.prompt].filter(Boolean).join('\n\n')
                }));
                if (destination !== 'current') void navigate('/chat/' + encodeURIComponent(id));
            }
            replace([]);
            onClose();
        });
    const disabled = !items.length || !instruction.trim();
    return (
        <Modal
            open
            title={review ? '核对引用内容' : '引用成果'}
            onCancel={review ? () => setReview(undefined) : onClose}
            confirmLoading={busy}
            okText={review ? (task ? '确认启动任务' : '加入草稿') : '核对内容'}
            okButtonProps={{ disabled }}
            onOk={review ? submit : prepare}
            cancelText={review ? '返回修改' : '取消'}
        >
            <Flex vertical gap={12}>
                {error && <Alert type="error" title={error} />}
                {review ? (
                    <>
                        <Alert
                            type="info"
                            title={'目标 · ' + destinations.find((d) => d.value === destination)?.label}
                            description={
                                task
                                    ? '确认后立即启动任务，引用正文会保存到任务记录并发送给模型。'
                                    : '正文会复制到目标草稿，手动发送后进入会话历史。不会授予文件访问权限。'
                            }
                        />
                        <Input.TextArea readOnly value={review.prompt} rows={14} aria-label="待引用内容" />
                    </>
                ) : (
                    <>
                        {templates.length > 0 && (
                            <Flex gap={8}>
                                <Select
                                    style={{ flex: 1, minWidth: 0 }}
                                    disabled={busy}
                                    placeholder="使用已保存的模板"
                                    aria-label="使用模板"
                                    value={templateId}
                                    options={templates.map((t) => ({ value: t.id, label: t.name }))}
                                    onChange={(id) => {
                                        const t = templates.find((x) => x.id === id);
                                        if (t) {
                                            setTemplateId(id);
                                            setInstruction(t.instruction);
                                            setProject(t.projectId);
                                            setDestination('new');
                                            replace(t.artifactIds.map((id) => ({ id })));
                                        }
                                    }}
                                />
                                {templateId && (
                                    <Popconfirm
                                        title="删除这个模板？"
                                        onConfirm={() =>
                                            run(async () => {
                                                const result = await deleteTemplateApi(templateId);
                                                if (result.data) {
                                                    setTemplates(result.data);
                                                    setTemplateId(undefined);
                                                }
                                            })
                                        }
                                    >
                                        <Button disabled={busy}>删除模板</Button>
                                    </Popconfirm>
                                )}
                            </Flex>
                        )}
                        <Select
                            mode="multiple"
                            maxCount={10}
                            disabled={busy}
                            showSearch={{ optionFilterProp: 'label' }}
                            aria-label="选择成果"
                            placeholder="选择文本成果，最多 10 份"
                            value={items.map((i) => i.id)}
                            options={[
                                ...entries.map((e) => ({ value: e.id, label: e.title + ' · ' + e.conversationTitle })),
                                ...items
                                    .filter((i) => !entries.some((e) => e.id === i.id))
                                    .map((i) => ({ value: i.id, label: '已失效或正在加载' }))
                            ]}
                            onChange={changeItems}
                        />
                        {items.map((i) => (
                            <CitationSummary key={i.id} item={i} entry={entries.find((e) => e.id === i.id)} />
                        ))}
                        <Space wrap>
                            {actions.map((a) => (
                                <Button key={a} size="small" disabled={busy} onClick={() => setInstruction(a)}>
                                    {a}
                                </Button>
                            ))}
                        </Space>
                        <Input.TextArea
                            rows={3}
                            maxLength={2000}
                            aria-label="处理要求"
                            disabled={busy}
                            value={instruction}
                            onChange={(e) => setInstruction(e.target.value)}
                        />
                        <Select
                            disabled={busy}
                            showSearch={{ optionFilterProp: 'label' }}
                            aria-label="目标会话或任务"
                            value={destination}
                            options={destinations}
                            onChange={setDestination}
                        />
                        {destination === 'new' && (
                            <Select
                                disabled={busy}
                                allowClear
                                placeholder="关联项目（可选）"
                                aria-label="关联项目"
                                value={project}
                                options={projects.map((p) => ({ value: p.id, label: p.name }))}
                                onChange={setProject}
                            />
                        )}
                        <Flex gap={8}>
                            <Input
                                disabled={busy}
                                maxLength={80}
                                value={templateName}
                                onChange={(e) => setTemplateName(e.target.value)}
                                placeholder="模板名称（可选）"
                            />
                            <Button disabled={busy || disabled || !templateName.trim()} onClick={save}>
                                保存模板
                            </Button>
                        </Flex>
                        <Typography.Text type="secondary">
                            模板保存文件引用、要求与新对话项目。使用时重新读取最新文件，不保存选区、历史版本或授权。
                        </Typography.Text>
                    </>
                )}
            </Flex>
        </Modal>
    );
}

function CitationSummary({ item, entry }: { item: Citation; entry?: ArtifactEntry }) {
    if (!item.version) return null;
    return (
        <Typography.Text type="secondary" ellipsis>
            {entry?.title} · {item.history ? '历史版本 ' + item.version.slice(0, 8) : '预览版本'}
            {item.excerpt ? ' · 选区 ' + item.excerpt.length + ' 字' : ''}
        </Typography.Text>
    );
}
