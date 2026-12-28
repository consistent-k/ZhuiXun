import { randomUUID } from 'node:crypto';

import type { SessionEventSource, SessionTurnOutcome } from '@zhuixun/shared';
import type { UIMessage, UIMessageChunk } from 'ai';

import { getConversationStore, isValidConversationId, type StoredMessage } from '@/modules/conversations';
import { goalEvidence, unresolvedProposals } from '@/modules/delegation';
import { getGoalService } from '@/modules/goal';
import type { SkillRegistry } from '@/modules/skills';
import { getTaskStore } from '@/modules/tasks';
import { inspectFile, workspaceSummaries } from '@/modules/workspace';
import { createLogger } from '@/platform/logging/index';

import { goalReport } from './goal-report';
import { runChatTurn } from './service';
import { sessionRuntime } from './session-runtime';

const log = createLogger('BackgroundTurn');

/** 由 bootstrap 注入的注册表 getter（registry 是异步初始化的，不能在模块加载时取）。 */
let registryGetter: (() => SkillRegistry | undefined) | undefined;

/** 装配后台轮次能力：在 initializeServices 里传入 registry getter。 */
export function configureBackgroundTurns(getter: () => SkillRegistry | undefined): void {
    registryGetter = getter;
}

/** 落库消息 → UIMessage（parts 原样透传，缺失时用 content 兜底）。 */
function toUIMessages(messages: StoredMessage[]): UIMessage[] {
    return messages.map((m) => ({
        id: m.id,
        role: m.role,
        parts: (m.parts && m.parts.length > 0 ? m.parts : [{ type: 'text', text: m.content }]) as UIMessage['parts'],
        ...(m.metadata !== undefined ? { metadata: m.metadata } : {})
    }));
}

function userMessage(text: string): UIMessage {
    return {
        id: randomUUID(),
        role: 'user',
        parts: [{ type: 'text', text }] as UIMessage['parts']
    };
}

/**
 * 在指定会话后台跑一轮完整交互式对话（与 `/api/chat/stream` 同一套 runChatTurn 编排，
 * 因此压缩、标题、落库、审批、hooks 全部生效），只是没有 HTTP 请求方：流由本函数自行消费。
 *
 * 负责会话忙闲登记（begin/end），runChatTurn 侧以 `manageSession: false` 跳过重复登记。
 * 失败只记录日志并落一条失败提示消息，不向上抛——调用方是定时/后台路径，没人 await。
 */
function runBackgroundTurn(
    req: { sessionId: string; text: string; source: SessionEventSource },
    registry: SkillRegistry
): void {
    void (async () => {
        let outcome: SessionTurnOutcome = 'completed';
        let goalDone = false;
        try {
            const goal = req.source === 'goal' ? getGoalService().get(req.sessionId) : null;
            if (
                req.source === 'goal' &&
                (!goal || !(await getGoalService().readyForRound(req.sessionId, goal.executionId)))
            ) {
                outcome = 'aborted';
                return;
            }
            const initial = goal ? await getTaskStore().list(req.sessionId) : [];
            const store = getConversationStore();
            const conversation = isValidConversationId(req.sessionId) ? await store.get(req.sessionId) : null;
            // 完成通知可能在原会话删除之后才获投递，不能因此创建只有通知的空会话。
            if (req.source === 'job' && !conversation) return;
            if (goal && (!conversation || conversation.approvalTurn?.pending)) {
                getGoalService().deferRound(req.sessionId, goal.executionId, !!conversation);
                outcome = 'aborted';
                return;
            }
            const user = userMessage(req.text);
            const messages = [...toUIMessages(conversation?.messages ?? []), user];
            const handle = await runChatTurn(
                {
                    messages,
                    sessionId: req.sessionId,
                    origin: req.source,
                    goalExecutionId: goal?.executionId,
                    manageSession: false
                },
                registry
            );
            // 必须把流消费完：onEnd 落库、记忆维护、Stop hooks 都挂在流结束上。
            for await (const _chunk of handle.stream as AsyncIterable<UIMessageChunk>) {
                // 无 HTTP 消费方，忽略帧内容，只驱动流程走完。
            }
            // 流内 error/abort 不一定抛出异常，不能仅凭消费结束就判为成功。
            outcome = handle.result?.outcome ?? 'failed';
            goalDone = handle.result?.goalDone ?? false;
            if (goal) {
                const message = handle.goalOutput?.message;
                if (!message) {
                    outcome = 'failed';
                    goalDone = false;
                } else {
                    const turns = new Set([user.id, ...goal.rounds.map((r) => r.turnId)]);
                    // 先提取本轮提案，核查依赖异常时仍保留完整待验证链。
                    const fallback = goalReport(
                        goal,
                        user.id,
                        message,
                        goalDone,
                        !!handle.goalOutput?.pending,
                        initial,
                        initial,
                        []
                    );
                    fallback.proposalIds = [
                        ...new Set([...(goal.rounds.at(-1)?.proposalIds ?? []), ...(fallback.proposalIds ?? [])])
                    ];
                    let finalReport = fallback;
                    try {
                        const work =
                            goalDone && goal.requireArtifact ? await workspaceSummaries(req.sessionId, turns) : [];
                        const report = goalReport(
                            goal,
                            user.id,
                            message,
                            goalDone,
                            !!handle.goalOutput?.pending,
                            initial,
                            await getTaskStore().list(req.sessionId),
                            work,
                            await goalEvidence(req.sessionId, turns, user.id)
                        );
                        // 未关联清单的 Worker 也只能在审批、写入、回读均成功后交付。
                        const proposals = [...(goal.rounds.at(-1)?.proposalIds ?? []), ...(report.proposalIds ?? [])];
                        if (proposals.length) {
                            report.proposalIds = await unresolvedProposals(req.sessionId, proposals);
                            if (goalDone && !report.issue && report.proposalIds.length)
                                report.issue = '修改提案尚未验证，请核对审批和写入结果';
                        }
                        // 登记之后文件可能已被外部移走或清空。复查同一会话的可访问范围和属性，不读取正文。
                        if (goalDone && goal.requireArtifact && !report.issue) {
                            // 新登记的交付批次可替换前次失败的文件，仍须整批可访问。
                            const delivery = [...work].reverse().find((t) => t.artifacts.length);
                            for (const file of delivery?.artifacts ?? []) {
                                const info = await inspectFile(req.sessionId, file).catch(() => null);
                                if (!info?.stat.size) {
                                    report.issue = '交付文件不可用或为空，请核对后重新交付';
                                    break;
                                }
                            }
                        }
                        if (
                            !handle.goalOutput?.pending &&
                            goal.instruction !== getGoalService().get(req.sessionId)?.instruction
                        )
                            report.issue = '用户已更新要求，请按最新要求继续';
                        finalReport = report;
                    } catch (err) {
                        fallback.issue = '验收验证失败，请重新核查本轮提案与交付物';
                        log.warn('验收核查异常', { err });
                    }
                    getGoalService().report(req.sessionId, goal.executionId, finalReport);
                }
            }
            log.info('后台轮次完成', { sessionId: req.sessionId, source: req.source });
        } catch (error) {
            outcome = 'failed';
            const message = error instanceof Error ? error.message : String(error);
            log.error('后台轮次失败', { sessionId: req.sessionId, source: req.source, err: error });
            // 失败也要在会话里留痕，否则用户只看到消息石沉大海。
            await getConversationStore()
                .appendMessages(req.sessionId, [
                    {
                        id: randomUUID(),
                        role: 'assistant',
                        content: `自动执行失败：${message}`,
                        timestamp: Date.now(),
                        parts: [{ type: 'text', text: `自动执行失败：${message}` }]
                    }
                ])
                .catch(() => undefined);
        } finally {
            sessionRuntime.endTurn(req.sessionId, req.source, outcome, goalDone);
        }
    })();
}

/**
 * 启动一个后台轮次（SessionRuntime 的 starter）。
 *
 * 同步完成忙闲登记：投递方（deliver）返回后紧接着又投递时不会再开第二轮。
 * 同步抛错（registry 未就绪）时由 SessionRuntime 回滚唤醒预算。
 */
export function startBackgroundTurn(req: { sessionId: string; text: string; source: SessionEventSource }): void {
    const registry = registryGetter?.();
    if (!registry) throw new Error('服务尚未就绪（技能注册表未初始化）');
    sessionRuntime.beginTurn(req.sessionId, req.source);
    runBackgroundTurn(req, registry);
}
