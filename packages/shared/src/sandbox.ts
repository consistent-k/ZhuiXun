/** 仅报告本机系统隔离能力。执行策略由已验证的会话审批模式决定。 */
export interface SandboxStatus {
    available: boolean;
    reason?: string;
}
