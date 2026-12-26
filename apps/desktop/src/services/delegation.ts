import type { AgentProfile, AgentRun } from '@zhuixun/shared';

import request from '@/utils/request';

export const fetchAgents = () => request.get<AgentProfile[]>('/api/agents');
export const saveAgent = (agent: AgentProfile) =>
    request.put<AgentProfile[]>('/api/agents/' + (agent.id || 'new'), { data: agent });
export const restoreAgentDefaults = (id: string) =>
    request.post<AgentProfile[]>('/api/agents/' + id + '/restore-defaults');
export const deleteAgent = (id: string) => request.delete<AgentProfile[]>('/api/agents/' + id);
export const fetchRuns = () => request.get<AgentRun[]>('/api/agent-runs', { hideError: true });
export const cancelRun = (id: string) => request.post<boolean>('/api/agent-runs/' + id + '/cancel');
