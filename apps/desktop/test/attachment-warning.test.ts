import { expect, it } from 'vitest';

import { attachmentWarnings } from '@/chat/attachment-label';

it('区分上传失效、解析失败与旧表格格式，只显示文件名', () => {
    expect(
        attachmentWarnings(4, [
            { filename: 'C:/private/a.pdf', reason: 'missing' },
            { filename: 'b.docx', reason: 'unreadable' },
            { filename: 'c.XLS', reason: 'unreadable' },
            { filename: 'd.xls', reason: 'missing' }
        ])
    ).toEqual(['a.pdf、d.xls 已失效，请重新上传。', 'b.docx 无法解析，请检查格式。', 'c.XLS 请转为 .xlsx 后再上传。']);
});
it('旧消息与不完整的导入数据只提示数量', () => {
    for (const details of [undefined, [null], [{ filename: {} }], [{ filename: 'bad', reason: 'unknown' }], []]) {
        expect(attachmentWarnings(1, details)).toEqual(['有 1 个附件未能读取，请重新上传后发送。']);
    }
    expect(attachmentWarnings(-1, undefined)).toEqual([]);
    expect(attachmentWarnings(undefined, undefined)).toEqual([]);
});
