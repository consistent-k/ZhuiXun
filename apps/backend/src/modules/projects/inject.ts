import type { SavedProject } from './store';

/** 项目指令注入系统提示词的字符预算，超出截断，保护上下文（与记忆一致的策略） */
const PROJECT_INSTRUCTIONS_BUDGET = 4000;

/**
 * 把项目指令拼成注入系统提示词的段落（超预算截断）。空指令返回空串。
 */
export function buildInjectedProject(project: SavedProject | null): string {
    if (!project) return '';
    const content = project.instructions?.trim();
    if (!content) return '';
    const body =
        content.length > PROJECT_INSTRUCTIONS_BUDGET ? `${content.slice(0, PROJECT_INSTRUCTIONS_BUDGET)}…` : content;
    return `## 项目背景与要求\n以下是当前项目「${project.name.replace(/\s+/gu, ' ')}」的长期设定，请在本轮对话中遵循：\n\n${body}`;
}
