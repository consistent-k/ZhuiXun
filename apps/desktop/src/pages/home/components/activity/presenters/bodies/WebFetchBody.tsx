import { StreamingMarkdown } from '../../../StreamingMarkdown';
import { readInput, readOutputRecord, readString, type ToolItem } from '../../model';
import useStyles from '../styles';

export function WebFetchBody({ item }: { item: ToolItem }) {
    const { styles, cx } = useStyles();
    const output = readOutputRecord(item);
    if (output.ok === false) {
        const code = readString(output, ['code']);
        const message = readString(output, ['message']);
        return (
            <div className={cx('tool-presenter', styles.toString())}>
                <div className="tool-presenter-error">
                    {code ? `${code}：` : ''}
                    {message || '网页读取失败'}
                </div>
            </div>
        );
    }
    const note = output.cached === true ? <div className="tool-presenter-note">复用已缓存的网页</div> : null;
    if (item.toolName === 'WebSearch') {
        const rows = Array.isArray(output.results)
            ? output.results.filter(
                  (row): row is Record<string, unknown> =>
                      !!row && typeof row === 'object' && typeof row.url === 'string'
              )
            : [];
        return (
            <div className={cx('tool-presenter', styles.toString())}>
                {note}
                {Array.isArray(output.errors) &&
                    output.errors.map((error, i) =>
                        error && typeof error.provider === 'string' && typeof error.error === 'string' ? (
                            <div className="tool-presenter-note" key={i}>
                                {error.provider} · {error.error}
                            </div>
                        ) : null
                    )}
                {rows.length
                    ? rows.map((row, i) => (
                          <div key={i}>
                              <strong>{readString(row, ['title'])}</strong>
                              <div className="tool-presenter-note">
                                  {[
                                      ...(Array.isArray(row.providers)
                                          ? row.providers.filter((v) => typeof v === 'string')
                                          : []),
                                      readString(row, ['publishedAt'])
                                  ]
                                      .filter(Boolean)
                                      .join(' · ')}
                              </div>
                              <div className="tool-presenter-note">{readString(row, ['url'])}</div>
                              <p>{readString(row, ['snippet'])}</p>
                          </div>
                      ))
                    : '未找到匹配页面'}
            </div>
        );
    }
    const answer = readString(output, ['answer']);
    const fallback = readString(output, ['fallback']);
    const unverified = Array.isArray(output.unverified)
        ? output.unverified.filter((x) => typeof x === 'string').join('、')
        : '';
    const content = readString(output, ['content']);
    if (!content && !answer && !unverified && !fallback)
        return <div className="tool-presenter-empty">（网页没有可读正文）</div>;
    return (
        <div className={cx('tool-presenter', styles.toString())}>
            {note}
            {fallback && <div className="tool-presenter-note">{fallback}</div>}
            {answer && (
                <>
                    <strong>阅读结论</strong>
                    <p>{answer}</p>
                    {content && <strong>原文摘录</strong>}
                </>
            )}
            {unverified && <p>未核实 · {unverified}</p>}
            {content && (
                <div className="tool-presenter-markdown">
                    {answer ? (
                        <blockquote style={{ whiteSpace: 'pre-wrap' }}>{content}</blockquote>
                    ) : (
                        <StreamingMarkdown
                            text={content}
                            webBase={readString(output, ['finalUrl', 'url']) || readString(readInput(item), ['url'])}
                        />
                    )}
                </div>
            )}
            {output.truncated === true && (
                <div className="tool-presenter-note">
                    {typeof output.nextOffset === 'number' ? '仅显示部分内容，可继续读取' : '仅显示部分内容'}
                </div>
            )}
        </div>
    );
}
