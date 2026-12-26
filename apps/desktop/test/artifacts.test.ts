import type { ArtifactEntry } from '@zhuixun/shared';
import { expect, it } from 'vitest';

import { groupFiles, filterArtifacts, fileExtension } from '@/components/WorkspaceFiles/filter';

const report: ArtifactEntry = {
    id: 'one',
    conversationId: 'chat',
    conversationTitle: '周会',
    turnId: 'turn',
    title: '进度总结',
    favorite: true,
    updatedAt: 1,
    projectId: 'project',
    taskId: 'task',
    reference: { kind: 'workspace', name: '汇报', path: '/hidden/Report.MD' }
};

it('改名后可以按文件原名、登记名和会话搜索，不匹配父目录', () => {
    for (const query of [' report.md ', '汇报', '周会', '进度'])
        expect(filterArtifacts([report], { query }, 10)).toEqual([report]);
    expect(filterArtifacts([report], { query: 'hidden' }, 10)).toEqual([]);
    expect(fileExtension(report)).toBe('md');
});
it('组合筛选仅返回符合所有条件的成果并包含时间下界', () => {
    const filters = { favorite: true, days: 1, projectId: 'project', taskId: 'task', extension: 'md' };
    const entries = [
        report,
        { ...report, favorite: false },
        { ...report, updatedAt: 0 },
        { ...report, projectId: undefined },
        { ...report, taskId: 'other' },
        { ...report, reference: { ...report.reference, path: 'C:\\a.pdf' } }
    ];
    expect(filterArtifacts(entries, filters, 86400001)).toEqual([report]);
});
it('原项目和关联项目均可找到同一成果', () => {
    const entry = { ...report, linkedProjectId: 'archive' };
    for (const projectId of ['project', 'archive'])
        expect(filterArtifacts([entry], { projectId }, 10)).toEqual([entry]);
});

it('按会话及路径去重，区分未分组、关联项目与最近交付', () => {
    const extra = {
        ...report,
        conversationId: 'other',
        projectId: undefined,
        linkedProjectId: 'project',
        updatedAt: 0
    };
    const entries = [report, { ...report, id: 'older' }, extra];
    expect(groupFiles(entries, 'project', 'project', 10)).toEqual([report, extra]);
    expect(groupFiles(entries, null, 'project', 10)).toEqual([extra]);
    expect(groupFiles(entries, 'other', 'project', 10)).toEqual([]);
    expect(groupFiles(entries, null, 'recent', 7 * 86400000 + 1)).toEqual([report]);
    expect(groupFiles(entries, null, 'all', 10)).toEqual([report, extra]);
});
