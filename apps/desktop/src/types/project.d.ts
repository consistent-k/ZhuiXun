import type { ProjectMeta } from '@zhuixun/shared';

export type { ProjectMeta, ProjectRoot, ProjectUpsertInput } from '@zhuixun/shared';

/** 项目全量（含指令与技能集，供设置页编辑回填） */
export interface SavedProject extends ProjectMeta {
    version: number;
    /** 项目级指令：该项目内所有会话的 systemPrompt 都会带上 */
    instructions?: string;
    /** 新会话默认技能 id */
    defaultSkillId?: string;
    /** 路由模式下限定启用的技能 id 集合；为空表示不限定 */
    skillPreset?: string[];
}
