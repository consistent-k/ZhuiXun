import { beforeEach, expect, it } from 'vitest';

import { consumeCommandDraft, resolveCommand } from '@/hooks/resolve-command';
import { useComposerDraftStore } from '@/stores/composerDraftStore';

const store = useComposerDraftStore;
const draft = { text: '/demo', attachments: [] };
const match = { matched: true, name: 'demo', expanded: 'example' };
beforeEach(() => {
    store.getState().clear();
    store.getState().update('a', () => draft);
});

it('展开返回时拒绝跨会话、阻塞和已编辑的草稿', () => {
    expect(resolveCommand('a', 'b', draft, false, match).kind).toBe('switched');
    expect(resolveCommand('a', 'a', draft, true, match).kind).toBe('changed');
    store.getState().update('a', () => ({ ...draft, text: 'new' }));
    expect(resolveCommand('a', 'a', draft, false, match).kind).toBe('changed');
    expect(store.getState().drafts.a.text).toBe('new');
});

it('展开失败或响应不完整时不发送原文', () => {
    expect(resolveCommand('a', 'a', draft, false).kind).toBe('error');
    expect(resolveCommand('a', 'a', draft, false, { matched: true }).kind).toBe('error');
    expect(resolveCommand('a', 'a', draft, false, { matched: false })).toEqual({ kind: 'send' });
    expect(resolveCommand('a', 'a', draft, false, match)).toEqual({
        kind: 'send',
        command: { name: 'demo', args: '', expanded: 'example' }
    });
});

it('内置命令完成时保留后来编辑的内容，原草稿只消费一次', () => {
    const edited = { text: '下一条问题', attachments: [] };
    store.getState().update('a', () => edited);
    expect(consumeCommandDraft('a', draft)).toBe(false);
    expect(store.getState().drafts.a).toBe(edited);
    expect(consumeCommandDraft('a', edited)).toBe(true);
    expect(store.getState().drafts.a).toBeUndefined();
    expect(consumeCommandDraft('a', edited)).toBe(false);
});
