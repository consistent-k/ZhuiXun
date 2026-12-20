import type { SkillDetail, SkillListItem, SkillSource, SkillUpsertBody } from '@/types/skill';

export function filterSkills(skills: SkillListItem[], search: string, source: SkillSource | 'all') {
    const query = search.trim().toLowerCase();
    return skills
        .filter(
            (skill) =>
                (source === 'all' || skill.source === source) &&
                ([skill.id, skill.name, skill.description, ...(skill.serverDependencies ?? []).map((d) => d.name)].some(
                    (value) => value.toLowerCase().includes(query)
                ) ||
                    skill.tools.some((tool) =>
                        [tool.name, tool.description].some((value) => value.toLowerCase().includes(query))
                    ))
        )
        .sort((a, b) => Number(a.source === 'builtin') - Number(b.source === 'builtin'));
}

export function skillPayload(values: SkillUpsertBody, detail?: SkillDetail): SkillUpsertBody {
    // 编辑接口会重写 SKILL.md，未在表单中展示的禁用工具规则也必须原样保留。
    return {
        name: detail?.id ?? values.name,
        displayName: values.displayName?.trim() || undefined,
        description: values.description.trim(),
        triggers: values.triggers?.map((t) => t?.trim()).filter(Boolean),
        allowedTools: values.allowedTools?.length ? values.allowedTools : undefined,
        disallowedTools: detail?.disallowedTools,
        systemPrompt: values.systemPrompt
    };
}
