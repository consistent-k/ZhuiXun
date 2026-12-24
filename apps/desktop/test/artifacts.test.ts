import type { ArtifactEntry } from '@zhuixun/shared';
import { expect, it } from 'vitest';

import { filterArtifacts, fileExtension } from '@/pages/artifacts/filter';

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
