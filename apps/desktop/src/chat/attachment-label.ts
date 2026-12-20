import type { AttachmentFailure } from '@zhuixun/shared';

/** 仅附件消息也需要可搜索的文字，标题与轮末保存使用相同标签。 */
export function attachmentLabel(attachments: readonly { mediaType: string; filename?: string }[]): string {
    const first = attachments[0];
    if (!first) return '';
    const prefix = first.mediaType.startsWith('image/') ? '[图片]' : '[文件]';
    return first.filename ? prefix + ' ' + first.filename : prefix;
}

/** 旧历史仅保存数量。导入的 metadata 未经类型校验，信息不完整时避免误报具体文件。 */
export function attachmentWarnings(count: unknown, failures: unknown): string[] {
    if (typeof count !== 'number' || !Number.isSafeInteger(count) || count < 1) return [];
    const fallback = [`有 ${count} 个附件未能读取，请重新上传后发送。`];
    if (!Array.isArray(failures) || failures.length !== count) return fallback;
    const missing: string[] = [];
    const unreadable: string[] = [];
    const legacy: string[] = [];
    for (const item of failures as Partial<AttachmentFailure>[]) {
        const name = typeof item?.filename === 'string' ? item.filename.split(/[/\\]/).pop()?.trim() : '';
        if (!name) return fallback;
        if (item.reason === 'missing') missing.push(name);
        else if (item.reason === 'unreadable') {
            if (/\.xls$/i.test(name)) legacy.push(name);
            else unreadable.push(name);
        } else return fallback;
    }
    const warnings: string[] = [];
    if (missing.length) warnings.push(`${missing.join('、')} 已失效，请重新上传。`);
    if (unreadable.length) warnings.push(`${unreadable.join('、')} 无法解析，请检查格式。`);
    if (legacy.length) warnings.push(`${legacy.join('、')} 请转为 .xlsx 后再上传。`);
    return warnings;
}
