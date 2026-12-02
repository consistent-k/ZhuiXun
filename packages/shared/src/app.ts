/** 对话工具加载模式：全量或渐进发现。 */
export type AgentMode = 'routed' | 'progressive';

/** GET /api/settings/app：服务端填充默认值、校正范围后的完整偏好。 */
export interface AppSettingsView {
    defaultAgentMode: AgentMode;
    autoCompactEnabled: boolean;
    /** 有效上下文窗口的触发百分比，50–95。 */
    autoCompactThreshold: number;
    /** 主 Agent 单轮步数上限，10–200。 */
    maxAgentSteps: number;
    /** 同错/同调用熔断阈值，2–10。 */
    repeatErrorLimit: number;
    /** 请求建立阶段重试次数，0–5。 */
    modelMaxRetries: number;
    promptCaching: boolean;
    /** 连续自动唤醒上限，1–20；当前仅由服务端配置。 */
    maxConsecutiveWakes: number;
    /** 自驱循环默认轮数，1–50；当前仅由服务端配置。 */
    goalMaxRounds: number;
}

/** PUT /api/settings/app 允许写入的字段；读取可见不代表允许通过 HTTP 修改。 */
export type AppSettingsPatch = Partial<
    Pick<
        AppSettingsView,
        | 'defaultAgentMode'
        | 'autoCompactEnabled'
        | 'autoCompactThreshold'
        | 'maxAgentSteps'
        | 'repeatErrorLimit'
        | 'modelMaxRetries'
        | 'promptCaching'
    >
>;
