/** builtin 表示外部共享只读根，user 表示应用管理的可写根。 */
export type SkillSource = 'builtin' | 'user';

/** GET /api/skills；工具只含展示元信息，不包含 schema 或可执行对象。 */
export interface SkillListItem {
    sourceVersion?: string;
    sourceCanonical?: string;
    serverDependencies?: Array<{ name: string; connected: boolean }>;
    id: string;
    name: string;
    description: string;
    source: SkillSource;
    editable: boolean;
    disabled: boolean;
    tools: Array<{ name: string; description: string }>;
}

/** GET /api/skills/:id；不透出落盘附加元数据和本地目录。 */
export interface SkillDetail {
    id: string;
    source: SkillSource;
    editable: boolean;
    /** 展示名，保存到 SKILL.md 的 metadata.display_name。 */
    displayName?: string;
    description: string;
    triggers?: string[];
    allowedTools?: string[];
    disallowedTools?: string[];
    systemPrompt: string;
    tools: Array<{ name: string; description: string }>;
}

/** 新增/编辑技能的公开字段；编辑时技能身份仍由 URL 决定。 */
export interface SkillUpsertBody {
    /** kebab-case 标识，同时作为目录名与 frontmatter.name。 */
    name: string;
    /** 展示名，保存到 SKILL.md 的 metadata.display_name。 */
    displayName?: string;
    description: string;
    triggers?: string[];
    allowedTools?: string[];
    disallowedTools?: string[];
    /** SKILL.md 正文；加载时作为技能指令返回。 */
    systemPrompt: string;
}
