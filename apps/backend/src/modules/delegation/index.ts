import { createLogger } from '@/platform/logging/index';

import { profiles, resolveAgentModel } from './profiles';
import { requireReview, startRun, recordRun, collectRuns, listRuns } from './runs';
import { sessionThreads } from './threads';

export { messageRun } from './threads';
export { resetCorruptProfiles, profiles, changeProfile, profileInput, ProfileError } from './profiles';
export {
    goalEvidence,
    resetCorruptRuns,
    unresolvedProposals,
    listRuns,
    cancelRun,
    clearRuns,
    cleanupRuns,
    proposalHandler,
    rejectProposal,
    updatePlan
} from './runs';

export async function delegationOptions(automation = false, sessionId?: string) {
    // 模板损坏时不挂载任何模板，动态委派仍受会话权限控制。
    const agents = (
        await profiles().catch(() => {
            createLogger('Delegation').warn('智能体配置无法加载，本轮不提供模板');
            return [];
        })
    ).filter((p) => p.enabled && (!automation || p.automation));
    return {
        pool: sessionThreads(automation ? undefined : sessionId),
        agents,
        automation,
        resolveModelRef: resolveAgentModel,
        readProfile: async (id: string) => (await profiles()).find((p) => p.id === id),
        canReplayProposal: async (id: string) => (await listRuns()).some((r) => r.id === id && r.state === 'proposed'),
        requireReview,
        startRun,
        collectRuns,
        recordRun
    };
}
