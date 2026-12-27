import { randomUUID } from 'node:crypto';

import { it, vi, expect, beforeEach } from 'vitest';

import type * as ProviderModule from '@/agent/model/provider';
import { addProvider, deleteProvider, listProviders, setActiveModel, updateAppSettings } from '@/config/settings-store';
import { getPermissionStore } from '@/modules/permission';

import { userMessage, scriptedModel, runScenarioTurn } from '../helpers/scenario';

import { observeTurn } from './grade';

const state = vi.hoisted(() => ({ model: undefined as unknown }));
vi.mock('@/agent/model/provider', async (original) => ({
    ...(await original<typeof ProviderModule>()),
    createModel: () => state.model
}));
beforeEach(async () => {
    for (const provider of listProviders()) deleteProvider(provider.name);
    addProvider({
        name: 'eval',
        kind: 'openai-compatible',
        baseURL: 'https://eval.invalid',
        apiKey: 'synthetic',
        models: ['offline']
    });
    setActiveModel('eval/offline');
    updateAppSettings({ maxAgentSteps: 10, repeatErrorLimit: 3, autoCompactEnabled: true });
    await getPermissionStore().setRules({ deny: ['list_skills'], ask: [], allow: [] });
});
const cases = [
    { name: 'direct', steps: [{ text: 'ok' }], sequence: [], decisions: [], modelCalls: 1 },
    {
        name: 'policy',
        steps: [{ toolCalls: [{ name: 'list_skills', input: {} }] }, { text: 'denied' }],
        sequence: ['list_skills'],
        decisions: ['denied'],
        modelCalls: 2
    },
    {
        name: 'loop',
        steps: [{ toolCalls: [{ name: 'LS', input: { path: '.' } }] }],
        sequence: ['LS', 'LS', 'LS'],
        decisions: ['executed', 'executed', 'executed'],
        modelCalls: 3,
        stopReason: 'repeated-call'
    }
];
for (const agentMode of ['routed', 'progressive'] as const) {
    it.each(cases)(agentMode + ' / $name', async ({ steps, sequence, decisions, modelCalls, stopReason }) => {
        const model = scriptedModel(steps);
        state.model = model;
        const result = await runScenarioTurn({
            sessionId: randomUUID(),
            agentMode,
            messages: [userMessage('离线行为评测')]
        });
        expect(observeTurn(result, model.doStreamCalls.length)).toEqual({
            sequence,
            decisions,
            modelCalls,
            stopReason,
            errors: 0
        });
    });
}
