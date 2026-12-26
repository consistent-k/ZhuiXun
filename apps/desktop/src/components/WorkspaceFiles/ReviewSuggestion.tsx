import type { ArtifactEntry } from '@zhuixun/shared';
import { App, Button } from 'antd';
import { useMemo, useState } from 'react';

import { singleQuote } from '@/chat/file-citation';
import { SUCCESS_CODE } from '@/constant/code';
import { fetchArtifactsApi } from '@/services/workspace';

import Versions from './Versions';

export default function ReviewSuggestion({ prompt, answer }: { prompt: string; answer: string }) {
    const { message } = App.useApp();
    const [entry, setEntry] = useState<ArtifactEntry>();
    const [loading, setLoading] = useState(false);
    const suggestion = useMemo(() => {
        const quote = singleQuote(prompt);
        return quote && { ...quote, text: answer };
    }, [answer, prompt]);
    if (!suggestion) return null;
    const review = async () => {
        setLoading(true);
        try {
            const result = await fetchArtifactsApi();
            const source = result.data?.find((e) => e.id === suggestion.id);
            if (result.code !== SUCCESS_CODE || !source) return message.error(result.message || '来源交付文件已移除');
            setEntry(source);
        } finally {
            setLoading(false);
        }
    };
    return (
        <>
            <Button type="text" size="small" className="message-item-action-btn" loading={loading} onClick={review}>
                核对修改
            </Button>
            {entry && entry.id === suggestion.id && (
                <Versions
                    key={entry.id + suggestion.version}
                    entry={entry}
                    suggestion={suggestion}
                    onClose={() => setEntry(undefined)}
                />
            )}
        </>
    );
}
