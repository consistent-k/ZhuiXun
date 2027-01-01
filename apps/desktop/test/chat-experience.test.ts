import type { UIMessage } from 'ai';
import { expect, it } from 'vitest';

import { formatFileSize } from '@/chat/file-size';
import { approvalFileTarget } from '@/pages/home/components/approval/risk';
import { generationPhase } from '@/pages/home/components/ChatTranscript/history';
import { appendDraft, canReplaceReply, messageText } from '@/pages/home/components/MessageItem/actions';

const text = { type: 'text', text: '原文' } as const;
const tool = { type: 'tool-Read', toolCallId: 'read', state: 'input-available', input: { path: 'notes.txt' } } as const;
const reply = (...parts: UIMessage['parts']): UIMessage => ({ id: 'a', role: 'assistant', parts });

it('生成状态跟随最新一步，已完成的推理和工具不遮挡等待提示', () => {
    expect(generationPhase({ role: 'user', parts: [text] })).toBe('等待模型响应');
    expect(generationPhase(reply({ type: 'reasoning', text: '', state: 'streaming' }))).toBe('正在推理');
    expect(generationPhase(reply(text))).toBe('正在回复');
    expect(generationPhase(reply(tool))).toBe('正在执行工具');
    expect(generationPhase(reply({ ...tool, state: 'input-streaming' }))).toBe('正在准备工具参数');
    expect(generationPhase(reply({ ...tool, state: 'output-available', output: {} }, { type: 'step-start' }))).toBe(
        '等待模型响应'
    );
});

it('编辑保留原草稿且不重复相同文字', () => {
    expect(appendDraft('', '新问题')).toBe('新问题');
    expect(appendDraft('草稿', '新问题')).toBe('草稿\n新问题');
    expect(appendDraft('草稿\n', '新问题')).toBe('草稿\n新问题');
    expect(appendDraft('新问题', '新问题')).toBe('新问题');
});

it('复制只取可见正文，多段回答保留分隔', () => {
    expect(messageText(reply(text, tool, { type: 'reasoning', text: '推理' }, { type: 'text', text: '结论' }))).toBe(
        '原文\n\n结论'
    );
    expect(messageText(reply(tool))).toBe('');
});

it('只允许替换有正文且无工具和文件的回复', () => {
    expect(canReplaceReply(reply(text))).toBe(true);
    expect(canReplaceReply(reply())).toBe(false);
    expect(canReplaceReply(reply(text, tool))).toBe(false);
    expect(canReplaceReply(reply(text, { type: 'file', url: 'output', mediaType: 'text/plain' }))).toBe(false);
});

it('附件与预览共用单位，小文件保留实际字节数', () => {
    expect([13, 1024, 1536, 1024 ** 2].map(formatFileSize)).toEqual(['13 B', '1 KiB', '1.5 KiB', '1 MiB']);
});

it('审批队列只显示已知文件工具的目标，不展示连接器输入', () => {
    expect(approvalFileTarget('Read', { path: 'docs/one.md' })).toBe('docs/one.md');
    expect(approvalFileTarget('Edit', { file_path: 'two.md', new_string: '正文' })).toBe('two.md');
    expect(approvalFileTarget('mcp__example__query', { path: 'private' })).toBe('');
    expect(approvalFileTarget('Read', null)).toBe('');
});
