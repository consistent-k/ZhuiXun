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

// 派发成功只有句柄，领取成功还必须有可展示的结论。
export function successfulEntry(row: Record<string, unknown>, spawn: boolean) {
    return (
        row.ok === true &&
        !row.error &&
        !row.canceled &&
        (spawn || (typeof row.result === 'string' && !!row.result.trim()))
    );
}

export function batchStatus(output: Record<string, unknown>, spawn: boolean) {
    const rows = output.results;
    if (!Array.isArray(rows)) return;
    const successful = rows.filter((r) => r && typeof r === 'object' && successfulEntry(r, spawn)).length;
    const accepted =
        typeof output.accepted === 'number' &&
        Number.isSafeInteger(output.accepted) &&
        output.accepted >= 0 &&
        output.accepted <= rows.length
            ? output.accepted
            : undefined;
    const count = spawn ? Math.min(successful, accepted ?? 0) : successful;
    return {
        ok: !!rows.length && count === rows.length && output.ok !== false && !output.error,
        label: (spawn ? '已接纳 ' : '领取成功 ') + count + ' / ' + rows.length + ' 项'
    };
}
