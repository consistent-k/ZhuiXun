import { Popover, Progress } from 'antd';

import { useTokenUsage } from '@/hooks';
import { formatPercent, formatTokenCount } from '@/utils/formatTokens';

import { useChatMessages } from '../chat-context';

import useStyles from './styles';
import { summarizeUsage, summarizeCosts, delegatedUsage } from './summary';

/**
 * 会话 token 用量 / 剩余上下文指示器。
 *
 * 纯派生展示组件：消费 useTokenUsage(messages)，按 加载 / 占位 / 降级 / 正常 / 溢出 分支渲染
 * 「已用 token + 剩余上下文进度条/百分比」，hover 展开 input/output/cached 明细。无本地状态。
 *
 * messages 取自 ChatMessagesContext：流式中会重渲染，但只是几个数字与 Progress，
 * 取数（pickLatestUsage）已改为倒序提前退出，成本不随会话长度增长。
 */
export function TokenUsageIndicator() {
    const { styles, cx } = useStyles();
    const messages = useChatMessages();
    const {
        usageMissing,
        usedTokens,
        turnTokens,
        inputTokens,
        outputTokens,
        cachedTokens,
        cacheWriteTokens,
        contextWindow,
        remaining,
        remainingPercent,
        hasUsage,
        loading
    } = useTokenUsage(messages);

    if (usageMissing && !hasUsage)
        return (
            <div className={cx('token-usage-indicator', styles.toString())}>
                <span className="token-usage-indicator-text">本轮用量未知</span>
            </div>
        );
    if (!hasUsage) {
        return loading ? (
            <div className={cx('token-usage-indicator', 'is-loading', styles.toString())}>
                <span className="token-usage-indicator-text">用量加载中…</span>
            </div>
        ) : null;
    }

    const hasWindow = contextWindow !== undefined;
    // 进度条表示已占用比例（100 − 剩余%）；溢出时剩余为 0 → 满格 exception
    const usedPercent =
        hasWindow && remainingPercent !== undefined
            ? Math.min(100, Math.max(0, Math.round(100 - remainingPercent)))
            : 0;
    const isOverflow = hasWindow && remainingPercent === 0;

    // 仅展开时汇总，避免每个流式片段都扫描长对话。
    const detail = () => {
        const summary = summarizeUsage(messages);
        const costs = summarizeCosts(messages);
        const delegated = delegatedUsage(messages);
        return (
            <div className={cx('token-usage-indicator-detail', styles.toString())}>
                <div className="token-usage-indicator-detail-row">
                    <span className="token-usage-indicator-detail-label">末步输入</span>
                    <span className="token-usage-indicator-detail-value">
                        {inputTokens == null ? '未知' : formatTokenCount(inputTokens)}
                    </span>
                </div>
                <div className="token-usage-indicator-detail-row">
                    <span className="token-usage-indicator-detail-label">末步输出</span>
                    <span className="token-usage-indicator-detail-value">
                        {outputTokens == null ? '未知' : formatTokenCount(outputTokens)}
                    </span>
                </div>
                {usageMissing && <div>本轮用量不完整，仅展示已知数据</div>}
                {turnTokens !== undefined && (
                    <div className="token-usage-indicator-detail-row">
                        <span className="token-usage-indicator-detail-label">本轮全部步骤</span>
                        <span className="token-usage-indicator-detail-value">{formatTokenCount(turnTokens)}</span>
                    </div>
                )}
                {cachedTokens !== undefined && (
                    <div className="token-usage-indicator-detail-row">
                        <span className="token-usage-indicator-detail-label">缓存命中</span>
                        <span className="token-usage-indicator-detail-value">{formatTokenCount(cachedTokens)}</span>
                    </div>
                )}
                {cacheWriteTokens !== undefined && cacheWriteTokens > 0 && (
                    <div className="token-usage-indicator-detail-row">
                        <span className="token-usage-indicator-detail-label">缓存写入</span>
                        <span className="token-usage-indicator-detail-value">{formatTokenCount(cacheWriteTokens)}</span>
                    </div>
                )}
                {summary.known > 0 && (
                    <div className="token-usage-indicator-detail-row">
                        <span className="token-usage-indicator-detail-label">
                            会话已记录（{summary.known}/{summary.replies} 条回复）
                        </span>
                        <span className="token-usage-indicator-detail-value">{formatTokenCount(summary.total)}</span>
                    </div>
                )}
                {delegated.replies > 0 && (
                    <>
                        <div className="token-usage-indicator-detail-row">
                            <span className="token-usage-indicator-detail-label">
                                子任务（{delegated.known}/{delegated.replies} 项）
                            </span>
                            <span className="token-usage-indicator-detail-value">
                                {delegated.known ? formatTokenCount(delegated.total) : '用量未知'}
                            </span>
                        </div>
                        {delegated.costs.map((c) => (
                            <div key={c.currency} className="token-usage-indicator-detail-row">
                                <span className="token-usage-indicator-detail-label">子任务估算（{c.count} 项）</span>
                                <span className="token-usage-indicator-detail-value">
                                    {c.currency} {Number(c.amount.toPrecision(5))}
                                </span>
                            </div>
                        ))}
                    </>
                )}
                {costs.length ? (
                    costs.map((cost) => (
                        <div
                            className="token-usage-indicator-detail-row"
                            key={cost.currency}
                            title="标准输入输出估算，不含缓存折扣与其他服务费用"
                        >
                            <span className="token-usage-indicator-detail-label">
                                主模型估算（{cost.count}/{summary.replies} 条回复）
                            </span>
                            <span className="token-usage-indicator-detail-value">
                                {cost.currency}{' '}
                                {cost.amount > 0 && cost.amount < 0.000001
                                    ? '<0.000001'
                                    : cost.amount.toLocaleString('zh-CN', { maximumFractionDigits: 6 })}
                            </span>
                        </div>
                    ))
                ) : (
                    <div className="token-usage-indicator-detail-label">主模型缺少单价或用量</div>
                )}
                <div className="token-usage-indicator-detail-sep" />
                <div className="token-usage-indicator-detail-row">
                    <span className="token-usage-indicator-detail-label">上下文占用</span>
                    <span className="token-usage-indicator-detail-value">{formatTokenCount(usedTokens)}</span>
                </div>
            </div>
        );
    };

    // 降级态：有用量但上限未知（未配置 contextWindow / 取数失败 / 未知模型）→ 仅显已用，隐藏进度
    const modifier = !hasWindow ? 'is-degraded' : '';

    return (
        <Popover content={detail} trigger={['hover', 'focus']} placement="bottomRight">
            <div
                tabIndex={0}
                role="group"
                aria-label="查看 Token 用量"
                className={cx('token-usage-indicator', modifier, styles.toString())}
            >
                <span className="token-usage-indicator-text">已用 {formatTokenCount(usedTokens)}</span>
                {hasWindow ? (
                    <>
                        <span className="token-usage-indicator-progress">
                            <Progress
                                percent={usedPercent}
                                showInfo={false}
                                size="small"
                                status={isOverflow ? 'exception' : 'normal'}
                            />
                        </span>
                        <span className="token-usage-indicator-percent">
                            剩余 {formatTokenCount(remaining)} · {formatPercent(remainingPercent)}
                        </span>
                    </>
                ) : (
                    <span className="token-usage-indicator-text">· 上限未知</span>
                )}
            </div>
        </Popover>
    );
}

export default TokenUsageIndicator;
