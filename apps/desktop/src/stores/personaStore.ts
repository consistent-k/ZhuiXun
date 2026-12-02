import { create } from 'zustand';

import { SUCCESS_CODE } from '@/constant/code';
import { fetchPersonasApi, type PersonaConfigView } from '@/services';

import { createConfigMirror } from './config-mirror';

interface PersonaActions {
    /** 从后端拉取一次；并发/重复调用共享同一 promise。 */
    hydrate: () => Promise<void>;
    /** 用后端返回的完整配置替换镜像。 */
    applyConfig: (config: PersonaConfigView) => void;
    /** 强制重拉（设置页批量操作后可用）。 */
    refresh: () => Promise<void>;
}

/**
 * 风格配置的运行时镜像。真源在 backend settings.json；
 * 与 appConfigStore 一致不落 localStorage，避免与后端分叉。
 */
export const usePersonaStore = create<PersonaConfigView & PersonaActions>((set) => {
    const mirror = createConfigMirror<PersonaConfigView>(
        async () => {
            const res = await fetchPersonasApi();
            return res.code === SUCCESS_CODE ? res.data : undefined;
        },
        (config) => set({ defaultId: config.defaultId, items: config.items })
    );
    return {
        defaultId: 'default',
        items: [],
        hydrate: mirror.hydrate,
        refresh: mirror.refresh,
        applyConfig: mirror.apply
    };
});
