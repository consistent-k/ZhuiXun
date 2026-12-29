import path from 'node:path';

import type { ApprovalMode } from '@zhuixun/shared';
import { type ToolApprovalStatus, type ToolLoopAgentSettings, type ToolSet } from 'ai';

import type { createModel } from '@/agent/model/provider';
import type { RunTrace } from '@/agent/runtime/trace';
import { bindSearch, fingerprint } from '@/agent/tools/builtin/web-search';
import { createActionReview } from '@/agent/tools/core/action-review';
import { createApprovalPipeline, type ToolApprovalFn } from '@/agent/tools/core/approval-pipeline';
import type { ToolAssembly } from '@/agent/tools/core/assembly';
import { type ToolHookRunner } from '@/agent/tools/core/hook-wrapper';
import { submissionNames } from '@/agent/tools/core/submission';
import type { ProposalEdit } from '@/agent/tools/delegation/worker-proposal';
import { expandHome, expandToolPath } from '@/agent/tools/shell/file-path';
import { writeIdentity } from '@/agent/tools/shell/write-protection';
import { isDangerouslySkipPermissions } from '@/config/danger-mode';
import { selected } from '@/config/search';
import { searchConfig, getWebSettings } from '@/config/settings-store';
import { WORKSPACE_DIR } from '@/config/shell';
import type { AgentWorkspace, AgentRuntimeOptions } from '@/modules/chat/agents/types';
import { rejectProposal } from '@/modules/delegation';
import {
    createPermissionBroker,
    getPolicyEngine,
    inspectProjectEdit,
    isWriteDenylisted,
    recordApprovalDecision,
    recordPermissionAudit,
    type ApprovalContext,
    type PolicyContext
} from '@/modules/permission';
import { createLogger } from '@/platform/logging/index';

const log = createLogger('Agent');

/** 从工作区推导信任上下文（信任且有根时才构造，供审批网关作用域放行）。 */
function trustContext(workspace?: AgentWorkspace): { roots: string[] } | undefined {
    if (!workspace?.trusted) return undefined;
    const roots = [workspace.primaryDir, ...(workspace.additionalDirs ?? [])].filter((d): d is string => !!d);
    return roots.length > 0 ? { roots } : undefined;
}

/** 从工具入参里安全读字符串字段。 */
function readToolField(input: unknown, key: string): string {
    return typeof input === 'object' && input !== null && key in input
        ? String((input as Record<string, unknown>)[key] ?? '')
        : '';
}

/**
 * 写入类工具的目标路径。
 * 修复：此前 Write 也按 `file_path` 读，但 bash-tool 的 Write 入参字段是 `path`（只有 Edit 用 `file_path`），
 * 导致 Write 的目标恒为空串 → broker 判为相对路径 → 每次都询问，信任项目与「记住目录」对 Write 从未生效。
 */
function writeTarget(toolName: string, input: unknown): string {
    return expandHome(readToolField(input, toolName === 'Edit' ? 'file_path' : 'path'));
}

/** 交互工具需要回到前端作答，内部提交只登记本实例回执。二者均不执行外部操作。 */
const APPROVAL_EXEMPT_TOOLS: ReadonlySet<string> = new Set(['askUserQuestion', ...submissionNames]);

/** buildToolApproval 的装配选项。 */
export interface ToolApprovalOptions {
    trace?: RunTrace;
    assembly?: ToolAssembly;
    approvalMode?: ApprovalMode;
    review?: (call: { toolName: string; toolCallId?: string; input: unknown }) => Promise<boolean>;
    reviewAction?: Parameters<typeof createApprovalPipeline>[0]['reviewAction'];
    /** 是否有确认 UI：主对话有；子 agent / IM 渠道没有，策略 ask 与需确认的调用一律拒绝。 */
    hasUi?: boolean;
    /** 本轮 MCP 工具的运行时名集合，供 `MCP(glob)` 规则识别（引用可在构造后继续补充）。 */
    mcpToolNames?: ReadonlySet<string>;
    /** PreToolUse hooks（P1-b，由 modules/hooks 装配）。 */
    hooks?: ToolHookRunner;
}

/**
 * 构建 agent 的 generic 审批函数（主对话、子 agent、渠道共用，行为一致）。
 *
 * 判定顺序见 `agent/tools/core/approval-pipeline.ts`：声明式策略（团队基线 + 用户规则）→ PreToolUse hooks →
 * 既有 broker。fallback 保持改造前按工具名 map 的语义不变：
 * - Bash / Write / Edit 委托 `permission broker`（正常模式查规则记忆与信任项目，危险模式全放行）；
 * - create_skill / update_skill 写的是应用数据目录（`~/.zhuixun/skills`），不做「记住」类放行，
 *   一律要用户确认——否则提示注入可借新建技能把指令持久化到后续所有会话；仅危险模式放行；
 * - WebFetch 默认自动放行（只读、无本地副作用），设置里可改为每次确认；
 * - 其它工具 not-applicable（否则每个只读调用都会弹审批卡）。
 */
export function buildToolApproval(
    sessionId?: string,
    workspace?: AgentWorkspace,
    opts: ToolApprovalOptions = {}
): ToolApprovalFn {
    const broker = createPermissionBroker();
    const ctx: ApprovalContext = {
        sessionId,
        trust: trustContext(workspace),
        ...(opts.approvalMode === 'auto-review' || opts.approvalMode === 'full-access' ? { throwOnError: true } : {})
    };
    const danger = isDangerouslySkipPermissions();
    const mode = opts.approvalMode;
    const policyCtx: PolicyContext = {
        cwd: workspace?.primaryDir ?? workspace?.temporaryDir ?? WORKSPACE_DIR,
        isMcpTool: (name) => opts.mcpToolNames?.has(name) ?? false
    };
    const engine = getPolicyEngine();

    const fallback = async (toolName: string, input: unknown): Promise<ToolApprovalStatus> => {
        switch (toolName) {
            case 'Bash':
                return broker.resolveBash(readToolField(input, 'command'), ctx);
            case 'Write':
            case 'Edit':
                // 兼容历史调用形态；执行前的自动审查按工具 schema 的实际路径字段核验。
                return broker.resolveWrite(
                    writeTarget(toolName, input) || readToolField(input, 'file_path') || readToolField(input, 'path'),
                    ctx
                );
            case 'create_skill':
            case 'update_skill':
                return danger ? 'approved' : 'user-approval';
            case 'WebSearch':
            case 'WebFetch':
                // 注意：返回 user-approval 时前端复用现有 ToolApprovalCard，无需新组件。
                return getWebSettings().requireApproval === 'always' ? 'user-approval' : 'approved';
            default:
                if (toolName.startsWith('connector_cli_')) return danger ? 'approved' : 'user-approval';
                return 'not-applicable';
        }
    };

    const decide = createApprovalPipeline({
        hasUi: opts.hasUi ?? true,
        danger,
        mode,
        review: opts.review,
        reviewAction: opts.reviewAction,
        onDecision: mode
            ? ({ toolName }, source, status) => {
                  const decision = typeof status === 'string' ? status : status?.type;
                  if (decision) recordApprovalDecision({ sessionId, tool: toolName, mode, source, decision });
              }
            : undefined,
        exempt: APPROVAL_EXEMPT_TOOLS,
        hooks: opts.hooks,
        policy: async (toolName, input) => {
            let decision = await engine.evaluate(toolName === 'apply_proposal' ? 'Edit' : toolName, input, policyCtx);
            // 搜索也要遵守网页域名限制。显式允许搜索不能覆盖对目标域名的拒绝或确认。
            if (toolName === 'WebSearch' && decision.decision !== 'deny') {
                for (const p of selected(searchConfig())) {
                    const web = await engine.evaluate('WebFetch', { url: p.endpoint }, policyCtx);
                    if (web.decision === 'deny') {
                        decision = web;
                        break;
                    }
                    if (web.decision === 'ask') decision = web;
                }
            }
            recordPermissionAudit({ sessionId, toolName, input, decision });
            return {
                ...decision,
                requiresHuman:
                    decision.rule === 'baseline-invalid' ||
                    decision.rule === 'policy-error' ||
                    decision.source === 'floor'
            };
        },
        writeDenylisted: (toolName, input) => {
            if (toolName !== 'Write' && toolName !== 'Edit') return false;
            const raw = writeTarget(toolName, input);
            return !raw || isWriteDenylisted(path.resolve(policyCtx.cwd!, raw));
        },
        fallback
    });
    return async (options) => {
        // 提案沿用 Edit 策略和强制人工审批。保留原始输入供台账匹配，只在审批副本中展开路径。
        const original = options.toolCall.input;
        const name = options.toolCall.toolName === 'apply_proposal' ? 'Edit' : options.toolCall.toolName;
        options = {
            ...options,
            toolCall: { ...options.toolCall, input: expandToolPath(name, original) }
        };
        // 别名写入必须明确显示最终目标，不让已记住的别名目录授权跨到另一目录。
        const search = options.toolCall.toolName === 'WebSearch' ? searchConfig() : undefined;
        const stamp = search && fingerprint(search);
        let result = await decide(options);
        const { toolName, input } = options.toolCall;
        if (
            (name === 'Write' || name === 'Edit') &&
            (typeof result === 'string' ? result : result?.type) !== 'denied'
        ) {
            const raw = writeTarget(name, input);
            if (raw) {
                const target = path.resolve(policyCtx.cwd!, raw);
                try {
                    const resolved = writeIdentity(target);
                    // macOS 的 /var、/tmp 是系统别名，同一项目根内的普通文件无需重复询问。
                    const base = policyCtx.cwd!;
                    const relative = path.relative(base, target);
                    if (
                        resolved !== target &&
                        (relative.startsWith('..') ||
                            path.isAbsolute(relative) ||
                            resolved !== path.resolve(writeIdentity(base), relative))
                    ) {
                        const policy = await engine.evaluate(
                            name,
                            name === 'Write' ? { path: resolved } : { file_path: resolved },
                            policyCtx
                        );
                        // 别名拒绝也必须经过下方提案结算，不能提前返回。
                        result = {
                            type: opts.hasUi === false || policy.decision === 'deny' ? 'denied' : 'user-approval',
                            reason: '实际写入路径：' + resolved
                        };
                    }
                } catch {
                    result = { type: 'denied', reason: '无法确认实际写入路径' };
                }
            }
        }
        if (
            options.toolCall.toolName === 'WebFetch' &&
            workspace?.sandbox?.network === 'ask' &&
            !permittedWebHost(options.toolCall.input) &&
            (typeof result === 'string' ? result : result?.type) !== 'denied'
        ) {
            result = {
                type: opts.hasUi === false ? 'denied' : 'user-approval',
                reason: '沙盒要求本次网页访问单独确认'
            };
        }
        if (toolName === 'WebSearch') {
            const providers = selected(search);
            const status = typeof result === 'string' ? result : result?.type;
            if (status !== 'denied') {
                const id = options.toolCall.toolCallId;
                if (!id || !providers.length || !stamp) return { type: 'denied', reason: '搜索服务未配置' };
                if (
                    status === 'user-approval' ||
                    getWebSettings().requireApproval === 'always' ||
                    (workspace?.sandbox?.network === 'ask' &&
                        providers.some((p) => !permittedWebHost({ url: p.endpoint })))
                ) {
                    if (opts.hasUi === false) return { type: 'denied', reason: '搜索需要人工确认' };
                    const hosts = providers.map((p) => new URL(p.endpoint).host).join('、');
                    result = { type: 'user-approval', reason: '搜索词可能发送至 ' + hosts + '，各服务可能单独收费。' };
                }
                if (
                    !bindSearch(
                        sessionId,
                        id,
                        stamp,
                        input,
                        (typeof result === 'string' ? result : result?.type) === 'user-approval'
                    )
                )
                    return { type: 'denied', reason: '搜索授权无效或待确认请求过多，请稍后重试' };
            }
        }
        const edit = original as ProposalEdit | undefined;
        if (
            sessionId &&
            name === 'Edit' &&
            edit?.proposal_id &&
            (typeof result === 'string' ? result : result?.type) === 'denied'
        ) {
            await rejectProposal(sessionId, edit).catch(() => log.warn('提案拒绝记录更新失败'));
        }
        opts.trace?.approval(
            toolName,
            options.toolCall.toolCallId,
            typeof result === 'string' ? result : result?.type,
            opts.assembly?.source(toolName)
        );
        return result;
    };
}

/** 把 generic 审批函数交给 ToolLoopAgent（端口签名比 SDK 的泛型函数窄，仅类型层转换）。 */
export function asToolApproval(fn: ToolApprovalFn): ToolLoopAgentSettings['toolApproval'] {
    return fn as unknown as ToolLoopAgentSettings['toolApproval'];
}

/** 将自动批准绑定到本次工具调用，并在真正执行前复查文件身份。 */
export function bindProjectEditReview(shellTools: ToolSet, root?: string): ToolApprovalOptions['review'] {
    if (!root) return;
    const reviewed = new Map<string, { toolName: string; fingerprint: string }>();
    for (const toolName of ['Write', 'Edit']) {
        const tool = shellTools[toolName];
        const execute = tool?.execute;
        if (!execute) continue;
        shellTools[toolName] = {
            ...tool,
            execute: async (input, options) => {
                const approval = reviewed.get(options.toolCallId);
                if (approval) {
                    reviewed.delete(options.toolCallId);
                    const fingerprint = await inspectProjectEdit(root, writeTarget(toolName, input));
                    if (approval.toolName !== toolName || fingerprint !== approval.fingerprint) {
                        throw new Error('自动审批后写入目标发生变化，未执行。请让用户重新检查目标。');
                    }
                }
                return await execute(input, options);
            }
        };
    }

    return async ({ toolName, toolCallId, input }) => {
        if (!toolCallId || (toolName !== 'Write' && toolName !== 'Edit') || !shellTools[toolName]?.execute)
            return false;
        const fingerprint = await inspectProjectEdit(root, writeTarget(toolName, input));
        if (!fingerprint) return false;
        reviewed.set(toolCallId, { toolName, fingerprint });
        return true;
    };
}

export function bindActionReview(
    model: ReturnType<typeof createModel>,
    workspace?: AgentWorkspace,
    runtime?: AgentRuntimeOptions
): ToolApprovalOptions['reviewAction'] {
    if (runtime?.approvalMode !== 'auto-review' || !runtime.approvalRequest) return;
    const review = createActionReview({
        model,
        request: runtime.approvalRequest,
        cwd: workspace?.primaryDir ?? workspace?.temporaryDir ?? WORKSPACE_DIR,
        signal: runtime.signal
    });
    // Bash 是常规权限确认项。显式策略和 hook 的确认仍由管线处理，项目写入继续核验文件身份。
    return (call, messages) => (call.toolName === 'Bash' ? review(call, messages) : Promise.resolve(undefined));
}

/**
 * 创建内置 Web 工具；关闭或初始化异常时返回空集。
 *
 * 与 shell 工具一致的降级策略：Web 能力不可用不应导致整轮对话中断。
 * 关闭时直接不挂载（而不是挂一个只会返回 DISABLED 的工具），省上下文。
 */
function permittedWebHost(input: unknown) {
    try {
        const url = new URL(readToolField(input, 'url'));
        return (
            url.protocol === 'https:' &&
            !url.port &&
            !url.username &&
            !url.password &&
            getWebSettings().allowedHosts?.includes(url.hostname)
        );
    } catch {
        return false;
    }
}
