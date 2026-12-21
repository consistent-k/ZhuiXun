import { StreamingMarkdown } from '../../../StreamingMarkdown';
import { readOutputRecord, readString, type ToolItem } from '../../model';
import useStyles from '../styles';

export function TaskBody({ item }: { item: ToolItem }) {
    const { styles, cx } = useStyles();
    const output = readOutputRecord(item);
    const proposal = output.proposal as { file_path?: string; old_string?: string; new_string?: string } | undefined;
    const result = readString(output, ['result']);
    const error = readString(output, ['error']);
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
                <StreamingMarkdown text={result} />
                {proposal &&
                    typeof proposal.file_path === 'string' &&
                    typeof proposal.old_string === 'string' &&
                    typeof proposal.new_string === 'string' && (
                        <>
                            <div className="tool-presenter-note">{proposal.file_path} · 应用状态见执行记录</div>
                            <pre>{'- ' + proposal.old_string + '\n+ ' + proposal.new_string}</pre>
                        </>
                    )}
            </div>
        </div>
    );
}
