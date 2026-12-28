import { StreamingMarkdown } from '../../../StreamingMarkdown';
import { successfulEntry } from '../../delegation';
import { readOutputRecord, readString, type ToolItem } from '../../model';
import useStyles from '../styles';

export function TaskBody({ item }: { item: ToolItem }) {
    const { styles, cx } = useStyles();
    const output = readOutputRecord(item);
    if (output.pending !== true && Array.isArray(output.results))
        return (
            <div>
                {output.results.map((entry, i) => {
                    if (!entry || typeof entry !== 'object' || Array.isArray(entry))
                        return <div key={i}>无效的子任务结果</div>;
                    const row = entry as Record<string, unknown>;
                    return (
                        <details key={i}>
                            <summary>
                                {successfulEntry(row, item.toolName === 'spawn_agent')
                                    ? item.toolName === 'spawn_agent'
                                        ? '已接纳'
                                        : '完成'
                                    : '失败'}{' '}
                                ·{' '}
                                {[readString(row, ['agentName']), readString(row, ['description', 'agentId'])]
                                    .filter(Boolean)
                                    .join(' · ')}
                            </summary>
                            <div style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>
                                {readString(row, ['result', 'error', 'agentId'])}
                            </div>
                        </details>
                    );
                })}
            </div>
        );
    if (output.pending === true)
        return (
            <div style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>
                {readString(output, ['instruction', 'result'])}
            </div>
        );
    const proposal = output.proposal as { file_path?: string; old_string?: string; new_string?: string } | undefined;
    const result = readString(output, ['result']);
    // 参数校验失败时 SDK 只提供 errorText，未执行的派发没有工具输出。
    const error =
        readString(output, ['error']) ||
        (item.status === 'error'
            ? item.toolName === 'spawn_agent'
                ? '派发未成功，请检查任务参数。'
                : '未取得子任务结果，请检查调用参数。'
            : undefined);
    if (error) {
        return (
            <div className={cx('tool-presenter', styles.toString())}>
                <div className="tool-presenter-error">{error}</div>
            </div>
        );
    }
    if (!result) return <div className="tool-presenter-empty">暂无子任务结论</div>;
    return (
        <div className={cx('tool-presenter', styles.toString())}>
            <div className="tool-presenter-markdown">
                {Array.isArray(output.allowedTools) && (
                    <div className="tool-presenter-note">
                        {output.allowedTools.length
                            ? '可用工具 · ' + output.allowedTools.filter((x) => typeof x === 'string').join('、')
                            : '只分析给定材料'}
                        {Array.isArray(output.tools) && output.tools.length > 0 && (
                            <div>调用记录 · {output.tools.filter((x) => typeof x === 'string').join(' → ')}</div>
                        )}
                    </div>
                )}
                <StreamingMarkdown text={result} />
                {proposal &&
                    typeof proposal.file_path === 'string' &&
                    typeof proposal.old_string === 'string' &&
                    typeof proposal.new_string === 'string' && (
                        <>
                            <div className="tool-presenter-note">{proposal.file_path} · 等待主助手核对提案</div>
                            <pre>{'- ' + proposal.old_string + '\n+ ' + proposal.new_string}</pre>
                        </>
                    )}
            </div>
        </div>
    );
}
