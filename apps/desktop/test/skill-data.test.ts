import { expect, it } from 'vitest';

import { filterSkills, skillPayload } from '@/pages/skills/skill-data';
import type { SkillDetail, SkillListItem } from '@/types/skill';

const shared: SkillListItem = {
    id: 'shared-id',
    name: 'Example',
    description: 'shared description',
    source: 'builtin',
    editable: false,
    disabled: false,
    tools: []
};
const own: SkillListItem = {
    ...shared,
    id: 'owner-id',
    name: '示例',
    description: 'Local description',
    source: 'user',
    editable: true
};
const list = [shared, own];
it('按名称、ID 和描述搜索，忽略大小写与首尾空格', () => {
    expect(filterSkills(list, ' EXAMPLE ', 'all')).toEqual([shared]);
    expect(filterSkills(list, 'OWNER-ID', 'all')).toEqual([own]);
    expect(filterSkills(list, 'local', 'user')).toEqual([own]);
    expect(filterSkills(list, 'local', 'builtin')).toEqual([]);
});
it('技能支持按工具名称和能力描述搜索，保留来源过滤', () => {
    const skill = { ...own, tools: [{ name: 'LookupDocument', description: '按标题查找文档' }] };
    expect(filterSkills([skill], 'lookupdoc', 'all')).toEqual([skill]);
    expect(filterSkills([skill], '查找文档', 'user')).toEqual([skill]);
    expect(filterSkills([skill], '查找文档', 'builtin')).toEqual([]);
});
it('用户技能优先，筛选不改变原始列表', () => {
    expect(filterSkills(list, '  ', 'all')).toEqual([own, shared]);
    expect(list).toEqual([shared, own]);
});
it('编辑时保留详情中的禁用规则和原始 ID，不从其他技能继承', () => {
    const values = { name: 'new-id', description: ' 修改描述 ', systemPrompt: '正文', allowedTools: ['Read'] };
    const detail: SkillDetail = { ...own, systemPrompt: '旧正文', disallowedTools: ['Write', 'Edit'] };
    expect(skillPayload(values, detail)).toMatchObject({
        ...values,
        description: '修改描述',
        name: own.id,
        disallowedTools: ['Write', 'Edit']
    });
    expect(skillPayload(values).disallowedTools).toBeUndefined();
});
