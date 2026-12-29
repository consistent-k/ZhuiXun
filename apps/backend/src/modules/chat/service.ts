import { randomUUID } from 'node:crypto';

import type { AgentProgressEvent, SessionEventSource, SessionTurnOutcome } from '@zhuixun/shared';
import { createAgentUIStream, createUIMessageStream, type LanguageModelUsage, type UIMessage } from 'ai';
import type { UIMessageChunk } from 'ai';

import { maybeCompactContext, withPreOutputRecovery, type CompactionMarker } from '@/agent/compaction';
import { describeModelError } from '@/agent/model/resilience';
import { startTrace } from '@/agent/runtime/trace';
import { estimateTurn } from '@/agent/runtime/usage';
import { resolveSearchApproval } from '@/agent/tools/builtin/web-search';
import { withStreamObserver } from '@/modules/chat/stream-observer';
import { getConversationStore, isValidConversationId } from '@/modules/conversations';
import { rejectProposal } from '@/modules/delegation';
import { goalApprovalResolved } from '@/modules/goal';
import { createHookRunner } from '@/modules/hooks';
import type { SkillRegistry } from '@/modules/skills';
import {
    beginWorkspace,
    observeWorkspacePart,
    pruneWorkspace,
    readWorkspace,
    subscribeWorkspace,
    updateWorkspace
} from '@/modules/workspace';
import { createLogger } from '@/platform/logging/index';

import {
    createProgressiveAgent,
    createRoutedAgent,
    createTurnLoopGuard,
    type HistoryMessage,
    type TurnFlags
} from './agents/runner';
import { sessionRuntime } from './session-runtime';
import { deliveryGuard } from './turn/delivery';
import { resolveStopReason, finalizeTurn } from './turn/finalize';
import { accumulateTurnUsage, extractLatestUserText, toUsageMetadata } from './turn/messages';
import { persistTurn, maybeGenerateFirstTurnTitle } from './turn/persistence';
import { prepareTurn, prepareAttachments } from './turn/prepare';
import { recoveryHandlers } from './turn/recovery';
import { ChatTurnError, type ChatTurnInput, type ChatTurnHandle } from './turn/types';
import { TurnMachine } from './turn-machine';
import type { TurnPhase } from './turn-state';

export { ChatTurnError, type ChatTurnInput, type ChatTurnHandle, type ChatTurnStream } from './turn/types';

const log = createLogger('Chat');

/**
 * 执行一轮对话。
 *
 * 顺序（由 TurnMachine 保证）：
 *   preparing（模型/项目/工作区）→ starting（落 user + 启动标题）→ compacting → streaming
 *   → finalizing（落 assistant + 记忆维护）→ completed。
 * 失败在任意阶段进入 failed；已发生的落库不回滚。
 */
export async function runChatTurn(
    input: ChatTurnInput,
    registry: SkillRegistry | undefined,
    signal?: AbortSignal
): Promise<ChatTurnHandle> {
    if (!registry) throw new ChatTurnError(503, '服务尚未就绪（技能注册表未初始化）');

    const machine = new TurnMachine();
    const { agentMode, sessionId, projectId: requestedProjectId } = input;

    const store = getConversationStore();
    // 后台轮次在投递时已登记。前台必须在首个 await 之前占用，以免准备期间会话被回滚。
    const prepare = !!sessionId && isValidConversationId(sessionId) && input.manageSession !== false;
    const release = prepare ? sessionRuntime.reserveIdle(sessionId) : undefined;
    if (prepare && !release) throw new ChatTurnError(409, '会话正在处理其他操作，请稍后重试');
    // 会话忙闲收尾（try 内按 chatId 赋值；catch 也要能调用）。
    let leaveProject: (() => void) | undefined;
    let endSession: (outcome: SessionTurnOutcome) => void = () => {};

    try {
        // 在首次异步读取前登记，避免项目删除后仍按旧项目的目录和信任状态启动。
        if (requestedProjectId) {
            leaveProject = sessionRuntime.enterProjectTurn(requestedProjectId);
            if (!leaveProject) throw new ChatTurnError(409, '项目正在删除，请刷新后重试');
        }
        // ---------- preparing ----------
        const {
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
        } = await prepareTurn(input, store);
        const uiMessages = messages;
        const canResume = !!sessionId && isValidConversationId(sessionId);
        const chatId = sessionId && canResume ? sessionId : randomUUID();

        // 会话忙闲登记（供后台唤醒/自驱判断「该会话是否正在跑」）。后台路径由 background.ts 提前登记，
        // 这里传 manageSession:false 跳过；没有合法会话 id 的草稿轮无从唤醒，也不登记。
        const origin: SessionEventSource = input.origin ?? 'user';
        const trace = startTrace(origin, chatId, turnId);
        const approvedSearches: Array<() => void> = [];
        const trackSession = canResume && input.manageSession !== false;
        let sessionEnded = false;
        // 续跑开始时已消费审批，即使模型失败也要解除等待。只有新审批落库成功时才保留入口。
        let approvalConsumed = false;
        let result: ChatTurnHandle['result'];
        let goalOutput: ChatTurnHandle['goalOutput'];
        endSession = (outcome: SessionTurnOutcome) => {
            trace.finish(outcome);
            if (!trackSession || sessionEnded) return;
            sessionEnded = true;
            try {
                if (approvalConsumed) goalApprovalResolved(chatId);
            } finally {
                sessionRuntime.endTurn(chatId, origin, outcome);
            }
        };
        if (trackSession) sessionRuntime.beginTurn(chatId, origin);

        let aiTitle: string | undefined;

        // ---------- starting ----------
        machine.start(chatId);

        const { modelMessages, dropped, attachmentNotices } = await prepareAttachments(
            expandedMessages,
            chatId,
            config
        );
        const guard =
            input.baseMessageIds || input.expectedReplyId
                ? { baseMessageIds: input.baseMessageIds, expectedReplyId: input.expectedReplyId }
                : undefined;
        // 请求起始先落一次（含本轮 user 消息），刷新时能看到用户气泡。
        // 普通消息的起始写入由会话存储队列排序。交互续跑先消费待处理状态，再执行工具。
        if (canResume) {
            // 压缩提交会校验已落库的历史，先等当前轮消息写入再读取检查点。
            await persistTurn(
                store,
                chatId,
                uiMessages,
                { projectId, roots: sourceRoots, personaId, modelRef, approvalTurn },
                origin !== 'user' || continuing || !!guard,
                guard
            );
            approvalConsumed = continuing && origin === 'user';
            for (const decision of searchDecisions) {
                const arm = resolveSearchApproval(chatId, decision.id, decision.input, decision.approved);
                if (arm) approvedSearches.push(arm);
            }
            for (const edit of rejectedProposals)
                await rejectProposal(chatId, edit).catch(() => log.warn('提案拒绝记录更新失败'));
        }

        if (canResume && turnId) {
            await pruneWorkspace(
                chatId,
                uiMessages.filter((m) => m.role === 'user').map((m) => m.id)
            );
            await beginWorkspace(
                chatId,
                turnId,
                workspace.primaryDir ?? workspace.temporaryDir!,
                [workspace.primaryDir, ...(workspace.additionalDirs ?? [])].filter((r): r is string => !!r),
                !workspace.primaryDir,
                origin === 'goal' ? input.goalExecutionId : undefined
            );
        }

        // 首轮标题与主回答流并发生成，不阻塞流式。
        if (canResume) {
            void maybeGenerateFirstTurnTitle(store, chatId, expandedMessages, config, (t) => {
                aiTitle = t;
            });
        }

        // 失败如实回显：完整堆栈留服务端日志；限流/鉴权/模型不存在等归类为可读提示（附原始原因便于排查）。
        let streamFailed = false;
        // 只做格式化、无副作用：AI SDK 的 toUIMessageStream 也用它为每个 tool-error 生成 errorText，
        // 工具出错（如未知工具名、参数校验失败）会作为 output-error 交回模型继续处理，不代表本轮失败。
        const toClientError = (error: unknown) => {
            const raw = error instanceof Error ? `${error.name}: ${error.message}` : String(error);
            const friendly = describeModelError(error);
            return friendly ? `${friendly}\n（原因：${raw}）` : raw;
        };
        // 真正的整轮失败只有两种：模型流里的 error part（由 withStreamObserver 识别）、execute/合流抛错（外层 onError）。
        const failTurn = (error: unknown) => {
            streamFailed = true;
            log.error('流式执行出错', { err: error });
            machine.fail(error);
        };
        const loopGuard = createTurnLoopGuard();
        // SDK 先执行上一步已批准的工具，进入下一个 prepareStep 后才释放上一步占位。
        const turnFlags: TurnFlags = { automationCreated: false, planAction: approvalTurn?.planAction };
        // 每轮一个 hook 运行器：每次执行都重读配置与信任状态，hooks.json 被改后立即停止执行
        const hooks = createHookRunner({
            sandbox,
            scratchDir: workspace.temporaryDir ?? workspace.scratchDir,
            additionalDirs: workspace.additionalDirs,
            sessionId: chatId,
            projectId,
            cwd: workspace.primaryDir ?? workspace.temporaryDir
        });

        const stream = createUIMessageStream<UIMessage>({
            execute: async ({ writer }) => {
                let childrenSettled = false;
                const settleChildren = async () => {
                    if (childrenSettled) return;
                    await turnFlags.interruptChildren?.();
                    childrenSettled = true;
                };
                const unsubscribeWorkspace = canResume
                    ? subscribeWorkspace(chatId, (summary) => {
                          writer.write({ type: 'data-workspace-summary', data: summary, transient: true });
                      })
                    : () => undefined;
                try {
                    if (canResume && turnId) {
                        const initial = (await readWorkspace(chatId)).turns.find(
                            (turn) => turn.summary.turnId === turnId
                        )?.summary;
                        if (initial) writer.write({ type: 'data-workspace-summary', data: initial, transient: true });
                    }
                    let workspaceUpdates = Promise.resolve();
                    let streamMessages = modelMessages;
                    let compactionMarker: CompactionMarker | undefined;
                    let compactionUsageScope: string | undefined;

                    // ---------- compacting ----------
                    machine.to('compacting');
                    if (canResume) {
                        try {
                            const outcome = await maybeCompactContext({
                                store,
                                sessionId: chatId,
                                messages: modelMessages,
                                model: config,
                                signal,
                                onCompacting: () =>
                                    writer.write({
                                        type: 'data-compaction',
                                        data: { phase: 'start' },
                                        transient: true
                                    })
                            });
                            streamMessages = outcome.modelInput;
                            compactionMarker = outcome.marker;
                            compactionUsageScope = outcome.usageScope;
                        } catch (err) {
                            log.warn('上下文压缩失败（忽略，使用全量历史）', { err });
                        }
                        if (compactionMarker) {
                            writer.write({
                                type: 'data-compaction',
                                data: { phase: 'done', ...compactionMarker },
                                transient: true
                            });
                        }
                    }

                    // ---------- streaming ----------
                    machine.to('streaming');
                    const runtime = {
                        continuing,
                        goalExecutionId: origin === 'goal' ? input.goalExecutionId : undefined,
                        onAgentProgress: (data: AgentProgressEvent) =>
                            writer.write({ type: 'data-agent-progress', data, transient: true }),
                        turnFlags,
                        trace,
                        background: origin !== 'user',
                        loopGuard,
                        hooks,
                        approvalMode,
                        // 只审查本轮用户原文。无文本的请求不会沿用上一轮的授权，slash 展开也不算授权。
                        approvalRequest:
                            approvalMode === 'auto-review' ? extractLatestUserText(uiMessages, true) : undefined,
                        signal
                    };
                    const agent =
                        agentMode === 'progressive'
                            ? await createProgressiveAgent(
                                  registry,
                                  config,
                                  registry.getMCPAdapter(),
                                  registry.getMCPDiscovery(),
                                  sessionId,
                                  projectId,
                                  workspace,
                                  // 工具审批后续跑时据此预挂载历史里已动态加载过的技能/MCP 工具
                                  messages as HistoryMessage[],
                                  latestUserText,
                                  turnId,
                                  personaId,
                                  runtime
                              )
                            : await createRoutedAgent(
                                  registry,
                                  config,
                                  registry.getMCPAdapter(),
                                  sessionId,
                                  projectId,
                                  project?.skillPreset,
                                  workspace,
                                  latestUserText,
                                  turnId,
                                  personaId,
                                  runtime
                              );

                    for (const arm of approvedSearches) arm();
                    const handlers = recoveryHandlers({
                        trace,
                        agent,
                        config,
                        store,
                        chatId,
                        canResume,
                        signal,
                        writer,
                        modelMessages,
                        streamMessages,
                        onCompact(scope, marker) {
                            compactionUsageScope = scope;
                            if (marker) compactionMarker = marker;
                        }
                    });
                    // 观察放在恢复层外：已被重试恢复的首输出前错误不会到这里，只看到最终下发的 part。
                    const reactiveAgent = withStreamObserver(
                        withPreOutputRecovery(agent, handlers),
                        (part) => {
                            trace.observe(part);
                            if (part.type === 'finish') {
                                const combined =
                                    (part.totalUsage && turnFlags.reader?.merge(part.totalUsage)) || part.totalUsage;
                                trace.usage(combined?.inputTokens, combined?.outputTokens);
                            }
                            if (canResume && turnId && (part.type === 'tool-result' || part.type === 'source')) {
                                workspaceUpdates = workspaceUpdates
                                    .then(() => observeWorkspacePart(chatId, turnId, part))
                                    .catch((err) => log.warn('工作区摘要更新失败', { err }));
                            }
                            if (part.type === 'error') {
                                failTurn(part.error);
                            } else if (part.type === 'tool-error') {
                                log.warn('工具调用出错，错误已交回模型', {
                                    chatId,
                                    toolName: part.toolName,
                                    toolCallId: part.toolCallId,
                                    err: part.error
                                });
                            }
                        },
                        origin === 'user'
                            ? deliveryGuard(() => !!signal?.aborted || !!loopGuard.state.stopReason || streamFailed)
                            : undefined
                    );

                    // 只记录最后一步的 usage：它才代表本轮结束时的上下文大小。
                    // finish.totalUsage 是所有 step 的累加，多步工具轮会重复计算输入，不能用作压缩判阈基线。
                    let lastStepUsage: LanguageModelUsage | undefined;
                    let partialUsage = false;

                    const agentStream = await createAgentUIStream({
                        agent: reactiveAgent,
                        uiMessages: streamMessages,
                        // 请求中止必须传至模型流；仅接收 signal 而不转交会让断开后的生成继续消耗资源。
                        abortSignal: signal,
                        messageMetadata: ({ part }) => {
                            // 瞬态通知在切换会话后会丢失，随回复首块下发并由 SDK 合并到落库消息。
                            if (part.type === 'start' && (dropped.length || attachmentNotices.length))
                                return {
                                    ...(dropped.length
                                        ? { droppedAttachmentCount: dropped.length, attachmentFailures: dropped }
                                        : {}),
                                    ...(attachmentNotices.length ? { attachmentNotices } : {})
                                };
                            if (part.type === 'finish-step') {
                                lastStepUsage = part.usage;
                                // SDK 对缺报步骤按零累加，不能将已知小计误报为整轮消耗。
                                partialUsage ||= toUsageMetadata(part.usage).totalTokens == null;
                                return undefined;
                            }
                            if (part.type === 'finish') {
                                const combined = turnFlags.reader?.merge(part.totalUsage) ?? part.totalUsage;
                                const segmentTokens = partialUsage ? undefined : toUsageMetadata(combined).totalTokens;
                                const stopReason = resolveStopReason(loopGuard.state.stopReason, streamFailed);
                                if (loopGuard.state.stopReason) {
                                    log.info('工具循环护栏截停', { chatId, ...loopGuard.state });
                                }
                                return {
                                    finishReason: part.finishReason,
                                    usage: toUsageMetadata(lastStepUsage ?? part.totalUsage),
                                    ...accumulateTurnUsage(
                                        segmentTokens == null
                                            ? { usageMissing: true }
                                            : { turnTokens: segmentTokens, ...estimateTurn(config, combined) },
                                        continuing ? (uiMessages.at(-1)?.metadata ?? null) : undefined
                                    ),
                                    ...(compactionUsageScope ? { compactionUsageScope } : {}),
                                    ...(aiTitle ? { title: aiTitle } : {}),
                                    ...(compactionMarker ? { compaction: compactionMarker } : {}),
                                    ...(stopReason ? { stopReason, steps: loopGuard.state.steps } : {})
                                };
                            }
                            return undefined;
                        },
                        generateMessageId: () => randomUUID(),
                        // 轮结束（含审批暂停、出错、中断）落库：客户端已离开也不丢回复。
                        onEnd: canResume
                            ? async ({ messages: finalMessages, isAborted }) => {
                                  try {
                                      await settleChildren();
                                      const settled = await finalizeTurn({
                                          chatId,
                                          turnId,
                                          origin,
                                          uiMessages,
                                          finalMessages,
                                          goalSubmission: turnFlags.goalSubmission,
                                          isAborted,
                                          streamFailed,
                                          stopReason: loopGuard.state.stopReason,
                                          machine,
                                          store,
                                          settings: {
                                              projectId,
                                              roots: sourceRoots,
                                              personaId,
                                              modelRef,
                                              approvalTurn: approvalTurn
                                                  ? { ...approvalTurn, planAction: turnFlags.planAction }
                                                  : undefined
                                          },
                                          guard,
                                          hooks,
                                          workspaceUpdates
                                      });
                                      if (settled.saved && settled.pending) approvalConsumed = false;
                                      result = settled.result;
                                      trace.finish(
                                          result.outcome,
                                          settled.saved,
                                          settled.pending,
                                          loopGuard.state.stopReason
                                      );
                                      goalOutput = settled.goalOutput;
                                  } catch (error) {
                                      // 写盘和历史冲突异常也必须先标记失败，不能在 finally 中误报成功。
                                      result = { outcome: 'failed', goalDone: false };
                                      failTurn(error);
                                      throw error;
                                  } finally {
                                      endSession(result?.outcome ?? 'failed');
                                  }
                              }
                            : ({ isAborted }) =>
                                  trace.finish(
                                      streamFailed ? 'failed' : isAborted ? 'aborted' : 'completed',
                                      undefined,
                                      undefined,
                                      loopGuard.state.stopReason
                                  ),
                        onError: toClientError
                    });
                    // 顺序消费，确保 execute 出错时也释放摘要监听器，避免向已结束 writer 写入。
                    try {
                        const reader = (agentStream as unknown as ReadableStream<UIMessageChunk>).getReader();
                        try {
                            while (true) {
                                const item = await reader.read();
                                if (item.done) break;
                                writer.write(item.value);
                            }
                        } finally {
                            reader.releaseLock();
                        }
                    } finally {
                        unsubscribeWorkspace();
                    }
                } catch (error) {
                    if (canResume && turnId)
                        await updateWorkspace(chatId, turnId, (turn) => {
                            turn.summary.status = 'failed';
                        });
                    throw error;
                } finally {
                    // 流异常退出或模型提前收尾时，不能让写工具带着上一轮的检查点和审批上下文继续执行。
                    await settleChildren();
                    leaveProject?.();
                    unsubscribeWorkspace();
                }
            },
            onError: (error) => {
                try {
                    failTurn(error);
                } finally {
                    endSession('failed');
                }
                return toClientError(error);
            }
        });

        return {
            stream,
            chatId,
            canResume,
            get goalOutput() {
                return goalOutput;
            },
            get result() {
                return result;
            }
        };
    } catch (error) {
        leaveProject?.();
        machine.fail(error);
        endSession('failed');
        throw error;
    } finally {
        release?.();
    }
}

/** 供路由使用的阶段快照（诊断/日志，不参与业务）。 */
export function turnPhaseOf(machine: TurnMachine): TurnPhase {
    return machine.phase;
}
