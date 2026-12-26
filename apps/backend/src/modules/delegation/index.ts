import { createLogger } from '@/platform/logging/index';

import { profiles, resolveAgentModel } from './profiles';
import { startRun, recordRun } from './runs';
export {
    restoreBuiltinProfile,
    resetCorruptProfiles,
    profiles,
    changeProfile,
    profileInput,
    ProfileError
} from './profiles';
export {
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

export async function delegationOptions(automation = false) {
    // 配置损坏时禁用委派，不能回退到默认权限或影响常规对话。
    const agents = (
        await profiles().catch(() => {
            createLogger('Delegation').warn('智能体配置无法加载，本轮禁用委派');
            return [];
        })
    ).filter((p) => p.enabled && (!automation || (p.automation && p.id !== 'worker')));
    return { agents, automation, resolveModelRef: resolveAgentModel, startRun, recordRun };
}
