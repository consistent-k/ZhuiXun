import { stripVTControlCharacters } from 'node:util';

// 仅清洗交给终端组件的副本，保留工具审批与模型回传的原始数据。
export function safeDisplay<T>(value: T): T {
    if (typeof value === 'string') return stripVTControlCharacters(value).replace(/[^\P{Cc}\n\t]/gu, '') as T;
    if (Array.isArray(value)) return value.map(safeDisplay) as T;
    if (value && typeof value === 'object')
        return Object.fromEntries(Object.entries(value).map(([k, v]) => [safeDisplay(k), safeDisplay(v)])) as T;
    return value;
}
