import { it, expect, vi } from 'vitest';

import { configureBackgroundTurns, startBackgroundTurn } from '@/modules/chat/background';
const report = vi.hoisted(() => vi.fn());
vi.mock('@/modules/goal', () => ({
    getGoalService: () => ({
        get: () => ({ executionId: 'run', rounds: [{ proposalIds: ['old'] }] }),
        readyForRound: () => true,
        report
    })
}));
vi.mock('@/modules/chat/session-runtime', () => ({ sessionRuntime: { beginTurn: vi.fn(), endTurn: vi.fn() } }));
vi.mock('@/modules/tasks', () => ({ getTaskStore: () => ({ list: async () => [] }) }));
vi.mock('@/modules/conversations', () => ({
    isValidConversationId: () => true,
    getConversationStore: () => ({ get: async () => ({ messages: [] }) })
}));
vi.mock('@/modules/delegation', () => ({
    unresolvedProposals: async () => {
        throw Error('io');
    }
}));
vi.mock('@/modules/workspace', () => ({}));
vi.mock('@/modules/chat/service', () => ({
    runChatTurn: async () => ({
        stream: [],
        result: { goalDone: true, outcome: 'completed' },
        goalOutput: {
            message: {
                role: 'assistant',
                id: 'a',
                parts: [
                    {
                        type: 'tool-wait_agent',
                        toolCallId: 'x',
                        input: {},
                        state: 'output-available',
                        output: { mode: 'propose', proposal: { proposal_id: 'new' } }
                    }
                ]
            }
        }
    })
}));
it('验收依赖抛错时报告保留跨轮提案', async () => {
    configureBackgroundTurns(() => ({}) as never);
    startBackgroundTurn({ sessionId: 's', source: 'goal', text: '继续' });
    await vi.waitFor(() =>
        expect(report).toHaveBeenCalledWith(
            's',
            'run',
            expect.objectContaining({ proposalIds: ['old', 'new'], issue: expect.stringContaining('验证失败') })
        )
    );
});
