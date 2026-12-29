import { previewCommandHead } from '@/utils/commandHead';

import { dirnameOf, hostOf, parseMcpName, truncateSingleLine } from '../activity/format';

export type ApprovalRiskLevel = 'low' | 'medium' | 'high';

export interface ApprovalAssessment {
    level: ApprovalRiskLevel;
    /** 影响范围：命令头、目录、URL 域名、技能名等 */
    scope?: string;
}

function asRecord(value: unknown): Record<string, unknown> {
    return value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
}

function readString(record: Record<string, unknown>, keys: readonly string[]): string {
    for (const key of keys) {
        const value = record[key];
        if (typeof value === 'string' && value.trim()) return value.trim();
    }
    return '';
}

/** 只显示本地文件工具的目标；队列中不展开任意连接器参数或命令正文。 */
export function approvalFileTarget(toolName: string, input: unknown) {
    if (!['Read', 'Write', 'Edit', 'apply_proposal', 'Grep', 'Glob', 'LS'].includes(toolName)) return '';
    return readString(asRecord(input), ['file_path', 'path', 'directory']);
}

function isSensitivePath(filePath: string): boolean {
    const normalized = filePath.replace(/\\/g, '/');
    return /(^|\/)(\.git|\.ssh|\.zhuixun|etc|usr|bin|sbin|System|Library|Windows|Program Files)(\/|$)/i.test(
        normalized
    );
}

// SDK 原因是展示文案，不能据此推断审批来源。这里只按工具结构评估风险和范围。
export function assessApproval(toolName: string, input: unknown): ApprovalAssessment {
    const record = asRecord(input);

    if (toolName === 'Bash') {
        const command = readString(record, ['command']);
        const head = previewCommandHead(command);
        const level: ApprovalRiskLevel =
            head.reason === 'denylisted' ? 'high' : head.reason === 'compound' ? 'medium' : 'low';
        return { level, scope: head.head ?? truncateSingleLine(command, 80) };
    }

    if (toolName === 'Write' || toolName === 'Edit' || toolName === 'apply_proposal') {
        const filePath = readString(record, ['file_path', 'path']);
        return {
            level: isSensitivePath(filePath) ? 'high' : 'medium',
            scope: dirnameOf(filePath) || filePath
        };
    }

    if (toolName === 'create_skill' || toolName === 'update_skill') {
        return { level: 'high', scope: readString(record, ['name']) };
    }

    if (toolName === 'WebSearch')
        return { level: 'low', scope: truncateSingleLine(readString(record, ['query']) ?? '', 160) };
    if (toolName === 'WebFetch') {
        const url = readString(record, ['url']);
        return { level: 'low', scope: url ? hostOf(url) : undefined };
    }

    const mcp = parseMcpName(toolName);
    if (mcp) return { level: 'medium', scope: mcp.server };

    return { level: 'medium' };
}

export const RISK_LABEL: Record<ApprovalRiskLevel, string> = {
    low: '低风险',
    medium: '需注意',
    high: '高风险'
};
