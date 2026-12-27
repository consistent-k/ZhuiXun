import { Button, Input, InputNumber } from 'antd';
import { CircleX } from 'lucide-react';
import type { PDFDocumentProxy } from 'pdfjs-dist';
import { useEffect, useRef, useState } from 'react';

import { pdfSize } from './pdf-size';

interface NavigationProps {
    pdf: PDFDocumentProxy;
    page: number;
    jump: (page: number) => void;
}

/** 只加载当前页附近的缩略图，翻页后撤销离屏渲染。 */
function Thumbnail({ pdf, page, jump, active }: NavigationProps & { active: boolean }) {
    const canvas = useRef<HTMLCanvasElement>(null);
    useEffect(() => {
        let cancelled = false;
        let task: ReturnType<Awaited<ReturnType<PDFDocumentProxy['getPage']>>['render']> | undefined;
        void pdf
            .getPage(page)
            .then(async (item) => {
                if (cancelled || !canvas.current) return;
                const base = item.getViewport({ scale: 1 });
                const size = pdfSize(base.width, base.height, Math.min(120, (120 * base.width) / base.height), 1);
                const viewport = item.getViewport({ scale: size.scale });
                canvas.current.width = Math.max(1, Math.floor(viewport.width));
                canvas.current.height = Math.max(1, Math.floor(viewport.height));
                task = item.render({ canvas: canvas.current, viewport });
                await task.promise;
            })
            .catch(() => {
                /* 缩略图失败仍可用页码跳转，主画布独立处理错误。 */
            });
        return () => {
            cancelled = true;
            task?.cancel();
        };
    }, [pdf, page]);
    return (
        <button
            type="button"
            aria-label={'前往第 ' + page + ' 页'}
            aria-current={active ? 'page' : undefined}
            onClick={() => jump(page)}
        >
            <canvas ref={canvas} aria-hidden="true" />
            {page}
        </button>
    );
}

export default function PdfNavigation({ pdf, page, jump }: NavigationProps) {
    const [thumbnails, setThumbnails] = useState(false);
    const [query, setQuery] = useState('');
    const [searching, setSearching] = useState(false);
    const [status, setStatus] = useState('');
    const searchTask = useRef<AbortController | null>(null);
    useEffect(() => () => searchTask.current?.abort(), []);
    const search = async () => {
        const keyword = query.trim().toLowerCase();
        if (!keyword || searchTask.current) return;
        const task = new AbortController();
        searchTask.current = task;
        setSearching(true);
        try {
            for (let i = 0; i < pdf.numPages; i++) {
                const n = ((page - 1 + i + (status ? 1 : 0)) % pdf.numPages) + 1;
                const item = await pdf.getPage(n);
                if (task.signal.aborted) return;
                const content = await item.getTextContent();
                if (task.signal.aborted) return;
                const text = content.items.map((part) => ('str' in part ? part.str : '')).join('');
                const index = text.toLowerCase().indexOf(keyword);
                if (index >= 0) {
                    setStatus('第 ' + n + ' 页 · ' + text.slice(Math.max(0, index - 10), index + keyword.length + 12));
                    if (page !== n) jump(n);
                    return;
                }
            }
            setStatus('未找到匹配文本');
        } catch {
            if (!task.signal.aborted) setStatus('无法提取文字');
        } finally {
            if (!task.signal.aborted) {
                setSearching(false);
                searchTask.current = null;
            }
        }
    };
    return (
        <>
            <div className="workspace-source-controls">
                <Button size="small" aria-pressed={thumbnails} onClick={() => setThumbnails(!thumbnails)}>
                    缩略图
                </Button>
                <InputNumber
                    key={page}
                    size="small"
                    style={{ width: 70 }}
                    min={1}
                    max={pdf.numPages}
                    precision={0}
                    aria-label="跳转页码"
                    defaultValue={page}
                    onPressEnter={(event) => {
                        const next = Number(event.currentTarget.value);
                        if (Number.isInteger(next) && next >= 1 && next <= pdf.numPages && next !== page) jump(next);
                    }}
                />
                <Input
                    size="small"
                    allowClear={{ clearIcon: <CircleX /> }}
                    placeholder="搜索 PDF 文本"
                    aria-label="搜索 PDF 文本"
                    value={query}
                    maxLength={128}
                    onChange={(event) => {
                        searchTask.current?.abort();
                        searchTask.current = null;
                        setSearching(false);
                        setQuery(event.target.value);
                        setStatus('');
                    }}
                    onPressEnter={() => void search()}
                />
                <Button size="small" loading={searching} disabled={!query.trim()} onClick={() => void search()}>
                    {status ? '下一页匹配' : '搜索'}
                </Button>
                {!!status && <small role="status">{status}</small>}
            </div>
            {thumbnails && (
                <div className="workspace-thumbnails">
                    {[page - 1, page, page + 1]
                        .filter((n) => n > 0 && n <= pdf.numPages)
                        .map((n) => (
                            <Thumbnail key={n} page={n} pdf={pdf} jump={jump} active={n === page} />
                        ))}
                </div>
            )}
        </>
    );
}
