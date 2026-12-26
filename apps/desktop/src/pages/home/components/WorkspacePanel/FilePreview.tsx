import type { WorkspaceFileView, ArtifactEntry } from '@zhuixun/shared';
import { Alert, App, Button, Dropdown } from 'antd';
import { useContext, lazy, Suspense, useEffect, useRef, useState } from 'react';

import { readSourceText } from '@/chat/file-citation';
import { formatFileSize } from '@/chat/file-size';
import { LoadingState } from '@/components/ContentState';
import { findEntry, queueSelection } from '@/components/WorkspaceFiles/reuse';
import Versions from '@/components/WorkspaceFiles/Versions';
import { SUCCESS_CODE } from '@/constant/code';
import { approveWorkspaceFileApi, readWorkspaceFileApi, resolveWorkspaceFileApi } from '@/services/workspace';
import { useWorkspacePanelStore, type FileTab } from '@/stores/workspacePanelStore';

import { StreamingMarkdown } from '../StreamingMarkdown';

import { StandalonePreview, FileTurnContext } from './file-reference';
import { readingPosition, rememberPosition } from './reading-state';
import { selectedText } from './selection';
import SourcePreview from './SourcePreview';
import { StructuredPreview } from './StructuredPreview';
import { useFileDownload } from './useFileDownload';
import { useMediaScroll } from './useMediaScroll';

// 同一个标签切回时恢复阅读位置，只有显式点击文件链接产生的新引用才重新定位。
const located = new WeakSet<object>();

const OfficePreview = lazy(() => import('./OfficePreview'));
const StaticHtml = lazy(() => import('./StaticHtml'));
const PdfPreview = lazy(() => import('./PdfPreview'));

/** 单个活动文件的独立加载周期，卸载即取消；正文不进入全局持久状态。 */
export function FilePreview({ id, tab, changed }: { id: string; tab: FileTab; changed: string }) {
    const { modal, message } = App.useApp();
    const [history, setHistory] = useState<ArtifactEntry>();
    const standalone = useContext(StandalonePreview);
    const [view, setView] = useState<WorkspaceFileView>();
    const [blob, setBlob] = useState<Blob>();
    const [text, setText] = useState('');
    const image = useRef<HTMLImageElement>(null);
    const [error, setError] = useState('');
    const [declined, setDeclined] = useState(false);
    const [loading, setLoading] = useState(false);
    const [refresh, setRefresh] = useState(0);
    const [readVersion, setReadVersion] = useState(changed);
    const content = useRef<HTMLDivElement>(null);
    const [source, setSource] = useState(false);
    const [expanded, setExpanded] = useState(false);
    const [external, setExternal] = useState('');
    const [quoting, setQuoting] = useState(false);
    const quote = async () => {
        if (!view || !content.current) return;
        const selection = selectedText(content.current, text);
        setQuoting(true);
        try {
            await queueSelection(id, tab.reference, selection.text, view.version, selection.range);
            message.success('已引用到当前对话');
        } catch (reason) {
            message.error(reason instanceof Error ? reason.message : '无法加入引用');
        } finally {
            setQuoting(false);
        }
    };
    useEffect(() => {
        if (!view || !blob || view.reference.kind !== 'workspace') return;
        const controller = new AbortController();
        // 切回应用时复核版本，仅提示变化，绝不自动读取新内容。
        const check = async () => {
            const result = await resolveWorkspaceFileApi(id, view.reference, controller.signal);
            if (controller.signal.aborted) return;
            if (result.code !== SUCCESS_CODE || !result.data) setExternal('文件不可访问，请刷新后确认');
            else if (result.data.version !== view.version) setExternal('文件已在外部修改，请刷新预览');
        };
        window.addEventListener('focus', check);
        return () => {
            controller.abort();
            window.removeEventListener('focus', check);
        };
    }, [id, view, blob]);
    const { download, downloading } = useFileDownload(id, tab.reference);
    const positionKey = `${useWorkspacePanelStore.getState().instance}:${id}:${tab.id}`;
    useEffect(() => {
        if (!blob || !content.current) return;
        const element = content.current;
        const anchor = tab.line && !located.has(tab.reference) && element.querySelector('.workspace-code-selected');
        if (anchor) {
            located.add(tab.reference);
            anchor.scrollIntoView({ block: 'center' });
        } else {
            element.scrollTop = readingPosition(positionKey).scroll ?? 0;
        }
        const save = () => rememberPosition(positionKey, { scroll: element.scrollTop });
        element.addEventListener('scroll', save, { passive: true });
        return () => element.removeEventListener('scroll', save);
    }, [blob, positionKey, tab.line, tab.reference]);
    useEffect(() => {
        const controller = new AbortController();
        let cancelled = false;
        let confirmation: { destroy: () => void } | undefined;
        const load = async () => {
            setLoading(true);
            setError('');
            setExternal('');
            setDeclined(false);
            setBlob(undefined);
            setText('');
            setView(undefined);
            try {
                const result = await resolveWorkspaceFileApi(id, tab.reference, controller.signal);
                if (cancelled) return;
                if (result.code !== SUCCESS_CODE || !result.data) throw new Error(result.message ?? '文件解析失败');
                const file = result.data;
                setView(file);
                if (file.tooLarge || file.preview === 'unsupported') return;
                if (file.approvalRequired) {
                    const approved = await new Promise<boolean>((resolve) => {
                        confirmation = modal.confirm({
                            title: '确认读取文件',
                            content: `读取权限要求确认：${file.name}`,
                            okText: '允许本次读取',
                            cancelText: '取消',
                            onOk: () => resolve(true),
                            onCancel: () => resolve(false),
                            afterClose: () => resolve(false)
                        });
                    });
                    if (cancelled) return;
                    if (!approved) {
                        setDeclined(true);
                        return;
                    }
                    const grant = await approveWorkspaceFileApi(id, file.fileId, controller.signal);
                    if (grant.code !== SUCCESS_CODE) throw new Error(grant.message ?? '确认已失效');
                }
                const body = await readWorkspaceFileApi(id, file.fileId, controller.signal);
                const plain = file.preview === 'text' || file.preview === 'markdown' ? await readSourceText(body) : '';
                if (!cancelled) {
                    setBlob(body);
                    setText(plain);
                    setReadVersion(changed);
                }
            } catch (reason) {
                if (!cancelled) setError(reason instanceof Error ? reason.message : '预览失败');
            } finally {
                if (!cancelled) setLoading(false);
            }
        };
        void load();
        return () => {
            cancelled = true;
            controller.abort();
            confirmation?.destroy();
        };
        // 文件变化只提示，不自动替换用户正在阅读的正文。
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [id, tab.id, refresh]);
    useEffect(() => {
        if (!blob || view?.preview !== 'image') return;
        const objectUrl = URL.createObjectURL(blob);
        if (image.current) image.current.src = objectUrl;
        return () => URL.revokeObjectURL(objectUrl);
    }, [blob, view?.preview]);
    const filename = view?.reference.kind === 'workspace' ? view.reference.path : (view?.name ?? '');
    const structured = !tab.line && /\.(csv|json)$/i.test(filename);
    const html = /\.html?$/i.test(filename);
    const rich = view?.preview === 'markdown' || html;
    const code = <SourcePreview text={text} line={tab.line} markdown={view?.preview === 'markdown'} />;
    return (
        <div
            className={expanded ? 'workspace-file-preview is-expanded' : 'workspace-file-preview'}
            onKeyDown={(event) => {
                if (
                    expanded &&
                    event.key === 'Escape' &&
                    !event.defaultPrevented &&
                    !event.nativeEvent.isComposing &&
                    !event.repeat
                ) {
                    event.preventDefault();
                    event.stopPropagation();
                    setExpanded(false);
                }
            }}
        >
            <div className="workspace-preview-actions">
                <span title={tab.reference.kind === 'workspace' ? tab.reference.path : view?.name}>
                    {view?.name ?? tab.reference.name}
                    {view && <small className="workspace-file-size"> · {formatFileSize(view.size)}</small>}
                </span>
                {tab.reference.kind === 'workspace' && (
                    <Button
                        size="small"
                        onClick={() =>
                            void findEntry(id, tab.reference)
                                .then(setHistory)
                                .catch((e) => message.error(e.message))
                        }
                    >
                        历史版本
                    </Button>
                )}
                {view?.reference.kind === 'workspace' && (!view.approvalRequired || blob) && (
                    <Dropdown
                        trigger={['click']}
                        menu={{
                            items: [
                                { key: 'copy', label: '复制文件路径' },
                                ...(window.zhuixun?.revealFile ? [{ key: 'reveal', label: '在文件夹中显示' }] : [])
                            ],
                            onClick: async ({ key }) => {
                                try {
                                    if (key === 'copy' && view.reference.kind === 'workspace') {
                                        await navigator.clipboard.writeText(view.reference.path);
                                        message.success('已复制文件路径');
                                    } else if (!(await window.zhuixun?.revealFile?.(id, view.fileId)))
                                        message.error('无法定位，请刷新后重试');
                                } catch {
                                    message.error('文件操作失败');
                                }
                            }
                        }}
                    >
                        <Button size="small">更多</Button>
                    </Dropdown>
                )}
                {history && (
                    <Versions
                        entry={history}
                        onClose={() => setHistory(undefined)}
                        onSaved={() => setRefresh((v) => v + 1)}
                    />
                )}
                <Button size="small" aria-pressed={expanded} onClick={() => setExpanded(!expanded)}>
                    {expanded ? '退出全屏' : '全屏'}
                </Button>
                <Button size="small" disabled={loading || downloading} onClick={() => setRefresh((value) => value + 1)}>
                    {declined ? '重新读取' : error ? '重试' : '刷新'}
                </Button>
                {view && (
                    <Button size="small" loading={downloading} disabled={loading} onClick={() => void download()}>
                        下载
                    </Button>
                )}
                {text && (
                    <Button
                        size="small"
                        onClick={() =>
                            void navigator.clipboard
                                .writeText(text)
                                .then(() => message.success('已复制'))
                                .catch(() => message.error('复制失败'))
                        }
                    >
                        复制
                    </Button>
                )}
            </div>
            {text && (
                <div className="workspace-source-controls">
                    {rich && !tab.line && (
                        <Button size="small" onClick={() => setSource(!source)}>
                            {source ? '查看排版' : '源码与搜索'}
                        </Button>
                    )}
                    {!standalone && tab.reference.kind === 'workspace' && (
                        <Button
                            size="small"
                            loading={quoting}
                            onMouseDown={(event) => event.preventDefault()}
                            onClick={() => void quote()}
                        >
                            引用选区
                        </Button>
                    )}
                </div>
            )}
            {(external || changed !== readVersion) && (
                <Alert type="info" title={external || '文件已更新，请刷新预览'} />
            )}
            {blob && (view?.preview === 'xlsx' || view?.preview === 'docx') && (
                <Suspense fallback={<LoadingState title="正在准备文档预览" />}>
                    <OfficePreview type={view.preview} blob={blob} />
                </Suspense>
            )}
            {declined && <Alert type="info" title="已取消读取" />}
            {error && <Alert type="error" title="无法预览文件" description={error} />}
            {loading && <LoadingState title="正在加载预览" />}
            {view?.tooLarge && (
                <Alert
                    type="warning"
                    title="文件超过预览大小限制"
                    description={`文件 ${(view.size / 1024 ** 2).toFixed(2)} MiB，上限 ${view.limit / 1024 ** 2} MiB`}
                />
            )}
            {view?.preview === 'unsupported' && <Alert type="info" title="暂不支持该文件类型的富预览" />}
            {blob && view?.preview === 'image' && (
                <ImagePreview imageRef={image} name={view.name} positionKey={positionKey} />
            )}
            {blob && view?.preview === 'pdf' && (
                <Suspense fallback={<LoadingState title="正在准备 PDF 预览" />}>
                    <PdfPreview blob={blob} positionKey={positionKey} />
                </Suspense>
            )}
            {blob && (view?.preview === 'text' || view?.preview === 'markdown') && (
                <div className="workspace-preview-content" ref={content}>
                    {text && html && !source && !tab.line && (
                        <Suspense fallback={<LoadingState title="正在准备静态阅读" />}>
                            <StaticHtml text={text} />
                        </Suspense>
                    )}
                    {text && !source && !tab.line && view?.preview === 'markdown' && (
                        <FileTurnContext.Provider value={tab.reference.turnId}>
                            <StreamingMarkdown text={text} safeFile />
                        </FileTurnContext.Provider>
                    )}
                    {blob && !text && (view?.preview === 'text' || view?.preview === 'markdown') && (
                        <p role="status" className="workspace-empty">
                            文件内容为空
                        </p>
                    )}
                    {!!text &&
                        (!rich || source || !!tab.line) &&
                        (structured ? (
                            <StructuredPreview filename={filename} text={text}>
                                {code}
                            </StructuredPreview>
                        ) : (
                            code
                        ))}
                </div>
            )}
        </div>
    );
}
function ImagePreview({
    imageRef,
    name,
    positionKey
}: {
    imageRef: React.RefObject<HTMLImageElement | null>;
    name: string;
    positionKey: string;
}) {
    const [scale, setScale] = useState(readingPosition(positionKey).scale ?? 1);
    const [imageError, setImageError] = useState(false);
    const [ready, setReady] = useState(false);
    const viewport = useMediaScroll(positionKey, ready);
    const zoom = (next: number) => {
        setScale(next);
        rememberPosition(positionKey, { scale: next });
    };
    return (
        <div className="workspace-image">
            {!imageError && (
                <div className="workspace-preview-actions">
                    <Button size="small" disabled={!ready || scale <= 0.25} onClick={() => zoom(scale - 0.25)}>
                        缩小
                    </Button>
                    <Button size="small" disabled={!ready || scale === 1} onClick={() => zoom(1)}>
                        适应面板
                    </Button>
                    <Button size="small" disabled={!ready || scale >= 4} onClick={() => zoom(scale + 0.25)}>
                        放大
                    </Button>
                    <span role="status">{Math.round(scale * 100)}%</span>
                </div>
            )}
            <div className="workspace-preview-content" ref={viewport} aria-busy={!ready && !imageError}>
                {imageError ? (
                    <Alert type="error" title="图片预览失败" description="无法解码图片，请检查文件格式或刷新重试。" />
                ) : (
                    <img
                        draggable={false}
                        ref={imageRef}
                        alt={name}
                        onLoad={() => setReady(true)}
                        onError={() => setImageError(true)}
                        // 图片需同时受两个可用尺寸约束，否则竖图「适应面板」时仍须滚动。
                        style={{
                            width: `${scale * 100}%`,
                            height: `${scale * 100}%`,
                            maxWidth: 'none',
                            maxHeight: 'none'
                        }}
                    />
                )}
            </div>
        </div>
    );
}
