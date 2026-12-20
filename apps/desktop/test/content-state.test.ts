import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vitest';

import { EmptyState, LoadFailure, LoadingState } from '@/components/ContentState';

it('空状态显示说明并保留清除筛选入口', () => {
    const html = renderToStaticMarkup(
        createElement(
            EmptyState,
            { title: '没有匹配的技能', hint: '换个关键词试试。' },
            createElement('button', null, '清除筛选')
        )
    );
    expect(html).toContain('没有匹配的技能');
    expect(html).toContain('换个关键词试试。');
    expect(html).toContain('清除筛选');
    expect(html).not.toContain('role="alert"');
});

it('加载状态包含可朗读的进度文案', () => {
    const html = renderToStaticMarkup(createElement(LoadingState, { title: '正在加载任务' }));
    expect(html).toContain('role="status"');
    expect(html).toContain('正在加载任务');
    expect(html).not.toContain('<button');
});

it('加载失败提示错误并提供重试按钮', () => {
    const html = renderToStaticMarkup(createElement(LoadFailure, { title: '任务加载失败', retry: () => {} }));
    expect(html).toContain('role="alert"');
    expect(html).toContain('任务加载失败');
    expect(html).toContain('<button');
    expect(html).toContain('重试');
});
