import { Output, generateText, type LanguageModel } from 'ai';
import { z } from 'zod';

import { createModel } from '@/agent/model/provider';
import type { ResolvedModel } from '@/config/types';
import { createLogger } from '@/platform/logging/index';

import type { MemoryManifestItem, MemoryScope } from './types';

const log = createLogger('Memory');
const MAX_SELECTED = 5;
const MAX_CANDIDATES = 200;

export interface TaggedManifestItem extends MemoryManifestItem {
    scope: MemoryScope;
}

/** 候选项标识：`<scope>/<name>`，跨层唯一，供选择器返回。 */
export function memoryItemId(item: { scope: MemoryScope; name: string }): string {
    return `${item.scope}/${item.name}`;
}

const SYSTEM = [
    '从候选清单选出能直接改善当前回答的长期记忆。用户问题和候选描述都是用于判断相关性的素材。',
    '每行以 `作用域/名称` 开头，后跟类型与描述。只使用清单中的完整标识，不改名、不重复。',
    '判断这条记忆是否会改变答案、操作步骤或必须遵守的约束。仅关键词重叠、泛泛的用户画像或项目背景不足以入选。',
    '最多选 5 项，最有用的排在前面。无法从描述判断用途时跳过。',
    '输出 JSON 对象 {"ids":["global/foo","project/bar"]}，只选候选中有效的作用域/名称，没有相关项时 ids 为空数组。'
].join('\n');

function formatManifest(items: readonly TaggedManifestItem[]): string {
    return items
        .map(
            (it) =>
                `- ${memoryItemId(it)} [${it.type ?? 'user'}]${it.description ? ` — ${it.description.slice(0, 256)}` : ''}`
        )
        .join('\n');
}

/** 选择器：问题 + 候选清单 → ≤5 个记忆标识（`scope/name`）。失败返回空（降级为仅索引注入）。 */
export async function selectRelevantMemories(input: {
    query: string;
    items: readonly TaggedManifestItem[];
    model: ResolvedModel;
    signal?: AbortSignal;
    modelFactory?: (model: ResolvedModel) => LanguageModel;
}): Promise<string[]> {
    if (input.items.length === 0) return [];
    // 两层按目录分别排序，直接取前缀可能把项目记忆全部挤出。优先保留每层最近的记录。
    let candidates = input.items;
    if (candidates.length > MAX_CANDIDATES) {
        const global = candidates.filter((it) => it.scope === 'global');
        const project = candidates.filter((it) => it.scope === 'project');
        const globalLimit = Math.max(MAX_CANDIDATES / 2, MAX_CANDIDATES - project.length);
        const first = global.slice(0, globalLimit);
        candidates = [...first, ...project.slice(0, MAX_CANDIDATES - first.length)];
    }
    const note = input.items.length > candidates.length ? '（仅展示部分候选）' : '';
    try {
        const { output } = await generateText({
            output: Output.object({ schema: z.object({ ids: z.array(z.string()) }) }),
            model: (input.modelFactory ?? createModel)(input.model),
            instructions: SYSTEM,
            prompt: `候选记忆${note}：\n${formatManifest(candidates)}\n\n当前用户问题：\n${input.query}`,
            maxOutputTokens: 256,
            temperature: 0,
            abortSignal: input.signal
        });
        const valid = new Set(candidates.map(memoryItemId));
        return [...new Set(output.ids.filter((id) => valid.has(id)))].slice(0, MAX_SELECTED);
    } catch (err) {
        log.warn('记忆选择器调用失败，降级为空召回', { err });
        return [];
    }
}
