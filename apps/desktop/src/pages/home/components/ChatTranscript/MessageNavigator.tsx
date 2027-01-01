import type { UIMessage } from 'ai';
import { useState } from 'react';

import { markerRanges, preview } from './window';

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
    const range = open === undefined ? undefined : ranges[open];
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
                        {open === i && range && (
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
                                {prompts.slice(start, end).map((index, n) => (
                                    <button type="button" key={messages[index].id} onClick={() => choose(start + n)}>
                                        <small>{start + n + 1}</small>
                                        <span>{preview(messages[index])}</span>
                                    </button>
                                ))}
                            </div>
                        )}
                    </div>
                );
            })}
        </nav>
    );
}
