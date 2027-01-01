import type { UIMessage } from 'ai';
import { useState } from 'react';

import { markerRanges, preview } from './window';

const pageSize = 10;

// 矮窗口的一格可能包含上千轮。按页挂载，给键盘用户保留直接到首尾的入口。
function PreviewPage({
    start,
    end,
    prompts,
    messages,
    choose
}: {
    start: number;
    end: number;
    prompts: number[];
    messages: UIMessage[];
    choose: (index: number) => void;
}) {
    const [page, setPage] = useState(0);
    // 原生 disabled 会让刚点击的翻页按钮失焦，触发导航栏 onBlur 关闭预览。
    const last = Math.ceil((end - start) / pageSize) - 1;
    const offset = start + page * pageSize;
    return (
        <>
            {last > 0 && (
                <div className="prompt-pages">
                    <button type="button" aria-label="第一页" aria-disabled={!page} onClick={() => setPage(0)}>
                        «
                    </button>
                    <button
                        type="button"
                        aria-label="上一页"
                        aria-disabled={!page}
                        onClick={() => setPage(Math.max(0, page - 1))}
                    >
                        ‹
                    </button>
                    <small aria-live="polite">
                        {page + 1} / {last + 1}
                    </small>
                    <button
                        type="button"
                        aria-label="下一页"
                        aria-disabled={page === last}
                        onClick={() => setPage(Math.min(last, page + 1))}
                    >
                        ›
                    </button>
                    <button
                        type="button"
                        aria-label="最后一页"
                        aria-disabled={page === last}
                        onClick={() => setPage(last)}
                    >
                        »
                    </button>
                </div>
            )}
            <div className="prompt-options" key={page}>
                {prompts.slice(offset, Math.min(end, offset + pageSize)).map((index, n) => (
                    <button type="button" key={messages[index].id} onClick={() => choose(offset + n)}>
                        <small>{offset + n + 1}</small>
                        <span>{preview(messages[index])}</span>
                    </button>
                ))}
            </div>
        </>
    );
}

export function MessageNavigator({
    height,
    prompts,
    messages,
    current,
    jump
}: {
    height: number;
    prompts: number[];
    messages: UIMessage[];
    current: number;
    jump: (id: string) => void;
}) {
    const [open, setOpen] = useState<number>();
    const ranges = markerRanges(prompts.length, height);
    if (!ranges.length || height < 140) return null;
    const choose = (index: number) => {
        setOpen(undefined);
        jump(messages[prompts[index]].id);
    };
    const maxHeight = Math.min(280, height - 24);
    return (
        <nav
            className="prompt-nav"
            aria-label="提问导航"
            onMouseLeave={() => setOpen(undefined)}
            onBlur={(event) => {
                if (!event.currentTarget.contains(event.relatedTarget)) setOpen(undefined);
            }}
            onKeyDown={(event) => {
                if (event.key === 'Escape') {
                    event.stopPropagation();
                    setOpen(undefined);
                }
            }}
        >
            {ranges.map(({ start, end }, i) => {
                const active = current >= start && current < end;
                const single = end === start + 1;
                return (
                    <div key={start} onMouseEnter={() => setOpen(i)}>
                        <button
                            type="button"
                            className={ranges.length >= 10 && (i + 1) % 5 === 0 ? 'tick tick-major' : 'tick'}
                            aria-current={active ? 'location' : undefined}
                            aria-label={
                                single
                                    ? '第 ' + (start + 1) + ' 轮 ' + preview(messages[prompts[start]])
                                    : '第 ' + (start + 1) + ' 至 ' + end + ' 轮'
                            }
                            aria-expanded={open === i}
                            onFocus={() => setOpen(i)}
                            onClick={() => (single ? choose(start) : setOpen(i))}
                        />
                        {open === i && (
                            <div
                                className="prompt-preview"
                                style={{
                                    maxHeight,
                                    top: Math.min(
                                        Math.max(
                                            i * 12 + 6,
                                            (ranges.length * 12 - height + (single ? 84 : maxHeight)) / 2 + 12
                                        ),
                                        (ranges.length * 12 + height - (single ? 84 : maxHeight)) / 2 - 12
                                    ),
                                    transform: 'translateY(-50%)'
                                }}
                            >
                                <PreviewPage
                                    key={start + '-' + end}
                                    start={start}
                                    end={end}
                                    prompts={prompts}
                                    messages={messages}
                                    choose={choose}
                                />
                            </div>
                        )}
                    </div>
                );
            })}
        </nav>
    );
}
