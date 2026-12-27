export function correctionHint(kind: 'repeated-error' | 'repeated-call', count: number, toolName?: string): string {
    const what = kind === 'repeated-error' ? `连续失败 ${count} 次` : `以相同参数连续调用 ${count} 次且结果相同`;
    return [
        '## 运行提示（系统）',
        `工具 ${toolName ?? ''} 已${what}。不要再以相同方式重试：请换一种方法，`,
        '或停止调用工具，直接向用户说明遇到的阻塞与需要用户提供的信息。'
    ].join('\n');
}
