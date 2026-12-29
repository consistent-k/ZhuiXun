import { tool, type StopCondition, type ToolSet } from 'ai';
import { z } from 'zod';

import { proposalSchema } from '@/agent/tools/delegation/worker-proposal';

const summary = z.string().trim().min(1).max(16000);
const schemas = {
    submit_goal: z.object({ status: z.enum(['done', 'wait']), summary }).strict(),
    submit_review: z.object({ verdict: z.enum(['pass', 'revise']), summary }).strict(),
    submit_proposal: proposalSchema,
    report_blocked: z.object({ reason: z.string().trim().min(1).max(4000) }).strict(),
    submit_automation: z.object({ status: z.enum(['completed', 'failed']), summary }).strict()
};
type Name = keyof typeof schemas;
export type Submission = { [K in Name]: { name: K; input: z.infer<(typeof schemas)[K]> } }[Name];
export type GoalSubmission = Extract<Submission, { name: 'submit_goal' }>['input'];
export const submissionNames = new Set<string>(Object.keys(schemas));
const descriptions: Record<Name, string> = {
    submit_goal: '单独提交本轮目标结论。全部达成选 done，须用户介入选 wait，summary 写明依据或阻塞原因。',
    submit_review: '独立取证后单独提交复核结论、范围与证据。仅全部达标选 pass，否则选 revise。',
    submit_proposal: '单独提交已读取文件的唯一替换提案。不执行写入。',
    report_blocked: '无法完成或仅部分完成时单独报告阻塞原因和已有证据。',
    submit_automation: '单独提交定时任务的执行结果和面向用户的说明，未完成选 failed。'
};

// 仅接纳本实例通过 SDK 校验并实际执行的独立收尾步骤。并行写入与结论没有先后关系。
export function submissions(names: Name[], accept?: (receipt: Submission) => void) {
    const tools: ToolSet = {};
    const executed = new Map<string, Submission>();
    let receipt: Submission | undefined;
    for (const name of names)
        tools[name] = tool({
            description: descriptions[name],
            inputSchema: schemas[name] as z.ZodType<Submission['input']>,
            execute: async (input, { toolCallId }) => {
                executed.set(toolCallId, { name, input } as Submission);
                return { received: true, requirement: '必须单独调用，若本步还有其他调用，请在下一步单独提交。' };
            }
        });
    const stop: StopCondition<ToolSet> = ({ steps }) => {
        const step = steps.at(-1);
        const call = step?.toolCalls?.[0];
        const result = step?.toolResults?.[0];
        const record = call && executed.get(call.toolCallId);
        // SDK 或收尾逻辑可能重复检查同一步。首个有效回执由 take 独占消费。
        if (
            !step ||
            step.toolCalls.length !== 1 ||
            step.toolResults.length !== 1 ||
            !call ||
            !result ||
            !record ||
            call.providerExecuted ||
            result.providerExecuted ||
            call.toolName !== record.name ||
            result.toolName !== record.name ||
            result.toolCallId !== call.toolCallId ||
            !['stop', 'tool-calls'].includes(step.finishReason)
        ) {
            // 非独立或伪造的结果不得在下一步重放。
            if (!receipt) executed.clear();
            return false;
        }
        if (receipt) return record === receipt;
        receipt = record;
        accept?.(record);
        return true;
    };
    return {
        tools,
        stop,
        take() {
            const value = receipt;
            receipt = undefined;
            executed.clear();
            return value;
        }
    };
}
