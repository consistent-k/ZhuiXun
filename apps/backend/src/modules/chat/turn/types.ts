import type { AgentMode, ApprovalMode, SessionEventSource, SessionTurnOutcome } from '@zhuixun/shared';
import { type UIMessage } from 'ai';
import type { createUIMessageStream } from 'ai';

/** 一轮对话的输入（已完成 HTTP 层 zod 校验）。 */
export interface ChatTurnInput {
    baseMessageIds?: string[];
    expectedReplyId?: string;
    messages: UIMessage[];
    /** 单次覆盖：`providerName/modelName`；缺省用激活模型。 */
    model?: string;
    agentMode?: AgentMode;
    /** 单次风格覆盖；缺省时会话已存 id，再缺省跟随全局默认。 */
    personaId?: string;
    approvalMode?: ApprovalMode;
    approvalGrant?: string;
    sessionId?: string;
    projectId?: string;
    /**
     * 内部字段（不来自 HTTP）：本轮触发来源。后台唤醒/自驱轮次传 job/goal，
     * 用于会话忙闲登记与唤醒预算重置；缺省按真人输入（user）。
     */
    origin?: SessionEventSource;
    goalExecutionId?: string;
    /**
     * 内部字段：是否由 runChatTurn 登记会话忙闲。后台轮次由 background.ts 提前同步登记，
     * 这里传 false 避免重复计数；HTTP 路径缺省 true。
     */
    manageSession?: boolean;
}

export type ChatTurnStream = ReturnType<typeof createUIMessageStream<UIMessage>>;

export interface ChatTurnHandle {
    /** 直接交给 createUIMessageStreamResponse 的 UI 消息流。 */
    stream: ChatTurnStream;
    chatId: string;
    /** 有合法 sessionId 时才录制可恢复流（无会话 id 无法恢复）。 */
    canResume: boolean;
    /** 仅在本次流收尾后可用，后台消费方无需再次读取可能已更新的会话。 */
    readonly result?: { outcome: SessionTurnOutcome; goalDone: boolean };
    /** 自驱验收独立读取当前回复，不改变所有消费方共用的轮次结果契约。 */
    readonly goalOutput?: { message: UIMessage; pending: boolean };
}

/** 带 HTTP 语义的业务错误：路由据此映射状态码，其余异常按 500 处理。 */
export class ChatTurnError extends Error {
    constructor(
        readonly status: number,
        message: string
    ) {
        super(message);
        this.name = 'ChatTurnError';
    }
}
