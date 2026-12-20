import type { WorkspaceFileView } from '@zhuixun/shared';
import { Alert, App, Button } from 'antd';
import { lazy, Suspense, useEffect, useMemo, useRef, useState } from 'react';

import { formatFileSize } from '@/chat/file-size';
import { LoadingState } from '@/components/ContentState';
import { SUCCESS_CODE } from '@/constant/code';
import {
    approveWorkspaceFileApi,
    downloadWorkspaceFileApi,
    readWorkspaceFileApi,
    resolveWorkspaceFileApi
} from '@/services/workspace';
import { useWorkspacePanelStore, type FileTab } from '@/stores/workspacePanelStore';
import { API_BASE_URL } from '@/utils/request';

import { StreamingMarkdown } from '../StreamingMarkdown';

import { FileTurnContext } from './file-reference';
import { readingPosition, rememberPosition } from './reading-state';
import { textBlocks } from './text-blocks';
import { useMediaScroll } from './useMediaScroll';

// 同一个标签切回时恢复阅读位置，只有显式点击文件链接产生的新引用才重新定位。
const located = new WeakSet<object>();

const PdfPreview = lazy(() => import('./PdfPreview'));

/** 单个活动文件的独立加载周期，卸载即取消；正文不进入全局持久状态。 */
export function FilePreview({ id, tab, changed }: { id: string; tab: FileTab; changed: string }) {
    const { modal, message } = App.useApp();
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
    const blocks = useMemo(
        () => (text && view?.preview === 'text' ? textBlocks(text, tab.line) : []),
        [text, tab.line, view?.preview]
    );
    const downloadTask = useRef<AbortController | null>(null);
    const [downloading, setDownloading] = useState(false);
    useEffect(() => () => downloadTask.current?.abort(), []);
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
                const plain = file.preview === 'text' || file.preview === 'markdown' ? await body.text() : '';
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
    const download = async () => {
        // React 更新按钮前可能已发生第二次点击。关闭标签或切换文件后撤销本次下载的请求和确认框。
        if (downloadTask.current) return;
        const controller = new AbortController();
        const { signal } = controller;
        downloadTask.current = controller;
        setDownloading(true);
        try {
            const resolved = await resolveWorkspaceFileApi(id, tab.reference, signal);
            if (signal.aborted) return;
            if (resolved.code !== SUCCESS_CODE || !resolved.data) throw new Error(resolved.message ?? '文件解析失败');
            const file = resolved.data;
            if (file.approvalRequired) {
                const allowed = await new Promise<boolean>((resolve) => {
                    const dialog = modal.confirm({
                        title: '确认下载文件',
                        content: file.name,
                        onOk: () => resolve(true),
                        onCancel: () => resolve(false),
                        afterClose: () => resolve(false)
                    });
                    signal.addEventListener(
                        'abort',
                        () => {
                            dialog.destroy();
                            resolve(false);
                        },
                        { once: true }
                    );
                });
                if (!allowed || signal.aborted) return;
                const approved = await approveWorkspaceFileApi(id, file.fileId, signal);
                if (signal.aborted) return;
                if (approved.code !== SUCCESS_CODE) throw new Error(approved.message ?? '确认失败');
            }
            const result = await downloadWorkspaceFileApi(id, file.fileId, signal);
            if (signal.aborted) return;
            if (result.code !== SUCCESS_CODE || !result.data) throw new Error(result.message ?? '下载失败');
            const anchor = document.createElement('a');
            anchor.href = `${API_BASE_URL}${result.data.url}`;
            anchor.download = file.name;
            anchor.referrerPolicy = 'no-referrer';
            anchor.click();
        } catch (reason) {
            if (!signal.aborted) message.error(reason instanceof Error ? reason.message : '下载失败');
        } finally {
            downloadTask.current = null;
            if (!signal.aborted) setDownloading(false);
        }
    };
    return (
        <div className="workspace-file-preview">
            <div className="workspace-preview-actions">
                <span title={tab.reference.kind === 'workspace' ? tab.reference.path : view?.name}>
                    {view?.name ?? tab.reference.name}
                    {view && <small className="workspace-file-size"> · {formatFileSize(view.size)}</small>}
                </span>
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
            {changed !== readVersion && <Alert type="info" title="文件已更新，请刷新预览" />}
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
                    {blob && text && view?.preview === 'markdown' && (
                        <FileTurnContext.Provider value={tab.reference.turnId}>
                            <StreamingMarkdown text={text} safeFile />
                        </FileTurnContext.Provider>
                    )}
                    {blob && !text && (view?.preview === 'text' || view?.preview === 'markdown') && (
                        <p role="status" className="workspace-empty">
                            文件内容为空
                        </p>
                    )}
                    {blocks.length > 0 && (
                        <pre className="workspace-code">
                            {blocks.map(({ line, numbers, body }) => (
                                <div
                                    key={line}
                                    data-line={line}
                                    className={tab.line === line ? 'workspace-code-selected' : undefined}
                                >
                                    <span aria-hidden="true" className="workspace-line-number">
                                        {numbers}
                                    </span>
                                    <span>{body}</span>
                                </div>
                            ))}
                        </pre>
                    )}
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
                        ref={imageRef}
                        alt={name}
                        onLoad={() => setReady(true)}
                        onError={() => setImageError(true)}
                        style={{ width: `${scale * 100}%`, maxWidth: 'none' }}
                    />
                )}
            </div>
        </div>
    );
}
