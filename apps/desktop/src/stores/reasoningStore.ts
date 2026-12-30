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

// 切换会话会重新挂载模型菜单。保存接口返回完整配置，跨会话的写入也须按点击顺序应用。
// 发送时只等待目标模型最后一次写入，失败仍要通知对应的发送方。
let tail: Promise<unknown> = Promise.resolve();
const pending = new Map<string, ReturnType<typeof editModelApi>>();
export function waitForReasoning(ref?: string) {
    return ref ? pending.get(ref) : undefined;
}
export function saveReasoning(ref: string, effort?: ReasoningEffort) {
    const split = ref.indexOf('/');
    return saveModelChange(ref.slice(0, split), ref.slice(split + 1), { effort: effort ?? null });
}

// 编辑器提交的完整元数据也含默认强度，必须与输入框共用写入顺序。
export function saveModelChange(name: string, model: string, change: Parameters<typeof editModelApi>[2]) {
    const ref = name + '/' + model;
    const job = tail
        .then(() => editModelApi(name, model, change))
        .then((result) => {
            if (result.code !== SUCCESS_CODE || !result.data) throw new Error('推理强度保存失败');
            useModelStore.getState().sync(result.data);
            return result;
        })
        .finally(() => {
            if (pending.get(ref) === job) pending.delete(ref);
        });
    tail = job.catch(() => undefined);
    pending.set(ref, job);
    return job;
}
