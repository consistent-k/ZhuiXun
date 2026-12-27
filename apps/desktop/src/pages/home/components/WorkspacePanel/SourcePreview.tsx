import { Button, Input, Select } from 'antd';
import { CircleX } from 'lucide-react';
import { memo, useEffect, useMemo, useRef, useState } from 'react';

import { codeTokens, sourceIndex } from './source';
import { textBlocks } from './text-blocks';

const Highlight = memo(function Highlight({ body }: { body: string }) {
    return codeTokens(body).map((t) =>
        t.kind ? (
            <span key={t.offset} className={'syntax-' + t.kind}>
                {t.value}
            </span>
        ) : (
            t.value
        )
    );
});

export default function SourcePreview({ text, line, markdown }: { text: string; line?: number; markdown: boolean }) {
    const [query, setQuery] = useState('');
    const [index, setIndex] = useState(0);
    const [jump, setJump] = useState<number>();
    const content = useRef<HTMLPreElement>(null);
    const { matches, outline } = useMemo(() => sourceIndex(text, query, markdown), [text, query, markdown]);
    const active = query.trim() ? matches[index] : (jump ?? line);
    const blocks = useMemo(() => textBlocks(text, active), [text, active]);
    useEffect(() => {
        if (active && (query.trim() || jump))
            content.current?.querySelector('.workspace-code-selected')?.scrollIntoView({ block: 'center' });
    }, [active, query, jump]);
    const next = () => setIndex((index + 1) % Math.max(1, matches.length));
    return (
        <>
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
                    allowClear={{ clearIcon: <CircleX /> }}
                    aria-label="搜索内容"
                    placeholder="搜索内容"
                    value={query}
                    onChange={(event) => {
                        setQuery(event.target.value);
                        setIndex(0);
                    }}
                    onPressEnter={next}
                />
                {query.trim() && (
                    <>
                        <small>
                            {matches.length ? index + 1 : 0}/{matches.length} 行
                        </small>
                        <Button size="small" disabled={matches.length < 2} onClick={next}>
                            下一处
                        </Button>
                    </>
                )}
            </div>
            <pre ref={content} className="workspace-code">
                {blocks.map(({ line: n, numbers, body }) => (
                    <div key={n} data-line={n} className={active === n ? 'workspace-code-selected' : undefined}>
                        <span aria-hidden="true" className="workspace-line-number">
                            {numbers}
                        </span>
                        <span>{text.length <= 100000 ? <Highlight body={body} /> : body}</span>
                    </div>
                ))}
            </pre>
        </>
    );
}
