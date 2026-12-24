import { MinusOutlined, PlusOutlined } from '@ant-design/icons';
import { Alert, Button } from 'antd';
import { getDocument, GlobalWorkerOptions, type PDFDocumentProxy } from 'pdfjs-dist';
import workerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import { useEffect, useRef, useState } from 'react';

import { pdfSize } from './pdf-size';
import PdfNavigation from './PdfNavigation';
import { readingPosition, rememberPosition } from './reading-state';
import { useMediaScroll } from './useMediaScroll';

GlobalWorkerOptions.workerSrc = workerUrl;

/** PDF 按页解码，切走时取消任务和释放 worker，不挂载隐藏整本文档。 */
export default function PdfPreview({ blob, positionKey }: { blob: Blob; positionKey: string }) {
    const [document, setDocument] = useState<PDFDocumentProxy>();
    const [page, setPage] = useState(1);
    const [zoom, setZoom] = useState(() => readingPosition(positionKey).scale ?? 1);
    const [width, setWidth] = useState(0);
    const [rendered, setRendered] = useState('');
    const [error, setError] = useState('');
    const canvas = useRef<HTMLCanvasElement>(null);
    const renderKey = `${page}:${width}:${zoom}`;
    const ready = rendered === renderKey;
    const viewport = useMediaScroll(positionKey, ready);
    const changeZoom = (next: number) => {
        const el = viewport.current;
        if (!el || !ready) return;
        // 缩放时以可视区域中心为锚点，重绘后由阅读位置恢复，避免跳回页首。
        const ratio = next / zoom;
        const offset = (start: number, size: number) => Math.max(0, (start + size / 2) * ratio - size / 2);
        rememberPosition(positionKey, {
            scale: next,
            left: next === 1 ? 0 : offset(el.scrollLeft, el.clientWidth),
            scroll: offset(el.scrollTop, el.clientHeight)
        });
        setZoom(next);
    };
    const changePage = (next: number) => {
        if (next === page && !error) return;
        setError('');
        setRendered('');
        setPage(next);
        rememberPosition(positionKey, { page: next, scroll: 0, left: 0 });
    };

    useEffect(() => {
        if (!viewport.current) return;
        const observer = new ResizeObserver(([entry]) => setWidth(Math.floor(entry.contentRect.width)));
        observer.observe(viewport.current);
        return () => observer.disconnect();
    }, [viewport]);

    useEffect(() => {
        let cancelled = false;
        let loading: ReturnType<typeof getDocument> | undefined;
        void blob
            .arrayBuffer()
            .then(async (data) => {
                if (cancelled) return;
                loading = getDocument({ data: new Uint8Array(data) });
                const pdf = await loading.promise;
                if (cancelled) return;
                // 同一路径可能已替换为更短的文档，不能直接请求旧页码。
                const previous = readingPosition(positionKey).page ?? 1;
                const next = Math.min(previous, pdf.numPages);
                if (previous !== next) rememberPosition(positionKey, { page: next, scroll: 0, left: 0 });
                setPage(next);
                setDocument(pdf);
            })
            .catch((reason: unknown) => {
                if (!cancelled)
                    setError(
                        reason instanceof Error && reason.name === 'PasswordException'
                            ? '此 PDF 需要密码，请下载后打开。'
                            : '无法加载 PDF，请检查文件格式或刷新重试。'
                    );
            });
        return () => {
            cancelled = true;
            void loading?.destroy();
        };
    }, [blob, positionKey]);

    useEffect(() => {
        if (!document || !canvas.current || width <= 0) return;
        let cancelled = false;
        let render: ReturnType<Awaited<ReturnType<PDFDocumentProxy['getPage']>>['render']> | undefined;
        void document
            .getPage(page)
            .then(async (pdfPage) => {
                if (cancelled || !canvas.current) return;
                const base = pdfPage.getViewport({ scale: 1 });
                const size = pdfSize(base.width, base.height, width, window.devicePixelRatio, zoom);
                const target = pdfPage.getViewport({ scale: size.scale });
                canvas.current.width = Math.max(1, Math.floor(target.width));
                canvas.current.height = Math.max(1, Math.floor(target.height));
                canvas.current.style.width = `${size.display}px`;
                render = pdfPage.render({ canvas: canvas.current, viewport: target });
                await render.promise;
                if (!cancelled) setRendered(renderKey);
            })
            .catch(() => {
                if (!cancelled) setError('此页无法显示，请刷新重试或下载后查看。');
            });
        return () => {
            cancelled = true;
            render?.cancel();
        };
    }, [document, page, width, zoom, renderKey]);

    return (
        <div className="workspace-pdf">
            {(!error || document) && (
                <div className="workspace-preview-actions">
                    <div className="workspace-pdf-controls">
                        <Button size="small" disabled={!document || page <= 1} onClick={() => changePage(page - 1)}>
                            上一页
                        </Button>
                        <span role="status">
                            {page} / {document?.numPages ?? '…'}
                        </span>
                        <Button
                            size="small"
                            disabled={!document || page >= document.numPages}
                            onClick={() => changePage(page + 1)}
                        >
                            下一页
                        </Button>
                    </div>
                    <div className="workspace-pdf-controls">
                        <Button
                            size="small"
                            aria-label="缩小 PDF"
                            icon={<MinusOutlined />}
                            disabled={!ready || zoom <= 1}
                            onClick={() => changeZoom(zoom - 0.25)}
                        />
                        <Button
                            size="small"
                            title="恢复适宽"
                            aria-label={`当前缩放 ${zoom * 100}%，恢复适宽`}
                            disabled={!ready || zoom === 1}
                            onClick={() => changeZoom(1)}
                        >
                            {zoom === 1 ? '适宽' : zoom * 100 + '%'}
                        </Button>
                        <Button
                            size="small"
                            aria-label="放大 PDF"
                            icon={<PlusOutlined />}
                            disabled={!ready || zoom >= 3}
                            onClick={() => changeZoom(zoom + 0.25)}
                        />
                    </div>
                </div>
            )}
            {document && <PdfNavigation pdf={document} page={page} jump={changePage} />}
            <div className="workspace-preview-content" ref={viewport} aria-busy={!ready && !error}>
                {error ? (
                    <Alert type="error" title="PDF 预览失败" description={error} />
                ) : (
                    <>
                        {!ready && <p role="status">正在加载 PDF…</p>}
                        <canvas
                            ref={canvas}
                            style={{ visibility: ready ? 'visible' : 'hidden' }}
                            aria-label={`PDF 第 ${page} 页`}
                        />
                    </>
                )}
            </div>
        </div>
    );
}
