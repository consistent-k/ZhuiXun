import type { ModelConfigView, ReasoningEffort } from '@zhuixun/shared';

import { SUCCESS_CODE } from '@/constant/code';
import { editModelApi } from '@/services';

import { useModelStore } from './modelStore';

export const labels: Record<ReasoningEffort | 'default', string> = {
    default: '默认',
    none: '关闭',
    minimal: '极低',
    low: '低',
    medium: '中',
    high: '高',
    xhigh: '超高',
    max: '最高'
};

export const levelOptions = (Object.keys(labels) as (ReasoningEffort | 'default')[])
    .filter((k) => k !== 'default')
    .map((value) => ({ value, label: labels[value] }));

export function reasoningSelection(config: ModelConfigView | undefined, ref?: string) {
    const current = ref || config?.activeModel || '';
    const split = current.indexOf('/');
    const provider = config?.providers.find((p) => p.name === current.slice(0, split));
    const model = current.slice(split + 1);
    const levels = provider?.reasoningEfforts?.[model];
    const options = Array.isArray(levels) ? levels : [];
    const choice = provider?.modelMeta?.[model]?.reasoning?.default;
    return { current, model, options, effort: choice && options.includes(choice) ? choice : undefined };
}

// 发送紧随滑杆操作时等设置保存完成，避免后端仍按上一档建轮。
const pending = new Map<string, Promise<void>>();
export function waitForReasoning(ref?: string) {
    return ref ? pending.get(ref) : undefined;
}
export function saveReasoning(ref: string, effort?: ReasoningEffort) {
    const split = ref.indexOf('/');
    const job = editModelApi(ref.slice(0, split), ref.slice(split + 1), { effort: effort ?? null })
        .then((result) => {
            if (result.code !== SUCCESS_CODE || !result.data) throw new Error('推理强度保存失败');
            useModelStore.getState().sync(result.data);
        })
        .finally(() => {
            if (pending.get(ref) === job) pending.delete(ref);
        });
    pending.set(ref, job);
    return job;
}
