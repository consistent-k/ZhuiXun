import { it, expect } from 'vitest';

import { startTrace } from '@/agent/runtime/trace';
it('links approval and execution without retaining model content and closes once', () => {
    const events: Record<string, unknown>[] = [];
    const trace = startTrace('goal', 'private-session', 'private-turn', (e) => events.push(e));
    trace.observe({ type: 'start-step' });
    trace.approval('private-tool', 'private-id', 'denied', 'skill');
    const part = { type: 'tool-call', toolName: 'private-tool', toolCallId: 'private-id', input: 'private-data' };
    trace.observe(part);
    trace.finish('failed', false);
    trace.finish('completed');
    expect(events.map((e) => e.event)).toEqual(['start', 'approval', 'tool-call', 'finish']);
    expect(events[1].call).toBeTruthy();
    expect(events[2]).toMatchObject({ runId: events[0].runId, call: events[1].call, step: 1 });
    expect(JSON.stringify(events)).not.toContain('private');
    expect(() =>
        startTrace('user', 'id', undefined, () => {
            throw Error();
        }).finish('completed')
    ).not.toThrow();
});
