export function replyErrorHint(detail = '') {
    if (
        /context_length_exceeded|context window|maximum context|too many tokens|prompt is too long|超出上下文/i.test(
            detail
        )
    )
        return '对话超出模型的上下文长度，请用 /compact 压缩后重试。';
    if (/\b401\b|invalid[_ ]api[_ ]key|unauthorized|authentication_error/i.test(detail))
        return '模型验证失败，请在设置中检查模型和密钥。';
    if (/insufficient_quota|billing|余额不足/i.test(detail)) return '模型服务额度不足，请检查额度或切换模型。';
    if (/\b429\b|rate[_ ]limit|too many requests/i.test(detail)) return '请求过于频繁，请稍后重试。';
    if (/timeout|timed *out|超时/i.test(detail)) return '请求超时，请稍后重试或切换模型。';
    if (/failed to fetch|fetch failed|networkerror|network error|ECONN|ERR_INTERNET_DISCONNECTED/i.test(detail))
        return '连接失败，请检查网络和服务状态后重试。';
    return '';
}
