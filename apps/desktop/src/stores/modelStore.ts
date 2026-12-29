import type { ModelConfigView } from '@zhuixun/shared';
import { create } from 'zustand';

import { localEndpoint } from '@/utils/provider-endpoint';

export function modelOptions(config?: ModelConfigView) {
    return (
        config?.providers.flatMap((p) => {
            const disabled = !p.configured && !localEndpoint(p.kind, p.baseURL);
            return p.models.map((id) => ({
                value: p.name + '/' + id,
                label: p.name + ' / ' + id + (disabled ? '（未配置密钥）' : ''),
                disabled
            }));
        }) ?? []
    );
}

interface ModelState {
    config?: ModelConfigView;
    byId: Record<string, string>;
    choose: (id: string, ref?: string) => void;
    sync: (config: ModelConfigView, rename?: { from: string; to: string }) => void;
}
// byId 只保存未建档的草稿选择，首条消息建档后由会话元数据接管。
export const useModelStore = create<ModelState>((set) => ({
    byId: {},
    choose: (id, ref) =>
        set((state) => {
            const byId = { ...state.byId };
            if (ref) byId[id] = ref;
            else delete byId[id];
            return { byId };
        }),
    sync: (config, rename) =>
        set((state) => {
            const valid = new Set(
                modelOptions(config)
                    .filter((o) => !o.disabled)
                    .map((item) => item.value)
            );
            const byId: Record<string, string> = {};
            for (const [id, ref] of Object.entries(state.byId)) {
                const next =
                    rename && ref.startsWith(rename.from + '/') ? rename.to + ref.slice(rename.from.length) : ref;
                if (valid.has(next)) byId[id] = next;
            }
            return { config, byId };
        })
}));
