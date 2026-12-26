const roles = new Map([
    ['general', '通用'],
    ['worker', '执行'],
    ['planner', '规划'],
    ['explorer', '调研'],
    ['reviewer', '复核'],
    ['writer', '撰稿']
]);
export function delegationSummary(input: Record<string, unknown>, output: Record<string, unknown>) {
    const role = output.role ?? input.subagent_type;
    const label =
        typeof output.agentName === 'string' && output.agentName
            ? output.agentName
            : typeof role === 'string'
              ? (roles.get(role) ?? '自定义')
              : '调研';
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
