import { it, expect, vi } from 'vitest';

import { ToolAssembly } from '@/agent/tools/core/assembly';
import { submissions } from '@/agent/tools/core/submission';
import { buildToolApproval } from '@/modules/chat/agents/assembly/approval';
import { deliveryGuard } from '@/modules/chat/turn/delivery';
import * as permission from '@/modules/permission';
import { flushPermissionAudit } from '@/modules/permission/policy';

it.each(['submit_goal', 'submit_review', 'submit_automation'] as const)(
    '%s 独立提交在全拒策略下可结算，重复 stop 只接受一次',
    async (name) => {
        const accept = vi.fn();
        const group = submissions([name], accept);
        const hooks = { matches: vi.fn(() => true), pre: vi.fn(), post: vi.fn() };
        const assembly = new ToolAssembly(hooks);
        assembly.mount('submission', group.tools);
        const deny = vi
            .spyOn(permission.getPolicyEngine(), 'evaluate')
            .mockResolvedValue({ decision: 'deny', reason: 'all' });
        try {
            const input =
                name === 'submit_review'
                    ? { verdict: 'revise', summary: 'a' }
                    : { status: name === 'submit_goal' ? 'done' : 'completed', summary: 'a' };
            const call = { toolName: name, toolCallId: '1', input };
            const check = buildToolApproval(undefined, undefined, { hooks, hasUi: name === 'submit_goal' });
            expect(await check({ toolCall: call })).toBe('not-applicable');
            const output = await assembly.tools[name].execute!(input, { toolCallId: '1', messages: [], context: {} });
            const event = {
                steps: [{ toolCalls: [call], toolResults: [{ ...call, output }], finishReason: 'tool-calls' }]
            } as unknown as Parameters<typeof group.stop>[0];
            expect(await group.stop(event)).toBe(true);
            expect(await group.stop(event)).toBe(true);
            expect(group.take()).toEqual({ name, input });
            expect(group.take()).toBeUndefined();
            expect(accept).toHaveBeenCalledTimes(1);
            expect(hooks.matches).not.toHaveBeenCalled();
            expect(await check({ toolCall: { toolName: 'Edit', input: {} } })).toMatchObject({ type: 'denied' });
        } finally {
            deny.mockRestore();
            await flushPermissionAudit();
        }
    }
);

it('提案使用 Edit 策略并记录原工具名', async () => {
    const engine = vi
        .spyOn(permission.getPolicyEngine(), 'evaluate')
        .mockResolvedValue({ decision: 'deny', reason: 'Edit' });
    const audit = vi.spyOn(permission, 'recordPermissionAudit').mockImplementation(() => {});
    try {
        const check = buildToolApproval();
        expect(await check({ toolCall: { toolName: 'apply_proposal', input: { file_path: 'a' } } })).toMatchObject({
            type: 'denied'
        });
        expect(engine).toHaveBeenCalledWith('Edit', expect.anything(), expect.anything());
        expect(audit).toHaveBeenCalledWith(expect.objectContaining({ toolName: 'apply_proposal' }));
    } finally {
        engine.mockRestore();
        audit.mockRestore();
    }
});

it('流式正文保留来源示例，仅过滤本轮实际登记行', async () => {
    const line = 'ZHUIXUN_SOURCE {"url":"https://example.org","title":"A"}';
    const example = line.replace('"A"', '"B"');
    const stream = deliveryGuard(() => true);
    const writer = stream.writable.getWriter();
    const output = new Response(
        stream.readable.pipeThrough(
            new TransformStream({
                transform(p, c) {
                    if (p.type === 'text-delta') c.enqueue(new TextEncoder().encode(p.text));
                }
            })
        )
    ).text();
    await writer.write({ type: 'tool-result', toolName: 'Bash', output: { exitCode: 0, stdout: line } } as never);
    for (const text of [example + '\n' + line.slice(0, 5), line.slice(5) + '\n'])
        await writer.write({ type: 'text-delta', id: 'a', text });
    await writer.close();
    expect(await output).toBe(example + '\n');
});
