import { Button, Input, Select } from 'antd';
import { ChevronDown, ChevronUp, Search } from 'lucide-react';
import { type ReactNode, useEffect, useMemo, useRef, useState } from 'react';

import { sourceIndex, splitSyntax } from './source';
import type { SyntaxRange } from './syntax';
import { textBlocks } from './text-blocks';

const emptyRanges: SyntaxRange[] = [];
function highlight(body: string, ranges: SyntaxRange[]) {
    if (!ranges.length) return body;
    const parts: ReactNode[] = [];
    let offset = 0;
    for (const { start, end, kind } of ranges) {
        if (start > offset) parts.push(body.slice(offset, start));
        parts.push(
            <span key={start} className={'syntax-' + kind}>
                {body.slice(start, end)}
            </span>
        );
        offset = end;
    }
    parts.push(body.slice(offset));
    return parts;
}

export default function SourcePreview({
    text,
    filename,
    reference,
    line,
    markdown,
    searching
}: {
    searching: boolean;
    text: string;
    filename: string;
    reference: object;
    line?: number;
    markdown: boolean;
}) {
    const [highlighted, setHighlighted] = useState<{ text: string; filename: string; ranges: SyntaxRange[] }>();
    // 异步结果只用于对应正文，切换时首帧立即显示纯文本。
    const ranges = highlighted?.text === text && highlighted.filename === filename ? highlighted.ranges : emptyRanges;
    useEffect(() => {
        let worker: Worker | undefined;
        let timer: number;
        const stop = () => {
            window.clearTimeout(timer);
            if (!worker) return;
            worker.onmessage = null;
            worker.onerror = null;
            worker.terminate();
            worker = undefined;
        };
        try {
            worker = new Worker(new URL('./syntax.worker.ts', import.meta.url), { type: 'module' });
            worker.onmessage = ({ data }: MessageEvent<SyntaxRange[]>) => {
                setHighlighted({ text, filename, ranges: data });
                stop();
            };
            worker.onerror = stop;
            // 正则分词可能长期占用 CPU。限制单次计算时间，源码和搜索不依赖分词。
            timer = window.setTimeout(stop, 2000);
            worker.postMessage({ text, filename });
        } catch {
            stop();
        }
        return stop;
    }, [text, filename]);
    const [keyword, setQuery] = useState('');
    const query = searching ? keyword : '';
    const [index, setIndex] = useState(0);
    const [jump, setJump] = useState<number>();
    // 复用同一文件的读取授权和高亮结果，但新链接必须优先于此前的目录或搜索定位。
    const [previous, setPrevious] = useState(reference);
    if (previous !== reference) {
        setPrevious(reference);
        setJump(undefined);
        setQuery('');
        setIndex(0);
    }
    const content = useRef<HTMLPreElement>(null);
    const { matches, outline } = useMemo(() => sourceIndex(text, query, markdown), [text, query, markdown]);
    const active = query.trim() ? matches[index] : (jump ?? line);
    const blocks = useMemo(() => textBlocks(text, active), [text, active]);
    const colors = useMemo(() => splitSyntax(blocks, ranges), [blocks, ranges]);
    useEffect(() => {
        if (active && (query.trim() || jump))
            content.current?.querySelector('.workspace-code-selected')?.scrollIntoView({ block: 'center' });
    }, [active, query, jump]);
    const next = (delta: number) => setIndex((index + delta + matches.length) % Math.max(1, matches.length));
    return (
        <>
            {searching && (
                <div className="workspace-source-controls">
                    {outline.length > 0 && (
                        <Select
                            size="small"
                            aria-label="目录"
                            placeholder="目录"
                            value={undefined}
                            popupMatchSelectWidth={false}
                            options={outline}
                            onChange={(n: number) => {
                                setQuery('');
                                setJump(n);
                            }}
                        />
                    )}
                    <Input
                        size="small"
                        autoFocus
                        allowClear
                        prefix={<Search size={14} />}
                        aria-label="搜索内容"
                        placeholder="搜索内容"
                        value={query}
                        onChange={(event) => {
                            setQuery(event.target.value);
                            setIndex(0);
                        }}
                        onPressEnter={(event) => next(event.shiftKey ? -1 : 1)}
                    />
                    {query.trim() && (
                        <>
                            <small>
                                {matches.length ? index + 1 : 0}/{matches.length} 行
                            </small>
                            {[-1, 1].map((delta) => (
                                <Button
                                    key={delta}
                                    type="text"
                                    size="small"
                                    aria-label={delta === 1 ? '下一处' : '上一处'}
                                    icon={delta === 1 ? <ChevronDown size={15} /> : <ChevronUp size={15} />}
                                    disabled={matches.length < 2}
                                    onClick={() => next(delta)}
                                />
                            ))}
                        </>
                    )}
                </div>
            )}
            <pre
                ref={content}
                className={blocks.every((b) => !b.numbers.includes('\n')) ? 'workspace-code wrap' : 'workspace-code'}
            >
                {blocks.map(({ line: n, numbers, body }, i) => (
                    <div key={n} data-line={n} className={active === n ? 'workspace-code-selected' : undefined}>
                        <span aria-hidden="true" className="workspace-line-number">
                            {numbers}
                        </span>
                        <span>{highlight(body, colors[i])}</span>
                    </div>
                ))}
            </pre>
        </>
    );
}
