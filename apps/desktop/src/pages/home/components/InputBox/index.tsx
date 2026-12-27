import { Sender, Suggestion, type SuggestionProps } from '@ant-design/x';
import { useRequest } from 'ahooks';
import { App, Button, Image, Tooltip, Dropdown, Tag } from 'antd';
import { ArrowUp, FileText, LoaderCircle, Paperclip, Square, X } from 'lucide-react';
import { useEffect, useRef, useState, type ClipboardEvent, type DragEvent } from 'react';

import { formatFileSize } from '@/chat/file-size';
import Shortcut from '@/components/Shortcut';
import ProjectFiles from '@/components/WorkspaceFiles/ProjectFiles';
import { prepareDraft } from '@/components/WorkspaceFiles/reuse';
import { SUCCESS_CODE } from '@/constant/code';
import { parseSlashCommand, useDangerMode } from '@/hooks';
import { fetchCommandsApi, resolveAttachmentUrl, uploadChatFileApi, type UploadedAttachment } from '@/services';
import { useChatStore, useProjectStore } from '@/stores';
import {
    EMPTY_DRAFT,
    replaceAttachment,
    useComposerDraftStore,
    type PendingAttachment
} from '@/stores/composerDraftStore';
import { compressImage } from '@/utils/image';

import { TokenUsageIndicator } from '../TokenUsageIndicator';

import { AgentProgress } from './AgentProgress';
import { ApprovalModePicker } from './ApprovalModePicker';
import { ModelPicker } from './ModelPicker';
import useStyles from './styles';

interface InputBoxProps {
    expanding: boolean;
    onSend: (message: string, attachments?: UploadedAttachment[]) => void;
    /** 流式进行中点击停止按钮时触发 */
    onStop?: () => void;
    disabled?: boolean;
    loading?: boolean;
    /** 有待确认的审批/提问：拦住发送但不禁止输入，避免丢掉用户已输入的内容 */
    blocked?: boolean;
}

const MAX_IMAGE_BYTES = 10 * 1024 * 1024;
const MAX_FILE_BYTES = 20 * 1024 * 1024;

/** 原生多模态图片类型（受模型 image 能力门控） */
const IMAGE_MIMES = ['image/png', 'image/jpeg', 'image/webp', 'image/gif'];
/** 服务端提取为文本的文档类（恒可传） */
const DOC_EXTS = ['.csv', '.xlsx', '.docx'];
/** 纯文本 / 代码类（按扩展名判定，与后端 extract.ts 的 TEXT_LIKE_RE 对齐；恒可传） */
const TEXT_EXTS = [
    '.txt',
    '.md',
    '.markdown',
    '.log',
    '.json',
    '.jsonc',
    '.yaml',
    '.yml',
    '.toml',
    '.ini',
    '.conf',
    '.xml',
    '.html',
    '.htm',
    '.css',
    '.scss',
    '.sass',
    '.less',
    '.c',
    '.h',
    '.cc',
    '.cpp',
    '.hpp',
    '.cs',
    '.go',
    '.rs',
    '.java',
    '.kt',
    '.kts',
    '.rb',
    '.php',
    '.py',
    '.pyi',
    '.sh',
    '.bash',
    '.zsh',
    '.sql',
    '.js',
    '.mjs',
    '.cjs',
    '.jsx',
    '.ts',
    '.tsx',
    '.vue',
    '.svelte',
    '.env',
    '.properties',
    '.gradle'
];

/** 取小写扩展名（含点），无扩展名返回空串 */
function extOf(name: string): string {
    const i = name.lastIndexOf('.');
    return i >= 0 ? name.slice(i).toLowerCase() : '';
}

async function uploadAttachment(id: string, item: PendingAttachment, file: File) {
    const res = await uploadChatFileApi(file, id);
    const ref = res.code === SUCCESS_CODE ? res.data : undefined;
    replaceAttachment(
        id,
        item,
        ref
            ? { ...item, size: file.size, status: 'done', ref }
            : { ...item, status: 'error', retryFile: file, errorMessage: res.message || '未收到附件信息，请重试' }
    );
}

export function InputBox({ expanding, onSend, onStop, disabled, loading, blocked }: InputBoxProps) {
    const { styles, cx } = useStyles();
    const { message, modal } = App.useApp();
    const project = useProjectStore((s) => s.currentProjectId);
    const fileInput = useRef<HTMLInputElement>(null);
    const preparing = useRef<AbortController | null>(null);
    const [checking, setChecking] = useState(false);

    // Sender 是非受控组件时，发送后不会自动清空文本框；显式接管 value，发送成功后手动清空

    // 拖拽文件悬停高亮
    const [reuse, setReuse] = useState(false);
    const [dragOver, setDragOver] = useState(false);
    // 后端以 --dangerously-skip-permissions 启动时，所有命令免确认直接执行——常驻红色 Tag 提示用户
    const dangerMode = useDangerMode();
    const currentConversationId = useChatStore((s) => s.currentConversationId);
    const draft = useComposerDraftStore((s) => s.drafts[currentConversationId ?? ''] ?? EMPTY_DRAFT);
    useEffect(
        () => () => {
            preparing.current?.abort();
        },
        [currentConversationId]
    );
    const value = draft.text;
    const attachments = draft.attachments;
    const updateDraft = useComposerDraftStore((s) => s.update);
    const setValue = (text: string) =>
        updateDraft(currentConversationId ?? '', (previous) => ({
            ...previous,
            text,
            projectId: useProjectStore.getState().currentProjectId
        }));
    const setAttachments = (change: PendingAttachment[] | ((previous: PendingAttachment[]) => PendingAttachment[])) =>
        updateDraft(currentConversationId ?? '', (previous) => ({
            ...previous,
            projectId: useProjectStore.getState().currentProjectId,
            attachments: typeof change === 'function' ? change(previous.attachments) : change
        }));

    // slash 命令联想：内置 + 用户命令，窗口重新聚焦时刷新（设置页新建的命令回来即可用）
    const { data: commands } = useRequest(
        async () => {
            const res = await fetchCommandsApi();
            return res.code === SUCCESS_CODE && res.data ? [...res.data.builtin, ...res.data.user] : [];
        },
        { refreshOnWindowFocus: true, cacheKey: 'slash-commands' }
    );
    const commandItems = (query?: string): Extract<SuggestionProps['items'], unknown[]> =>
        (commands ?? [])
            .filter((c) => !query || c.name.startsWith(query))
            .map((c) => ({
                value: c.name,
                label: `/${c.name}${c.argumentHint ? ` ${c.argumentHint}` : ''}`,
                extra: c.description
            }));

    // 全类型放开：图片/PDF 一律允许上传，模型不支持则由后端 provider 报错经会话区如实回显；
    // 文档类（CSV/Excel/Word）与纯文本·代码由后端提取为文本注入，同样不受模型能力限制
    const acceptTypes = [...IMAGE_MIMES, 'application/pdf', ...DOC_EXTS, ...TEXT_EXTS];
    // 只要会话就绪即启用附件按钮
    const attachEnabled = !!currentConversationId;
    const failed = attachments.some((a) => a.status === 'error');
    const uploading = attachments.some((a) => a.status === 'uploading');

    const sendTitle = blocked
        ? '请先处理待确认操作'
        : expanding
          ? '正在处理命令'
          : uploading
            ? '附件上传中'
            : failed
              ? '请重试或移除失败的附件'
              : '发送消息';

    const retryAttachment = (item: PendingAttachment) => {
        if (!currentConversationId || !item.retryFile) return;
        const pending: PendingAttachment = {
            ...item,
            status: 'uploading',
            retryFile: undefined,
            errorMessage: undefined
        };
        if (replaceAttachment(currentConversationId, item, pending)) {
            void uploadAttachment(currentConversationId, pending, item.retryFile);
        }
    };

    /** 拖拽/粘贴进来的文件无 accept 过滤，这里按与 accept 一致的规则判一次，避免无谓上传 */
    const isAcceptedFile = (file: File): boolean => {
        const ext = extOf(file.name);
        if (file.type.startsWith('image/')) return IMAGE_MIMES.includes(file.type);
        if (file.type === 'application/pdf' || ext === '.pdf') return true;
        return DOC_EXTS.includes(ext) || TEXT_EXTS.includes(ext);
    };

    const removeAttachment = (uid: string) => setAttachments((prev) => prev.filter((a) => a.uid !== uid));

    const handleSelect = (file: File) => {
        const sid = currentConversationId;
        if (!sid) {
            message.error('会话未就绪，无法上传附件');
            return;
        }
        if (!isAcceptedFile(file)) {
            message.error(`不支持的文件类型：${file.name}`);
            return;
        }
        // 压缩也属于上传阶段，先占位才能保持选择顺序并阻止提前发送。
        const uid = crypto.randomUUID();
        const item: PendingAttachment = {
            uid,
            filename: file.name,
            mediaType: file.type,
            size: file.size,
            status: 'uploading'
        };
        setAttachments((prev) => [...prev, item]);
        void (async () => {
            let f = file;
            // 图片上传前在本地降采样 + 重编码，减小上传与 base64 注入体积（失败回退原图）
            if (f.type.startsWith('image/')) {
                try {
                    f = await compressImage(f);
                } catch {
                    f = file;
                }
            }
            // 压缩期间可能已移除附件或删除会话。
            if (!useComposerDraftStore.getState().drafts[sid]?.attachments.includes(item)) return;
            const limit = f.type.startsWith('image/') ? MAX_IMAGE_BYTES : MAX_FILE_BYTES;
            if (f.size > limit) {
                removeAttachment(uid);
                message.error(`「${f.name}」过大（上限 ${Math.floor(limit / 1024 / 1024)}MB）`);
                return;
            }
            await uploadAttachment(sid, item, f);
        })();
    };

    // 粘贴：仅处理剪贴板中的文件（截图/图片等）；纯文本粘贴走默认行为
    const handlePaste = (e: ClipboardEvent) => {
        const files = Array.from(e.clipboardData?.files ?? []);
        if (files.length === 0) return;
        e.preventDefault();
        files.forEach((f) => handleSelect(f));
    };

    const handleDrop = (e: DragEvent) => {
        e.preventDefault();
        setDragOver(false);
        Array.from(e.dataTransfer?.files ?? []).forEach((f) => handleSelect(f));
    };

    const handleDragOver = (e: DragEvent) => {
        if (!Array.from(e.dataTransfer?.types ?? []).includes('Files')) return;
        e.preventDefault();
        if (!dragOver) setDragOver(true);
    };

    const handleDragLeave = (e: DragEvent) => {
        // 仅在离开整个容器时取消高亮，忽略子元素间冒泡
        if (e.currentTarget === e.target) setDragOver(false);
    };

    const handleSubmit = async (text: string) => {
        if (disabled || loading || expanding) return;
        const trimmed = text.trim();
        if (blocked) {
            message.warning('请先处理输入框上方的待确认操作');
            return;
        }
        if (failed) {
            message.warning('请重试或移除失败的附件');
            return;
        }
        if (uploading) {
            message.warning('附件上传中，请稍候');
            return;
        }
        const refs = attachments.filter((a) => a.status === 'done' && a.ref).map((a) => a.ref as UploadedAttachment);
        if (!trimmed && refs.length === 0) return;
        // 本地命令不会消费附件，直接清空草稿会丢掉已上传的文件。
        const command = parseSlashCommand(trimmed);
        if (refs.length && command && ['new', 'help', 'compact'].includes(command.name)) {
            message.warning('内置命令不能携带附件，请先移除附件或改为普通消息');
            return;
        }
        if (!draft.citations?.length) return onSend(trimmed, refs);
        if (command) return message.warning('文件引用请使用普通消息发送');
        if (preparing.current || !currentConversationId) return;
        const controller = new AbortController();
        preparing.current = controller;
        setChecking(true);
        try {
            const prompt = await prepareDraft(
                draft.citations,
                trimmed,
                (name) =>
                    new Promise<boolean>((resolve) => {
                        const dialog = modal.confirm({
                            title: '允许读取并发送文件内容？',
                            content: name,
                            okText: '允许本次读取',
                            onOk: () => resolve(true),
                            onCancel: () => resolve(false),
                            afterClose: () => resolve(false)
                        });
                        controller.signal.addEventListener('abort', () => dialog.destroy(), { once: true });
                    }),
                controller.signal
            );
            if (controller.signal.aborted || useChatStore.getState().currentConversationId !== currentConversationId)
                return;
            if (useComposerDraftStore.getState().drafts[currentConversationId] !== draft) {
                message.info('草稿已改变，请重新发送');
                return;
            }
            if (prompt) onSend(prompt, refs);
        } catch (e) {
            if (!controller.signal.aborted) message.error(e instanceof Error ? e.message : '引用失败');
        } finally {
            preparing.current = null;
            setChecking(false);
        }
    };

    const attachButton = (
        <Dropdown
            trigger={['click']}
            disabled={!attachEnabled}
            menu={{
                items: [
                    { key: 'local', label: '上传本地文件' },
                    { key: 'files', label: '引用已有文件' }
                ],
                onClick: ({ key }) => {
                    if (key === 'local') fileInput.current?.click();
                    else setReuse(true);
                }
            }}
        >
            <Button
                className="input-box-attach-button"
                type="text"
                aria-label="添加附件"
                title="添加附件或引用已有文件"
                icon={<Paperclip />}
                disabled={!attachEnabled}
            />
        </Dropdown>
    );

    return (
        <div
            id="chat-composer"
            className={cx('input-box', dragOver && 'is-dragover', styles.toString())}
            onPaste={handlePaste}
            onDrop={handleDrop}
            onDragOver={handleDragOver}
            onDragLeave={handleDragLeave}
        >
            {loading && currentConversationId && (
                <AgentProgress key={currentConversationId} sessionId={currentConversationId} />
            )}
            <input
                type="file"
                hidden
                ref={fileInput}
                multiple
                accept={acceptTypes.join(',')}
                onChange={(e) => {
                    Array.from(e.target.files ?? []).forEach(handleSelect);
                    e.target.value = '';
                }}
            />
            {reuse && currentConversationId && (
                <ProjectFiles
                    key={currentConversationId}
                    picker
                    group={{ name: '当前项目', id: project }}
                    onClose={() => setReuse(false)}
                />
            )}
            {!!draft.citations?.length && (
                <div className="input-box-attachments">
                    {draft.citations.map((c) => (
                        <Tag
                            key={c.id}
                            closable
                            onClose={() =>
                                updateDraft(currentConversationId ?? '', (d) => ({
                                    ...d,
                                    citations: d.citations?.filter((x) => x.id !== c.id)
                                }))
                            }
                        >
                            <Button
                                type="link"
                                size="small"
                                style={{ maxWidth: 220, overflow: 'hidden' }}
                                onClick={() =>
                                    modal.info({
                                        title: c.title,
                                        content: (
                                            <div
                                                style={{ whiteSpace: 'pre-wrap', maxHeight: '45vh', overflow: 'auto' }}
                                            >
                                                {c.excerpt ?? (c.history ? '已选择历史版本' : '发送时读取当前文件')}
                                                <p>发送后正文将进入会话历史并提供给模型。</p>
                                            </div>
                                        )
                                    })
                                }
                            >
                                {c.title}
                                {c.excerpt ? ' · ' + c.excerpt.length + ' 字' : c.history ? ' · 历史版本' : ''}
                            </Button>
                        </Tag>
                    ))}
                    <small>{checking ? '正在核对文件…' : '发送时包含引用正文'}</small>
                </div>
            )}
            {attachments.length > 0 && (
                <div className="input-box-attachments">
                    {attachments.map((a) => (
                        <div key={a.uid} className={cx('input-box-attachment', `is-${a.status}`)}>
                            {a.status === 'uploading' ? (
                                <LoaderCircle
                                    className="input-box-attachment-icon"
                                    aria-label={`正在上传 ${a.filename}`}
                                />
                            ) : a.mediaType.startsWith('image/') && a.ref ? (
                                <Image
                                    width={28}
                                    height={28}
                                    preview={{ cover: false }}
                                    className="input-box-attachment-thumb"
                                    src={resolveAttachmentUrl(a.ref.url)}
                                    alt={a.filename}
                                />
                            ) : (
                                <FileText className="input-box-attachment-icon" />
                            )}
                            <span className="input-box-attachment-name" title={a.filename}>
                                {a.filename}
                            </span>
                            {a.status === 'done' && (
                                <span className="input-box-file-size">{formatFileSize(a.size)}</span>
                            )}
                            {a.status === 'error' && (
                                <>
                                    <Tooltip title={a.errorMessage} trigger={['hover', 'focus']}>
                                        <span
                                            role="status"
                                            tabIndex={0}
                                            aria-label={`${a.filename} 上传失败，${a.errorMessage ?? '请重试'}`}
                                            className="input-box-upload-error"
                                        >
                                            上传失败
                                        </span>
                                    </Tooltip>
                                    {a.retryFile && (
                                        <Button
                                            size="small"
                                            type="link"
                                            aria-label={`重试上传 ${a.filename}`}
                                            onClick={() => retryAttachment(a)}
                                        >
                                            重试
                                        </Button>
                                    )}
                                </>
                            )}
                            <Button
                                type="text"
                                size="small"
                                className="input-box-attachment-remove"
                                aria-label={`移除附件 ${a.filename}`}
                                icon={<X />}
                                onClick={() => removeAttachment(a.uid)}
                            />
                        </div>
                    ))}
                </div>
            )}
            <Suggestion<string> block items={(query) => commandItems(query)} onSelect={(name) => setValue(`/${name} `)}>
                {({ onTrigger, onKeyDown, open }) => (
                    <Sender
                        aria-label="对话输入框"
                        classNames={{
                            root: 'input-box-composer',
                            content: 'input-box-editor',
                            footer: 'input-box-footer'
                        }}
                        placeholder={blocked ? '处理待确认操作后可以继续发送' : '输入问题或描述任务…'}
                        value={value}
                        onChange={(next) => {
                            // 仅在输入命令名阶段（`/` 开头、尚无空白）弹出联想
                            const match = /^\/([a-z0-9-]*)$/.exec(next);
                            if (match && commandItems(match[1]).length > 0) onTrigger(match[1]);
                            else onTrigger(false);
                            setValue(next);
                        }}
                        onKeyDown={(e) => {
                            // Suggestion 把输入框包在 Cascader 里，其根节点（rc-select BaseSelect）的 onKeyDown
                            // 会对非可搜索模式的 Space / Enter 调 preventDefault（ARIA「空格开下拉」），
                            // 导致输入框打不出空格、Shift+Enter 无法换行。联想未打开时 Cascader 无需任何按键，
                            // 一律截断冒泡；打开时仍放行方向键 / Enter（选中联想项靠它），只截断空格与 Shift+Enter。
                            if (!open || e.key === ' ' || (e.key === 'Enter' && e.shiftKey)) e.stopPropagation();
                            return onKeyDown(e);
                        }}
                        disabled={disabled}
                        loading={loading}
                        submitType="enter"
                        suffix={false}
                        footer={(_, { components: { SendButton, LoadingButton } }) => (
                            <div className="input-box-toolbar">
                                <div className="input-box-toolbar-leading">
                                    {attachButton}
                                    <ModelPicker disabled={disabled || loading || blocked || expanding} />
                                    <ApprovalModePicker
                                        disabled={disabled || loading || blocked}
                                        dangerMode={dangerMode}
                                    />
                                </div>
                                <div className="input-box-primary-actions">
                                    <span className="input-box-shortcuts">
                                        <Shortcut action="newline" /> 换行 <span aria-hidden>·</span>{' '}
                                        <Shortcut action="command" /> 命令
                                    </span>
                                    {/* 默认发送图标没有名称，停止提示默认为英文，真实流式验收时统一补齐。 */}
                                    {loading ? (
                                        <LoadingButton
                                            icon={<Square fill="currentColor" />}
                                            aria-label="停止生成"
                                            title="停止生成"
                                        />
                                    ) : (
                                        <SendButton
                                            disabled={
                                                disabled ||
                                                blocked ||
                                                expanding ||
                                                failed ||
                                                checking ||
                                                uploading ||
                                                (!value.trim() && !attachments.length)
                                            }
                                            aria-label={expanding ? '正在处理命令' : '发送消息'}
                                            icon={expanding ? <LoaderCircle /> : <ArrowUp />}
                                            title={sendTitle}
                                        />
                                    )}
                                </div>
                            </div>
                        )}
                        onSubmit={handleSubmit}
                        onCancel={onStop}
                        autoSize={{ minRows: 1, maxRows: 5 }}
                    />
                )}
            </Suggestion>
            <div className="input-box-hint">
                <span className="input-box-hint-usage">
                    <TokenUsageIndicator />
                </span>
            </div>
        </div>
    );
}
