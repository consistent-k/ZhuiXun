// @vitest-environment happy-dom
import { createElement } from 'react';
import { flushSync } from 'react-dom';
import { createRoot } from 'react-dom/client';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it, vi } from 'vitest';

import { categorize, type ToolItem } from '@/pages/home/components/activity/model';
import { resolvePresentation } from '@/pages/home/components/activity/registry';
import { approvalDetailLabel } from '@/pages/home/components/approval/approval-detail';
import { ApprovalCardBody } from '@/pages/home/components/approval/ApprovalCardBody';
import { ApprovalInput } from '@/pages/home/components/approval/ApprovalInput';
vi.mock('@/pages/home/components/StreamingMarkdown', () => ({ StreamingMarkdown: () => null }));
it('审批可展开长正文、权限与末尾参数，折叠提示按字节计数', () => {
    const raw = JSON.stringify(
        {
            systemPrompt: '文'.repeat(2000) + '正文末尾',
            allowedTools: ['Bash'],
            disallowedTools: ['Edit'],
            content: 'line\n'.repeat(60) + '文件末尾',
            other: '参数末尾'
        },
        null,
        2
    );
    expect(approvalDetailLabel(raw)).toContain(String(new TextEncoder().encode(raw).length));
    const html = renderToStaticMarkup(createElement(ApprovalInput, { raw }));
    for (const field of ['正文末尾', 'allowedTools', 'Bash', 'disallowedTools', 'Edit', '文件末尾', '参数末尾'])
        expect(html).toContain(field);
});

const card = (toolName: string, path = '~/notes/a.md', requestReason?: string) => {
    const host = document.createElement('div');
    const root = createRoot(host);
    flushSync(() =>
        root.render(
            createElement(ApprovalCardBody, {
                toolName,
                approvalId: 'id',
                status: 'pending',
                actions: 'full',
                requestReason,
                input: toolName === 'Write' ? { path } : { file_path: path }
            })
        )
    );
    flushSync(() => host.querySelector<HTMLButtonElement>('button[aria-expanded]')!.click());
    const text = host.textContent;
    root.unmount();
    return text;
};
it('主目录路径可记住，提案展示路径且必须逐次审批', () => {
    expect(card('Write')).toContain('记住此目录');
    const proposal = card('apply_proposal');
    expect(proposal).toContain('应用修改提案');
    expect(proposal).toContain('~/notes/a.md');
    expect(proposal).not.toContain('记住此目录');
});
it.each([
    ['submit_goal', '提交目标结论'],
    ['submit_review', '提交复核结论'],
    ['submit_proposal', '提交修改提案'],
    ['submit_automation', '提交定时任务结果'],
    ['report_blocked', '报告阻塞'],
    ['apply_proposal', '应用修改提案']
])('%s 使用中文活动名称', (toolName, label) => {
    const category = categorize(toolName);
    expect(category).toBe(toolName === 'apply_proposal' ? 'edit' : 'submission');
    expect(resolvePresentation({ toolName, category, part: { input: {} } } as ToolItem).kindLabel).toBe(label);
});

it('审批原因按原文展示，不从文案猜测来源', () => {
    const reason = '该操作影响团队基线文件';
    const html = card('Edit', '/etc/config', reason);
    expect(html).toContain(reason);
    expect(html).not.toContain('权限策略');
    expect(html).toContain('高风险');
});
