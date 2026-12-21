export interface AgentProfile {
    id: string;
    name: string;
    instructions: string;
    model?: string;
    access: 'text' | 'read';
    enabled: boolean;
    automation: boolean;
    maxSteps: number;
    maxTokens: number;
    costLimit?: number;
    currency?: 'CNY' | 'USD';
    builtin: boolean;
}
export interface AgentRun {
    id: string;
    sessionId?: string;
    name: string;
    role: string;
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
    cost?: { currency: 'CNY' | 'USD'; amount: number };
    tools: string[];
    error?: string;
    taskId?: string;
    result?: string;
    retryOf?: string;
    canRetry?: boolean;
    attempt: number;
    automation: boolean;
    criteria?: string;
    acceptance?: string;
}
