import { Alert, Empty, Pagination, Select } from 'antd';
import { createElement, useEffect, useState } from 'react';

import { LoadingState } from '@/components/ContentState';

import { columnName, type OfficePreviewData } from './office';

export default function OfficePreview({ blob, type }: { blob: Blob; type: 'docx' | 'xlsx' }) {
    const [result, setResult] = useState<OfficePreviewData | { error: string }>();
    const [sheetId, setSheetId] = useState(0);
    const [page, setPage] = useState(1);
    useEffect(() => {
        let cancelled = false;
        const worker = new Worker(new URL('./office.worker.ts', import.meta.url), { type: 'module' });
        const fail = () => {
            worker.terminate();
            if (!cancelled) setResult({ error: '无法解析文档，请下载后查看。' });
        };
        worker.onerror = fail;
        worker.onmessage = (event) => {
            worker.terminate();
            if (!cancelled) setResult(event.data);
        };
        void blob
            .arrayBuffer()
            .then((buffer) => {
                if (!cancelled) worker.postMessage({ bytes: new Uint8Array(buffer), type }, [buffer]);
            })
            .catch(fail);
        return () => {
            cancelled = true;
            worker.terminate();
        };
    }, [blob, type]);
    if (!result) return <LoadingState title="正在解析文档" />;
    if ('error' in result) return <Alert type="warning" title={result.error} />;
    if ('paragraphs' in result)
        return (
            <div className="workspace-preview-content workspace-document" style={{ whiteSpace: 'pre-wrap' }}>
                {result.paragraphs.map((p, i) =>
                    createElement(
                        p.heading ? 'h' + p.heading : 'p',
                        { key: i },
                        p.runs.map((r, j) => (
                            <span
                                key={j}
                                style={{
                                    fontWeight: r.bold ? 'bold' : undefined,
                                    fontStyle: r.italic ? 'italic' : undefined
                                }}
                            >
                                {r.text}
                            </span>
                        ))
                    )
                )}
            </div>
        );
    const sheet = result.sheets[sheetId];
    const columns = Array.from({ length: sheet.columns }, (_, index) => columnName(index));
    return (
        <>
            <div className="workspace-preview-actions">
                <Select
                    aria-label="工作表"
                    style={{ flex: 1, minWidth: 0 }}
                    size="small"
                    value={sheetId}
                    options={result.sheets.map((s, index) => ({ value: index, label: s.name }))}
                    onChange={(value) => {
                        setSheetId(value);
                        setPage(1);
                    }}
                />
                <Pagination
                    size="small"
                    simple
                    hideOnSinglePage
                    current={page}
                    onChange={setPage}
                    total={sheet.rows.length}
                    pageSize={25}
                    showSizeChanger={false}
                />
            </div>
            <div key={sheetId + ':' + page} className="workspace-preview-content workspace-document">
                {!sheet.columns ? (
                    <Empty description="空工作表" />
                ) : (
                    <table>
                        <thead>
                            <tr>
                                <th>#</th>
                                {columns.map((c) => (
                                    <th key={c}>{c}</th>
                                ))}
                            </tr>
                        </thead>
                        <tbody>
                            {sheet.rows.slice((page - 1) * 25, page * 25).map((row, i) => (
                                <tr key={i}>
                                    <th>{row.index}</th>
                                    {columns.map((c, j) => (
                                        <td key={c}>{row.values[j]}</td>
                                    ))}
                                </tr>
                            ))}
                        </tbody>
                    </table>
                )}
            </div>
        </>
    );
}
