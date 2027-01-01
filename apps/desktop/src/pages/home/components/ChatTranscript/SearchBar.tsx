import type { UIMessage } from 'ai';
import { Button, Input } from 'antd';
import { ArrowUpToLine, ChevronDown, ChevronUp, CircleX, Search, X } from 'lucide-react';
import { useLayoutEffect, useMemo, useState } from 'react';

import { searchMessages } from './search';

export function SearchBar({
    initial,
    messages,
    jump,
    close
}: {
    initial?: { query: string; messageId: string };
    messages: UIMessage[];
    jump: (id: string | undefined, query: string) => void;
    close: () => void;
}) {
    const [query, setQuery] = useState(initial?.query ?? '');
    const [offset, setOffset] = useState<number | null>(null);
    const hits = useMemo(() => searchMessages(messages, query), [messages, query]);
    const initialIndex =
        initial && query === initial.query && offset === null
            ? hits.findIndex((i) => messages[i].id === initial.messageId)
            : -1;
    const index = hits.length ? Math.min(offset ?? Math.max(0, initialIndex), hits.length - 1) : 0;
    const target = messages[hits[index]]?.id;
    // 空关键词时仅提供问题导航，不改变打开查找之前的阅读位置。
    useLayoutEffect(() => {
        // 未选择问题时不触发定位，避免清空关键词后的 effect 覆盖“跳到开头”。
        if (!query.trim() && offset === null) return;
        jump(target, target == null ? '' : query);
    }, [target, query, jump, offset]);
    const move = (by: number) => {
        if (!hits.length) return;
        const next =
            offset === null && !query.trim()
                ? by > 0
                    ? 0
                    : hits.length - 1
                : (index + by + hits.length) % hits.length;
        setOffset(next);
        if (offset === next) jump(messages[hits[next]]?.id, query);
    };
    return (
        <div className="transcript-search" role="search" aria-label="查找当前对话">
            <Input
                autoFocus
                id="chat-find"
                prefix={<Search />}
                variant="borderless"
                placeholder="搜索消息或附件"
                aria-label="搜索消息或附件"
                allowClear={{ clearIcon: <CircleX /> }}
                value={query}
                onChange={(e) => {
                    if (!e.target.value.trim()) jump(undefined, '');
                    setQuery(e.target.value);
                    setOffset(null);
                }}
                onKeyDown={(e) => {
                    if (e.nativeEvent.isComposing || e.keyCode === 229) return;
                    if (e.key === 'Escape') {
                        e.preventDefault();
                        e.stopPropagation();
                        close();
                    }
                    if (e.key === 'Enter') {
                        e.preventDefault();
                        move(e.shiftKey ? -1 : 1);
                    }
                }}
            />
            <span role="status">
                {query.trim()
                    ? hits.length
                        ? `${index + 1} / ${hits.length}`
                        : '无匹配'
                    : offset !== null && hits.length
                      ? `问题 ${index + 1} / ${hits.length}`
                      : `${hits.length} 个问题`}
            </span>
            <Button
                type="text"
                size="small"
                icon={<ArrowUpToLine />}
                title="跳到开头"
                aria-label="跳到开头"
                disabled={!messages.length}
                onClick={() => {
                    setOffset(null);
                    setQuery('');
                    jump(messages[0]?.id, '');
                }}
            />
            {[-1, 1].map((by) => {
                const name = (by === 1 ? '下一' : '上一') + (query.trim() ? '条匹配' : '个问题');
                return (
                    <Button
                        key={by}
                        type="text"
                        size="small"
                        aria-label={name}
                        title={name}
                        icon={by === 1 ? <ChevronDown /> : <ChevronUp />}
                        disabled={!hits.length}
                        onClick={() => move(by)}
                    />
                );
            })}
            <Button type="text" size="small" icon={<X />} aria-label="关闭查找" onClick={close} />
        </div>
    );
}
