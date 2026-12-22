// 清单损坏时禁止以空数据覆盖；序号落后则按已有最大编号恢复。
export function checkedSequence(rows: unknown, seq: number, version: number) {
    if (version !== 1 || !Array.isArray(rows)) throw new Error('清单格式或版本错误，已保留原文件');
    const ids = new Set<string>();
    let max = Number.isSafeInteger(seq) && seq > 0 ? seq : 0;
    for (const row of rows) {
        if (
            typeof row?.id !== 'string' ||
            !/^[1-9]\d*$/.test(row.id) ||
            !Number.isSafeInteger(Number(row.id)) ||
            ids.has(row.id)
        )
            throw new Error('清单编号无效，已保留原文件');
        ids.add(row.id);
        max = Math.max(max, Number(row.id));
    }
    if (max >= Number.MAX_SAFE_INTEGER) throw new Error('清单编号已耗尽');
    return max;
}
