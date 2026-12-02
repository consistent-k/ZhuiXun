import type { UIMessage } from 'ai';
import { describe, expect, it } from 'vitest';

import { collectPendingInteractions } from '../../../desktop/src/chat/interactions';

const question = (id: string): UIMessage['parts'][number] => ({
    type: 'dynamic-tool',
    toolName: 'askUserQuestion',
    toolCallId: id,
    state: 'input-available',
    input: {}
});
const approval = (id: string, isAutomatic = false): UIMessage['parts'][number] => ({
    type: 'dynamic-tool',
    toolName: 'Bash',
    toolCallId: id,
    state: 'approval-requested',
    input: {},
    approval: { id, isAutomatic }
});
const message = (id: string, role: UIMessage['role'], parts: UIMessage['parts']): UIMessage => ({ id, role, parts });

describe('current turn interactions', () => {
    it('ignores older turns and prioritizes approvals while preserving order and original parts', () => {
        const first = question('q1');
        const second = approval('a1');
        const messages = [
            message('old', 'assistant', [approval('old'), question('old-q')]),
            message('u', 'user', [{ type: 'text', text: 'new turn' }]),
            message('answer', 'assistant', [first, second, approval('a2'), question('q2')])
        ];
        const before = structuredClone(messages);
        const pending = collectPendingInteractions(messages);
        expect(pending.map((item) => item.key)).toEqual(['approval:a1', 'approval:a2', 'question:q1', 'question:q2']);
        expect(pending[0]).toMatchObject({ messageId: 'answer', toolCallId: 'a1', approvalId: 'a1' });
        expect(pending[0].part).toBe(second);
        expect(pending[2].part).toBe(first);
        expect(messages).toEqual(before);
    });

    it('does not expose automatic approvals, completed questions or ordinary tools as blockers', () => {
        const completed: UIMessage['parts'][number] = {
            type: 'dynamic-tool',
            toolName: 'askUserQuestion',
            toolCallId: 'done',
            state: 'output-available',
            input: {},
            output: {}
        };
        const read: UIMessage['parts'][number] = {
            type: 'dynamic-tool',
            toolName: 'Read',
            toolCallId: 'read',
            state: 'input-available',
            input: {}
        };
        expect(
            collectPendingInteractions([message('a', 'assistant', [approval('automatic', true), completed, read])])
        ).toEqual([]);
        expect(collectPendingInteractions([])).toEqual([]);
    });
});
