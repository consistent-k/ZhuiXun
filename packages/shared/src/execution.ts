/** 主模型和本轮子任务合计，缺报时保留未知，费用按币种分别估算。 */
export interface ExecutionUsage {
    tokens?: number;
    costs: Partial<Record<'CNY' | 'USD', number>>;
    missingPrice: boolean;
    tools: number;
    agents: number;
    runIds: string[];
}
