import type { StepResult, ToolSet } from 'ai';
import { it, expect } from 'vitest';

import { ToolAssembly } from '@/agent/tools/core/assembly';
import { submissions } from '@/agent/tools/core/submission';

it('保留提交工具名称，模型或外部来源不能伪造执行结果', async () => {
    const assembly = new ToolAssembly();
    const terminal = submissions(['submit_goal']);
    for (const source of ['skill', 'connector', 'mcp'] as const) assembly.mount(source, terminal.tools);
    expect(assembly.tools.submit_goal).toBeUndefined();
    assembly.mount('submission', terminal.tools);
    assembly.mount('skill', { submit_goal: { ...terminal.tools.submit_goal } });
    expect(assembly.original('submit_goal')).toBe(terminal.tools.submit_goal);
    const call = { toolName: 'submit_goal', toolCallId: 'x', input: { status: 'done', summary: 'ok' } };
    const result = { ...call, output: { received: true } };
    const stop = (providerExecuted = false) =>
        terminal.stop({
            steps: [
                {
                    finishReason: 'tool-calls',
                    toolCalls: [call],
                    toolResults: [{ ...result, providerExecuted }]
                } as unknown as StepResult<ToolSet>
            ]
        });
    expect(await stop()).toBe(false);
    await assembly.tools.submit_goal.execute!(call.input, { toolCallId: call.toolCallId, messages: [], context: {} });
    expect(await stop(true)).toBe(false);
    expect(await stop()).toBe(false);
    expect(terminal.take()).toBeUndefined();
});
