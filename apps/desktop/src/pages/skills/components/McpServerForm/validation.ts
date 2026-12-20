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
