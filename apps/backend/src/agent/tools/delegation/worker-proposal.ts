import { createHash } from 'node:crypto';

import { z } from 'zod';
export const workerInstructions =
    '只读执行助手。先用 Read 读取目标文件，再仅返回一个 JSON 对象 {"file_path":"与 Read 完全相同的路径","old_string":"唯一命中的原文","new_string":"替换文本"}。无法确认时说明原因。不能直接落盘。';
export function versionOf(content: string) {
    return createHash('sha256').update(content).digest('hex');
}
export function workerProposal(text: string, reads: Map<string, string>) {
    let value: unknown;
    try {
        value = JSON.parse(
            text
                .trim()
                .replace(/^```(?:json)?\s*/i, '')
                .replace(/```$/, '')
        );
    } catch {
        return;
    }
    const parsed = z
        .object({
            file_path: z.string().min(1),
            old_string: z.string().min(1).max(50000),
            new_string: z.string().max(50000)
        })
        .safeParse(value);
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
