// 表单列表转为对象时重名项会静默覆盖，请求头名称还需忽略大小写。
export function validateKeys(rows: Array<{ key?: string } | undefined> = [], header: boolean) {
    const seen = new Set<string>();
    for (const row of rows) {
        if (!row?.key) continue;
        const key = header ? row.key.toLowerCase() : row.key;
        if (seen.has(key)) throw new Error(header ? '请求头名称不能重复' : '环境变量名不能重复');
        seen.add(key);
    }
}

// 列表只返回变量名。仅同一启动配置下的原有键允许以空值保留。
export function canRetainEnv(
    server: { transport: string; env?: Record<string, string>; command?: string; args?: string[] } | null | undefined,
    key: string | undefined,
    command: string | undefined,
    args: string[] = []
) {
    return (
        !!key &&
        server?.transport === 'stdio' &&
        Object.hasOwn(server.env ?? {}, key) &&
        server.command === command &&
        JSON.stringify(server.args ?? []) === JSON.stringify(args.filter(Boolean))
    );
}
