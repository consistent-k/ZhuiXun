export interface AgentProfile {
    id: string;
    name: string;
    instructions: string;
    model?: string;
    access: 'text' | 'read' | 'research' | 'execute';
    allowedTools?: string[];
    enabled: boolean;
    automation: boolean;
    maxSteps: number;
    maxTokens: number;
    costLimit?: number;
    currency?: 'CNY' | 'USD';
}
export interface AgentRun {
    agentId?: string;
    id: string;
    sessionId?: string;
    /** 主模型按分工命名，续聊保留。名称不决定工具权限。 */
    name: string;
    mode: 'task' | 'review' | 'propose';
    templateId?: string;
    description: string;
    model: string;
    state:
        | 'proposed'
        | 'applying'
        | 'denied'
        | 'conflict'
        | 'queued'
        | 'running'
        | 'interrupted'
        | 'completed'
        | 'failed'
        | 'canceled';
    createdAt: number;
    endedAt?: number;
    steps: number;
    tokens?: number;
    stepUsage?: { input?: number; output?: number; tools: number; finalizing: boolean }[];
    cost?: { currency: 'CNY' | 'USD'; amount: number };
    tools: string[];
    error?: string;
    taskId?: string;
    result?: string;
    retryOf?: string;
    canRetry?: boolean;
    canResume?: boolean;
    parentWaiting?: boolean;
    attempt: number;
    automation: boolean;
    criteria?: string;
    acceptance?: string;
}

/** 聊天流的瞬态进度快照。不传工具参数、工具输出或完整运行记录。 */
export type AgentProgressEvent = Pick<
    AgentRun,
    'id' | 'name' | 'description' | 'state' | 'createdAt' | 'endedAt' | 'steps' | 'result' | 'error' | 'parentWaiting'
> & {
    agentId: string;
    seq?: number;
    lastTool?: string;
};
