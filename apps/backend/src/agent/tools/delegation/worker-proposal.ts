import { createHash } from 'node:crypto';

import { z } from 'zod';
export const workerInstructions =
    '只读提案模式。先用 Read 读取目标文件，最后单独调用 submit_proposal，file_path 与 Read 完全相同，old_string 必须唯一匹配。无法确认时调用 report_blocked。不能直接落盘。';
export const proposalSchema = z
    .object({
        file_path: z.string().min(1),
        old_string: z.string().min(1).max(50000),
        new_string: z.string().max(50000)
    })
    .strict();
export function versionOf(content: string) {
    return createHash('sha256').update(content).digest('hex');
}
export function workerProposal(value: unknown, reads: Map<string, string>) {
    const parsed = proposalSchema.safeParse(value);
    if (!parsed.success) return;
    const edit = parsed.data;
    const content = reads.get(edit.file_path);
    if (!content || edit.old_string === edit.new_string || content.split(edit.old_string).length !== 2) return;
    return { ...edit, expected_version: versionOf(content) };
}

export interface ProposalEdit {
    file_path: string;
    old_string: string;
    new_string: string;
    expected_version?: string;
    proposal_id?: string;
    replace_all?: boolean;
}
export function proposalFingerprint(input: ProposalEdit) {
    // 仅保留待审批操作的摘要，避免在执行记录中再存一份文件正文。
    return versionOf(
        JSON.stringify([
            input.file_path,
            input.old_string,
            input.new_string,
            input.expected_version,
            !!input.replace_all
        ])
    );
}
export class ProposalConflict extends Error {}
export type ApplyProposal = <T>(input: ProposalEdit, execute: () => Promise<T>) => Promise<T>;
