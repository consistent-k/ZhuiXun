import type { ReasoningEffort, AgentProgressEvent, ApprovalMode } from '@zhuixun/shared';

import { type LoopGuard } from '@/agent/loop/guard';
import type { RunTrace } from '@/agent/runtime/trace';
import type { WebReader } from '@/agent/tools/builtin/web-reader';
import { type ToolHookRunner } from '@/agent/tools/core/hook-wrapper';
import type { GoalSubmission } from '@/agent/tools/core/submission';
import type { SandboxPolicy } from '@/platform/sandbox';

/**
 * 发起会话时解析好的工作区上下文：主目录（shell cwd）、附加目录、失活提示，以及项目是否被信任。
 * 由 chat 路由在请求作用域内探活后传入，三种 agent 共用。
 */
export interface AgentWorkspace {
    sandbox?: SandboxPolicy;
    delegated?: boolean;
    scratchDir?: string;
    /** 主工作目录（会话 shell cwd）；缺省走临时工作区 */
    primaryDir?: string;
    temporaryDir?: string;
    /** 附加工作目录（primary 之外、探活通过的绝对路径） */
    additionalDirs?: string[];
    /** 失活根提示（主根失效回落 / 附加根被丢弃），注入系统提示词告知模型 */
    warnings?: string[];
    /** 项目被用户显式信任：其根范围内的安全命令/写入在对话中自动放行 */
    trusted?: boolean;
    reviewRoot?: string;
}

/** 单轮内可变标记：工具 execute 置位、prepareStep 读取（同一轮共享）。 */
export interface TurnFlags {
    goalSubmission?: GoalSubmission;
    planAction?: 'create' | 'unlinked';
    reader?: WebReader;
    childStatus?: () => { agentId: string; state?: string }[];
    interruptChildren?: () => Promise<void>;
    /** 本轮已创建定时任务：后续 step 收走全部工具，只允许一次纯文本确认（§11 决策）。 */
    automationCreated: boolean;
}

/** 单轮运行期选项：由 chat service 创建并持有，以便流结束后读取停止原因。 */
export interface AgentRuntimeOptions {
    reasoning?: ReasoningEffort;
    continuing?: boolean;
    goalExecutionId?: string;
    onAgentProgress?: (event: AgentProgressEvent) => void;
    trace?: RunTrace;
    /** 后台任务不能重新武装目标，否则重置轮数上限后可无限自驱。 */
    background?: boolean;
    approvalMode?: ApprovalMode;
    approvalRequest?: string;
    signal?: AbortSignal;
    /** 工具循环护栏；缺省时按应用设置新建（仍会显式设置 stopWhen）。 */
    loopGuard?: LoopGuard;
    /** Hooks 运行器（PreToolUse 进审批管线，PostToolUse 包装工具 execute）；缺省不执行 hooks。 */
    hooks?: ToolHookRunner;
    /** 单轮可变标记；缺省时由 agent 工厂新建。 */
    turnFlags?: TurnFlags;
}

/**
 * 渐进式历史消息的最小结构：只关心 parts 里的工具调用 type 与 input。
 * 用结构化最小类型而非 UIMessage，避免把 AI SDK 的完整消息类型耦合进来。
 */
interface HistoryToolPart {
    type?: string;
    input?: unknown;
}
export interface HistoryMessage {
    parts?: HistoryToolPart[];
}
