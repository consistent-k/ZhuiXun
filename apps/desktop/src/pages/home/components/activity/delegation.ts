export function delegationSummary(input: Record<string, unknown>, output: Record<string, unknown>) {
    const label =
        typeof output.agentName === 'string' && output.agentName
            ? output.agentName
            : typeof input.name === 'string'
              ? input.name
              : '助手';
    const { steps, tokens } = output;
    const stats = [];
    if (Array.isArray(output.successfulTools)) {
        const names = output.successfulTools.filter((name): name is string => typeof name === 'string');
        stats.push(
            names.length
                ? '成功调用 ' + names.join('、')
                : Array.isArray(output.allowedTools) && !output.allowedTools.length
                  ? '仅分析材料'
                  : '无成功工具记录'
        );
    }
    if (typeof steps === 'number' && Number.isSafeInteger(steps) && steps > 0) stats.push(`${steps} 步`);
    if (typeof tokens === 'number' && Number.isSafeInteger(tokens) && tokens >= 0)
        stats.push(`${tokens.toLocaleString('zh-CN')} Token`);
    return { kindLabel: `子任务 · ${label}`, secondary: stats.join(' · ') || undefined };
}
