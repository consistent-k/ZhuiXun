import type { CommandExpandResult, CommandPartData } from '@zhuixun/shared';

import { type ComposerDraft, useComposerDraftStore } from '@/stores/composerDraftStore';

type Resolution =
    { kind: 'switched' } | { kind: 'changed' } | { kind: 'error' } | { kind: 'send'; command?: CommandPartData };

/** 只允许明确未命中的命令按原文发送，网络失败不能把命令参数直接交给模型。 */
export function resolveCommand(
    id: string,
    currentId: string | null | undefined,
    draft: ComposerDraft | undefined,
    blocked: boolean,
    result?: CommandExpandResult
): Resolution {
    if (id !== currentId) return { kind: 'switched' };
    if (blocked || !draft || useComposerDraftStore.getState().drafts[id] !== draft) return { kind: 'changed' };
    if (result?.matched === false) return { kind: 'send' };
    if (!result?.matched || !result.name || result.expanded === undefined) return { kind: 'error' };
    return { kind: 'send', command: { name: result.name, args: result.args ?? '', expanded: result.expanded } };
}

/** 内置命令等待网络期间允许编辑，只在成功时消费当初提交的那一版草稿。 */
export function consumeCommandDraft(id: string, draft: ComposerDraft | undefined): boolean {
    const store = useComposerDraftStore.getState();
    if (!draft || store.drafts[id] !== draft) return false;
    store.forget(id);
    return true;
}
