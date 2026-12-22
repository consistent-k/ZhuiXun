import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vitest';

import { approvalDetailLabel } from '@/pages/home/components/approval/approval-detail';
import { ApprovalInput } from '@/pages/home/components/approval/ApprovalInput';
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
