import { beforeEach, expect, it } from 'vitest';

import {
    hasComposerDraft,
    type PendingAttachment,
    replaceAttachment,
    useComposerDraftStore
} from '@/stores/composerDraftStore';

const store = useComposerDraftStore;
const first: PendingAttachment = {
    uid: 'one',
    filename: 'a.txt',
    size: 4,
    mediaType: 'text/plain',
    status: 'uploading'
};
const second = { ...first, uid: 'two', filename: 'b.txt' };
const failed: PendingAttachment = { ...first, status: 'error', retryFile: new File(['test'], first.filename) };
beforeEach(() => {
    store.getState().clear();
    store.getState().update('a', () => ({ text: '草稿', attachments: [first, second] }));
});

it('重试只接受当前占位对象一次，保留顺序、编辑内容和其他会话', () => {
    store.getState().update('b', () => ({ text: '另一条', attachments: [] }));
    expect(replaceAttachment('a', first, failed)).toBe(true);
    const retry = { ...first };
    expect(replaceAttachment('a', failed, retry)).toBe(true);
    expect(replaceAttachment('a', failed, { ...first })).toBe(false);
    store.getState().update('a', (draft) => ({ ...draft, text: '修改后' }));
    expect(replaceAttachment('a', first, failed)).toBe(false);
    const done: PendingAttachment = { ...first, status: 'done' };
    expect(replaceAttachment('a', retry, done)).toBe(true);
    expect(store.getState().drafts).toEqual({
        a: { text: '修改后', attachments: [done, second] },
        b: { text: '另一条', attachments: [] }
    });
});

it('移除附件或删除会话后，迟到的上传结果不触发草稿更新', () => {
    store.getState().update('a', (draft) => ({ ...draft, attachments: [second] }));
    const state = store.getState();
    expect(replaceAttachment('a', first, failed)).toBe(false);
    expect(store.getState()).toBe(state);
    state.forget('a');
    expect(replaceAttachment('a', second, failed)).toBe(false);
    expect(store.getState().drafts).toEqual({});
});

it('侧栏与退出提醒对未发送文字、空白和附件使用相同判断', () => {
    expect(hasComposerDraft()).toBe(false);
    expect(hasComposerDraft({ text: '  \n', attachments: [] })).toBe(false);
    expect(hasComposerDraft({ text: '未发送', attachments: [] })).toBe(true);
    for (const attachment of [first, failed, { ...first, status: 'done' as const }]) {
        expect(hasComposerDraft({ text: '', attachments: [attachment] })).toBe(true);
    }
});
