import { create } from 'zustand';

import { SUCCESS_CODE } from '@/constant/code';
import {
    createAutomationApi,
    deleteAutomationApi,
    fetchAutomationsApi,
    runAutomationApi,
    setAutomationEnabledApi,
    subscribeAutomationEvents,
    updateAutomationApi
} from '@/services';
import type {
    AutomationCreateRequest,
    AutomationFilter,
    AutomationUpdateRequest,
    AutomationView
} from '@/types/automation';

interface AutomationState {
    /** 任务列表（后端为唯一真源，本地仅镜像） */
    automations: AutomationView[];
    /** 当前筛选态 */
    filter: AutomationFilter;
    /** 列表加载中 */
    loading: boolean;
    loadFailed: boolean;
    /** 未查看的完成事件数：侧栏「自动化任务」角标 */
    unseenSettles: number;
}

interface AutomationActions {
    /** 按当前筛选态从后端拉取列表 */
    refresh: () => Promise<void>;
    setFilter: (filter: AutomationFilter) => Promise<void>;
    create: (input: AutomationCreateRequest) => Promise<boolean>;
    update: (id: string, input: AutomationUpdateRequest) => Promise<boolean>;
    remove: (id: string) => Promise<boolean>;
    setEnabled: (id: string, enabled: boolean) => Promise<void>;
    runNow: (id: string) => Promise<string | null>;
    /** 记一次任务完成（全局 SSE 调用），累加未查看角标 */
    noteSettle: () => void;
    /** 打开管理页时清除角标 */
    clearUnseen: () => void;
    /** 挂载 SSE 订阅：收到事件就地刷新。返回取消订阅函数，页面卸载时调用 */
    subscribe: () => () => void;
}

export const useAutomationStore = create<AutomationState & AutomationActions>((set, get) => {
    // 已复现旧筛选 GET 覆盖当前列表；同一读取发布权也拥有 loading 的结束权。
    // 每次请求仍独立完成/拒绝，不把列表筛选与配置保存的失效语义混为一层。
    // 写入只判定成功，不用单条响应拼装列表：旧 GET 和旧写响应都可能晚到，
    // 且编辑 enabled 会改变筛选成员。成功后重读当前筛选，复用唯一列表发布入口。
    let refreshVersion = 0;
    // 写入已经成功后，重读失败不能让表单误以为创建失败，否则再次提交会生成重复任务。
    const refreshMirror = () =>
        get()
            .refresh()
            .catch(() => undefined);
    return {
        automations: [],
        filter: 'all',
        loading: false,
        loadFailed: false,
        unseenSettles: 0,

        refresh: async () => {
            const version = ++refreshVersion;
            set({ loading: true });
            try {
                const res = await fetchAutomationsApi(get().filter);
                if (version !== refreshVersion) return;
                if (res.code === SUCCESS_CODE && res.data) set({ automations: res.data, loadFailed: false });
                else set({ loadFailed: true });
            } catch (error) {
                if (version === refreshVersion) set({ loadFailed: true });
                throw error;
            } finally {
                if (version === refreshVersion) set({ loading: false });
            }
        },

        setFilter: async (filter) => {
            // 切换筛选时不能把上一组任务标成新筛选结果。
            if (filter !== get().filter) set({ filter, automations: [], loadFailed: false });
            await refreshMirror();
        },

        create: async (input) => {
            const res = await createAutomationApi(input);
            if (res.code !== SUCCESS_CODE || !res.data) return false;
            // 新建后重拉：当前筛选态可能不含新任务，交给后端按 filter 决定可见性
            await refreshMirror();
            return true;
        },

        update: async (id, input) => {
            const res = await updateAutomationApi(id, input);
            if (res.code !== SUCCESS_CODE || !res.data) return false;
            await refreshMirror();
            return true;
        },

        remove: async (id) => {
            const res = await deleteAutomationApi(id);
            if (res.code === SUCCESS_CODE) {
                await refreshMirror();
                return true;
            }
            return false;
        },

        setEnabled: async (id, enabled) => {
            const res = await setAutomationEnabledApi(id, enabled);
            if (res.code === SUCCESS_CODE && res.data) {
                await refreshMirror();
            }
        },

        runNow: async (id) => {
            const res = await runAutomationApi(id);
            return res.code === SUCCESS_CODE && res.data ? res.data.runId : null;
        },

        noteSettle: () => set((state) => ({ unseenSettles: state.unseenSettles + 1 })),

        clearUnseen: () => set({ unseenSettles: 0 }),

        subscribe: () => {
            return subscribeAutomationEvents(
                () => {
                    // dispatch / settle / changed 都可能改变行状态或列表构成，统一重拉保证与后端一致
                    void refreshMirror();
                },
                undefined,
                () => void refreshMirror()
            );
        }
    };
});
