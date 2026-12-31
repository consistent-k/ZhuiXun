import { create } from 'zustand';

import { SUCCESS_CODE } from '@/constant/code';
import { disarmGoalApi, fetchGoalApi, fetchJobsApi } from '@/services';
import type { GoalView } from '@/types/goal';
import type { JobView } from '@/types/job';

interface SessionRuntimeState {
    /** 各会话自驱状态（后端为真源，本地只做镜像） */
    goals: Record<string, GoalView>;
    /** 正在执行的后台任务 id -> 任务视图（用于 keep-awake 与状态展示） */
    runningJobs: Record<string, JobView>;
    /** 最近完成的后台任务（toast 之外可做轻量展示，保留最近一条） */
    lastFinishedJob?: JobView;
}

interface SessionRuntimeActions {
    /** 从 SSE / 接口写入自驱状态 */
    setGoal: (goal: GoalView) => void;
    /** 拉一次某会话自驱状态（打开会话时补历史态） */
    loadGoal: (sessionId: string) => Promise<void>;
    /** 手动停止自驱 */
    disarmGoal: (sessionId: string) => Promise<boolean>;
    /** 后台任务状态更新：running 进表，终态出表 */
    refreshJobs: () => Promise<void>;
    setJob: (job: JobView) => void;
    /** 清空（测试/退出用） */
    reset: () => void;
}

/** 终态判定与后端 JobStatus 对齐。 */
function isTerminal(status: JobView['status']): boolean {
    return status === 'succeeded' || status === 'failed' || status === 'cancelled';
}

// 打开会话时的旧 GET 不得覆盖停止响应或随后收到的 SSE。只保留在途请求标识。
// 按发起顺序保留在途读取。只有较新的成功结果可以淘汰旧读取，失败不取消其他快照。
const jobReads = new Set<Set<string>>();
const goalReads = new Map<string, symbol>();
export const useSessionRuntimeStore = create<SessionRuntimeState & SessionRuntimeActions>((set, get) => ({
    goals: {},
    runningJobs: {},

    setGoal: (goal) => {
        goalReads.delete(goal.sessionId);
        set((state) => ({ goals: { ...state.goals, [goal.sessionId]: goal } }));
    },

    loadGoal: async (sessionId) => {
        const request = Symbol();
        goalReads.set(sessionId, request);
        try {
            const res = await fetchGoalApi(sessionId);
            if (goalReads.get(sessionId) !== request || res.code !== SUCCESS_CODE) return;
            if (res.data?.sessionId === sessionId) get().setGoal(res.data);
            else if (res.data === null && get().goals[sessionId]) {
                // 服务端已清理目标，清理旧状态以免一直拦截退出。
                const goals = { ...get().goals };
                delete goals[sessionId];
                set({ goals });
            }
        } finally {
            if (goalReads.get(sessionId) === request) goalReads.delete(sessionId);
        }
    },

    disarmGoal: async (sessionId) => {
        const before = get().goals[sessionId];
        if (!before) return false;
        const res = await disarmGoalApi(sessionId, before);
        if (res.code !== SUCCESS_CODE || res.data?.sessionId !== sessionId || res.data.status !== 'disarmed')
            return false;
        if (get().goals[sessionId] === before) get().setGoal(res.data);
        else if (get().goals[sessionId]?.status !== 'disarmed') await get().loadGoal(sessionId);
        return get().goals[sessionId]?.status === 'disarmed';
    },

    // 首次订阅、重连均补拉全量快照；查询期间到达的新事件（包括终态）优先。
    refreshJobs: async () => {
        const changed = new Set<string>();
        jobReads.add(changed);
        try {
            const res = await fetchJobsApi();
            if (!jobReads.has(changed) || res.code !== SUCCESS_CODE || !Array.isArray(res.data)) return;
            const next: Record<string, JobView> = {};
            for (const job of res.data) if (!changed.has(job.id) && !isTerminal(job.status)) next[job.id] = job;
            for (const id of changed) {
                const live = get().runningJobs[id];
                if (live) next[id] = live;
            }
            for (const read of jobReads) {
                jobReads.delete(read);
                if (read === changed) break;
            }
            set({ runningJobs: next });
        } catch {
            /* 保留现有镜像，下一次聚焦或重连再试 */
        } finally {
            jobReads.delete(changed);
        }
    },
    setJob: (job) => {
        for (const read of jobReads) read.add(job.id);
        set((state) => {
            const next = { ...state.runningJobs };
            if (isTerminal(job.status)) delete next[job.id];
            else next[job.id] = job;
            return {
                runningJobs: next,
                ...(isTerminal(job.status) ? { lastFinishedJob: job } : {})
            };
        });
    },

    reset: () => {
        jobReads.clear();
        goalReads.clear();
        set({ goals: {}, runningJobs: {}, lastFinishedJob: undefined });
    }
}));
