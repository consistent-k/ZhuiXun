/** 声明绑定与提示词共用名单。检索工具在渐进模式直接挂载，无需声明。 */
export const BINDABLE_SHELL = ['Bash', 'Read', 'Write', 'Edit'] as const;
export const SEARCH_TOOLS = ['Grep', 'Glob', 'LS'] as const;
export const SHELL_TOOL_NAMES = [...BINDABLE_SHELL, ...SEARCH_TOOLS];
export const WEB_TOOL_NAMES = ['WebFetch', 'WebSearch'] as const;
export const BINDABLE_TOOLS: readonly string[] = [...BINDABLE_SHELL, ...WEB_TOOL_NAMES];

export function ruleBase(rule: string): string {
    return rule.split('(', 1)[0].trim();
}

// 只提供发现线索，不将声明当作授权。排除规则与实际绑定一样按基名扣除。
export function declaredBuiltins(allowed?: string[], denied?: string[]): string[] {
    const include = new Set(allowed?.map(ruleBase));
    const exclude = new Set(denied?.map(ruleBase));
    return BINDABLE_TOOLS.filter((name) => include.has(name) && !exclude.has(name));
}
