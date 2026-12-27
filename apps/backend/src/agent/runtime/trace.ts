import { createHash, randomUUID } from 'node:crypto';

import type { SessionEventSource, SessionTurnOutcome } from '@zhuixun/shared';

import type { ToolSource } from '@/agent/tools/core/assembly';
import { createLogger } from '@/platform/logging/index';

const log = createLogger('AgentTrace');
function ref(value?: string) {
    return value ? createHash('sha256').update(value).digest('hex').slice(0, 16) : undefined;
}

export type Budget = {
    stable: number;
    volatile: number;
    tools: number;
    messages: number;
    lastUsage: number;
    threshold: number;
    reserve: number;
};
type Sink = (event: Record<string, unknown>) => void;
// 只投影关联标识和计数。模型生成的调用 ID、第三方工具名也可能夹带用户内容。
export function startTrace(
    origin: SessionEventSource,
    sessionId: string,
    turnId?: string,
    sink: Sink = (data) => log.info('agent.run', data)
) {
    const runId = randomUUID(),
        session = ref(sessionId),
        turn = ref(turnId);
    let step = 0,
        ended = false;
    function emit(event: string, fields: Record<string, unknown> = {}) {
        if (ended) return;
        try {
            sink({ runId, session, turn, origin, step, event, ...fields });
        } catch {
            /* 诊断失败不能中断审批或写回。 */
        }
    }
    emit('start');
    return {
        recovery(event: 'retry' | 'recovered' | 'compacted') {
            emit(event);
        },
        usage(inputTokens?: number, outputTokens?: number) {
            emit('usage', { inputTokens, outputTokens });
        },
        budget({ stable, volatile, tools, messages, lastUsage, threshold, reserve }: Budget) {
            emit('budget', { stable, volatile, tools, messages, lastUsage, threshold, reserve });
        },
        approval(name: string, id: string | undefined, decision: string | undefined, source?: ToolSource) {
            emit('approval', { tool: ref(name), call: ref(id), decision, source });
        },
        observe(part: { type: string; toolName?: string; toolCallId?: string }) {
            if (part.type === 'start-step') step++;
            if (['tool-call', 'tool-result', 'tool-error', 'finish-step', 'error', 'abort'].includes(part.type))
                emit(part.type, { tool: ref(part.toolName), call: ref(part.toolCallId) });
        },
        finish(outcome: SessionTurnOutcome, saved?: boolean, pending?: boolean, stopReason?: string) {
            emit('finish', { outcome, saved, pending, stopReason });
            ended = true;
        }
    };
}
export type RunTrace = ReturnType<typeof startTrace>;
