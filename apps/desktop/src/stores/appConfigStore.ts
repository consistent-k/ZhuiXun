import { create } from 'zustand';

import { SUCCESS_CODE } from '@/constant/code';
import { fetchAppSettingsApi, type AgentMode } from '@/services';

import { createConfigMirror } from './config-mirror';

/**
 * 应用级偏好 store。真源在后端 settings.json（`app` 段），本 store 是运行时镜像：
 * 启动时 `hydrate()` 拉一次，设置页保存后同步更新，chat 发起请求时读取 `defaultAgentMode`。
 * 不持久化到 localStorage（避免与后端真源分叉）。
 */
interface AppConfigState {
    defaultAgentMode: AgentMode;
}

interface AppConfigActions {
    setDefaultAgentMode: (mode: AgentMode) => void;
    refresh: () => Promise<void>;
    /** 从后端拉取一次（去重：并发/重复调用共享同一 promise）。 */
    hydrate: () => Promise<void>;
}

export const useAppConfigStore = create<AppConfigState & AppConfigActions>((set) => {
    const mirror = createConfigMirror<AppConfigState>(async () => {
        const res = await fetchAppSettingsApi();
        return res.code === SUCCESS_CODE && res.data ? { defaultAgentMode: res.data.defaultAgentMode } : undefined;
    }, set);
    return {
        defaultAgentMode: 'routed',
        setDefaultAgentMode: (mode) => mirror.apply({ defaultAgentMode: mode }),
        hydrate: mirror.hydrate,
        refresh: mirror.refresh
    };
});
