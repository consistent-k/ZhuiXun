import { randomUUID } from 'node:crypto';
import path from 'node:path';

import type { AttachmentFailure } from '@zhuixun/shared';
import { getToolName, isToolUIPart, type UIMessage } from 'ai';

import { QuestionValidationError, validateQuestionMessages } from '@/agent/tools/builtin/question-validation';
import type { ProposalEdit } from '@/agent/tools/delegation/worker-proposal';
import { activeModel, modelByRef } from '@/config/model';
import { hasModelAuth } from '@/config/model-auth';
import { WORKSPACE_DIR } from '@/config/shell';
import type { ResolvedModel } from '@/config/types';
import { normalizeAttachments } from '@/modules/chat/attachments/normalize';
import { expandCommandParts } from '@/modules/chat/commands';
import type { ApprovalTurn, IConversationService } from '@/modules/conversations';
import { isValidConversationId } from '@/modules/conversations';
import { getProjectStore, resolveEffectiveRoots } from '@/modules/projects';
import { hostPolicy, workspacePolicy } from '@/platform/sandbox';

import { type AgentWorkspace } from '../agents/runner';
import { hasDesktopApprovalGrant } from '../approval-grants';

import { extractLatestUserText, extractLatestUserMessageId } from './messages';
import { ChatTurnError, type ChatTurnInput } from './types';

function assertValidQuestionMessages(messages: UIMessage[]): void {
    try {
        validateQuestionMessages(messages);
    } catch (error) {
        if (error instanceof QuestionValidationError) throw new ChatTurnError(error.status, error.message);
        throw error;
    }
}

/** 解析模型：请求指定引用优先，否则用激活模型；密钥始终留在后端。 */
function resolveModel(ref?: string): ResolvedModel {
    const config = ref ? modelByRef(ref) : activeModel();
    if (!config || !hasModelAuth(config)) {
        throw new ChatTurnError(
            400,
            ref
                ? `模型引用无效或未配置密钥：${ref}`
                : '未配置激活模型，请先在「设置 → 模型配置」中添加 provider 并选择激活模型'
        );
    }
    return config;
}

export async function prepareTurn(input: ChatTurnInput, store: IConversationService) {
    const { sessionId, projectId: requestedProjectId } = input;
    let { messages } = input;
    assertValidQuestionMessages(messages);
    const sessionConv = sessionId && isValidConversationId(sessionId) ? await store.get(sessionId) : null;
    const turnId = extractLatestUserMessageId(messages);
    const latest = messages.at(-1);
    const saved = sessionConv?.messages?.at(-1);
    const stepStart = latest?.parts?.map((part) => part.type).lastIndexOf('step-start') ?? -1;
    const submitted =
        latest?.role === 'assistant'
            ? (latest.parts ?? [])
                  .slice(stepStart + 1)
                  .filter(isToolUIPart)
                  .filter(
                      (part) =>
                          part.state === 'approval-responded' ||
                          (getToolName(part) === 'askUserQuestion' && part.state === 'output-available')
                  )
            : [];
    const submittedById = new Map(submitted.map((part) => [part.toolCallId, part]));
    const continuing = submitted.length > 0;
    const searchDecisions: { id: string; input: unknown; approved: boolean }[] = [];
    const rejectedProposals: ProposalEdit[] = [];

    if (continuing) {
        const savedTurnId = sessionConv?.messages?.filter((msg) => msg.role === 'user').at(-1)?.id;
        if (
            !saved ||
            saved.role !== 'assistant' ||
            saved.id !== latest?.id ||
            savedTurnId !== turnId ||
            submittedById.size !== submitted.length
        ) {
            throw new ChatTurnError(409, '会话交互已更新，请重新打开会话');
        }
        const pending = sessionConv?.approvalTurn?.turnId === turnId ? sessionConv?.approvalTurn?.pending : undefined;
        // 会话整单写入接口可编辑历史。工具批准只认流结束时由服务端登记的待执行快照。
        if ((!pending || pending.id !== saved.id) && submitted.some((part) => part.state === 'approval-responded')) {
            throw new ChatTurnError(409, '待审批工具已失效，请重新发起请求');
        }
        const savedParts = ((pending?.id === saved.id ? pending.parts : saved.parts) ?? []) as UIMessage['parts'];
        const savedStep = savedParts.map((part) => part.type).lastIndexOf('step-start');
        // SDK 会执行续跑消息中的已批准调用。入参和工具名必须使用服务端保存的快照。
        const parts = savedParts.map((part, index): UIMessage['parts'][number] => {
            if (index <= savedStep || !isToolUIPart(part)) return part;
            const response = submittedById.get(part.toolCallId);
            if (!response) return part;
            submittedById.delete(part.toolCallId);
            if (
                part.state === 'approval-requested' &&
                response.state === 'approval-responded' &&
                part.approval.id === response.approval?.id &&
                typeof response.approval.approved === 'boolean'
            ) {
                if (getToolName(part) === 'WebSearch')
                    searchDecisions.push({
                        id: part.toolCallId,
                        input: part.input,
                        approved: response.approval.approved
                    });
                // 只信任服务端保存的提案正文，客户端仅提供匹配的审批决定。
                if (!response.approval.approved && ['Edit', 'apply_proposal'].includes(getToolName(part))) {
                    const edit = part.input as ProposalEdit | undefined;
                    if (edit?.proposal_id) rejectedProposals.push(edit);
                }
                return {
                    ...part,
                    state: 'approval-responded',
                    approval: {
                        ...part.approval,
                        approved: response.approval.approved
                    }
                };
            }
            if (
                part.state === 'input-available' &&
                getToolName(part) === 'askUserQuestion' &&
                response.state === 'output-available' &&
                getToolName(response) === 'askUserQuestion'
            ) {
                return { ...part, state: 'output-available', output: response.output };
            }
            throw new ChatTurnError(409, '会话交互已更新，请重新打开会话');
        });
        if (submittedById.size) throw new ChatTurnError(409, '会话交互已更新，请重新打开会话');
        messages = [...messages.slice(0, -1), { ...latest, metadata: saved.metadata, parts }];
        assertValidQuestionMessages(messages);
    } else if (
        latest?.role === 'assistant' &&
        latest.parts?.some(
            (part) => isToolUIPart(part) && (part.state === 'approval-requested' || part.approval?.approved === true)
        )
    ) {
        throw new ChatTurnError(409, '待审批工具已失效，请重新发起请求');
    }

    // 续跑只认服务端记录。旧会话没有记录时按默认审批处理。
    const approvalMode = continuing
        ? sessionConv?.approvalTurn?.turnId === turnId
            ? sessionConv?.approvalTurn?.mode
            : undefined
        : input.approvalMode;
    // 完全访问必须由前台本轮提交仍有效的桌面授权。后台投递不继承会话曾用过的模式。
    if (
        approvalMode === 'full-access' &&
        ((input.origin ?? 'user') !== 'user' ||
            input.manageSession === false ||
            !turnId ||
            !hasDesktopApprovalGrant(sessionId, input.approvalGrant))
    ) {
        throw new ChatTurnError(403, '完全访问只对当前已授权的桌面会话有效，请重新确认');
    }
    const sandbox = approvalMode === 'full-access' ? hostPolicy : workspacePolicy;
    const approvalTurn: ApprovalTurn | undefined = turnId
        ? {
              turnId,
              mode: approvalMode ?? 'ask',
              ...(continuing && sessionConv?.approvalTurn?.turnId === turnId && sessionConv.approvalTurn.planAction
                  ? { planAction: sessionConv.approvalTurn.planAction }
                  : {})
          }
        : undefined;
    // 只保存显式选择，默认模型在发起每轮对话时解析。
    const modelRef = input.model ?? sessionConv?.modelRef;
    const config = resolveModel(modelRef);
    // 回收站项目仍可读取文件，不能重新启用原来的信任和工作目录。
    const savedProject = requestedProjectId ? await getProjectStore().get(requestedProjectId) : null;
    const project = savedProject?.deleted ? null : savedProject;
    const projectId = project ? requestedProjectId : undefined;
    // slash 命令展开只作用于喂模型的副本，落库保留用户原文。
    const expandedMessages = await expandCommandParts(messages);
    const latestUserText = extractLatestUserText(expandedMessages);
    const sourceRoots = sessionConv?.roots ?? project?.roots;
    const personaId = input.personaId ?? sessionConv?.personaId;
    const resolvedRoots = await resolveEffectiveRoots(sourceRoots);
    const scratchDir = path.join(
        WORKSPACE_DIR,
        sessionId && isValidConversationId(sessionId) ? sessionId : randomUUID()
    );
    const workspace: AgentWorkspace = {
        sandbox,
        scratchDir,
        primaryDir: resolvedRoots.primaryDir,
        ...(!resolvedRoots.primaryDir ? { temporaryDir: scratchDir } : {}),
        additionalDirs: resolvedRoots.additionalDirs,
        warnings: resolvedRoots.warnings,
        trusted: project?.trusted,
        // 已冻结的主根必须仍在当前可信项目的根集合内，移动项目后不沿用旧根做自动审查。
        ...(approvalMode === 'auto-review' &&
        project?.trusted &&
        project.roots?.some((root) => root.path === resolvedRoots.primaryDir)
            ? { reviewRoot: resolvedRoots.primaryDir }
            : {})
    };
    return {
        messages,
        turnId,
        continuing,
        rejectedProposals,
        searchDecisions,
        approvalMode,
        sandbox,
        approvalTurn,
        modelRef,
        config,
        project,
        projectId,
        expandedMessages,
        latestUserText,
        sourceRoots,
        personaId,
        workspace
    };
}
export async function prepareAttachments(expandedMessages: UIMessage[], chatId: string, config: ResolvedModel) {
    // 附件归一化：远端 provider 取不到 localhost，调模型前展开为内联字节；原始消息仍用于落库。
    let dropped: AttachmentFailure[] = [];
    const attachmentNotices: string[] = [];
    const normalized = await normalizeAttachments(
        expandedMessages,
        chatId,
        (message, failures) => {
            // 历史附件在每轮都会重新解析，只提示本次发送，避免审批续跑和追问重复弹窗。
            if (message === expandedMessages.at(-1)) dropped = failures;
        },
        (message, notice) => {
            if (message === expandedMessages.at(-1)) attachmentNotices.push(notice);
        }
    );

    // SDK 也校验 file.mediaType，仅放宽门禁仍会在流启动时失败。只在模型副本中补全明确的图片类型。
    const modelMessages = normalized.map((m) => {
        if (!m.parts?.some((p) => p.type === 'file' && !p.mediaType)) return m;
        return {
            ...m,
            parts: m.parts.map((p) => {
                if (p.type !== 'file' || p.mediaType) return p;
                const ext = (
                    /^data:image\/(png|jpeg|gif|webp)[;,]/i.exec(p.url)?.[1] ??
                    (!p.url.startsWith('data:')
                        ? (/\.(png|jpe?g|gif|webp)$/i.exec(p.url.split(/[?#]/)[0])?.[1] ??
                          /\.(png|jpe?g|gif|webp)$/i.exec(p.filename ?? '')?.[1])
                        : undefined)
                )?.toLowerCase();
                return ext ? { ...p, mediaType: 'image/' + (ext === 'jpg' ? 'jpeg' : ext) } : p;
            })
        };
    });
    // 限制来自后端保存的模型配置。检查展开后的实际模型输入，CSV 等已转成文本的附件不受影响。
    if (config.attachmentMode) {
        const unsupported = modelMessages.some((m) =>
            m.parts?.some(
                (p) => p.type === 'file' && (config.attachmentMode === 'text' || !p.mediaType?.startsWith('image/'))
            )
        );
        if (unsupported)
            throw new ChatTurnError(
                400,
                `当前模型已设置为仅接收${config.attachmentMode === 'text' ? '文本' : '文本和图片'}。请切换兼容模型或移除不支持的附件，历史消息中的附件也会参与检查。`
            );
    }

    return { modelMessages, dropped, attachmentNotices };
}
