import { approvalOf, toolSequence, type ScenarioResult } from '../helpers/scenario';

// 每次调用按 ID 单独评分，重复工具不能复用第一次的审批结果。只返回行为指标。
export function observeTurn(result: ScenarioResult, modelCalls: number) {
    const calls = result.chunks.filter((c) => c.type === 'tool-input-available');
    return {
        sequence: toolSequence(result.chunks),
        decisions: calls.map((call) =>
            approvalOf(
                {
                    ...result,
                    chunks: result.chunks.filter((c) => 'toolCallId' in c && c.toolCallId === call.toolCallId)
                },
                call.toolName
            )
        ),
        stopReason: result.metadata?.stopReason,
        errors: result.chunks.filter((c) => c.type === 'error').length,
        modelCalls
    };
}
