import { expect, it } from 'vitest';

import { shortcut } from '@/components/Shortcut/keys';
import { desktopShortcut } from '@/layouts/BasicLayout/shortcuts';
import { codeLayout } from '@/pages/home/components/CodeBlock/code-layout';
import { splitMarkdownBlocks } from '@/pages/home/components/StreamingMarkdown/useMarkdownBlocks';
import { closeTabs, moveTab } from '@/pages/home/components/WorkspacePanel/tab-actions';
import { validEndpoint } from '@/utils/provider-endpoint';

it('快捷键避开输入法、已处理事件和组合修饰键', () => {
    const event = {
        key: 'N',
        ctrlKey: true,
        metaKey: false,
        shiftKey: false,
        altKey: false,
        isComposing: false,
        defaultPrevented: false
    };
    expect(desktopShortcut(event, false)).toBe('new');
    expect(desktopShortcut({ ...event, key: ',', ctrlKey: false, metaKey: true }, true)).toBe('settings');
    expect(desktopShortcut({ ...event, key: 'k' }, false)).toBe('search');
    expect(desktopShortcut(event, true)).toBeUndefined();
    expect(desktopShortcut({ ...event, key: 'k' }, true)).toBeUndefined();
    expect(desktopShortcut(event, false, true)).toBeUndefined();
    expect(desktopShortcut({ ...event, key: ',' }, false, true)).toBeUndefined();
    for (const change of [
        { ctrlKey: false },
        { metaKey: true },
        { isComposing: true },
        { altKey: true },
        { shiftKey: true },
        { defaultPrevented: true }
    ])
        expect(desktopShortcut({ ...event, ...change }, false)).toBeUndefined();
});

it('支持本地网关和自定义路径，排除无协议、无主机和内嵌凭证的地址', () => {
    for (const address of [' http://localhost:31001/v1 ', 'https://example.org/api/v1', 'http://[::1]:8080'])
        expect(validEndpoint(address)).toBe(true);
    for (const address of [
        'example.org',
        'file:///tmp',
        'https:///v1',
        'https://u:p@example.org',
        'https://host:99999',
        'https://bad host/',
        'https://demo.test/?key=secret',
        'https://demo.test/?token=secret'
    ])
        expect(validEndpoint(address)).toBe(false);
});

it('无语言或超大代码保留纯文本，忽略末尾换行', () => {
    expect(codeLayout('a\nb\n', '')).toEqual({ lines: 2, plain: true });
    expect(codeLayout('a\n'.repeat(500), 'js').plain).toBe(false);
    expect(codeLayout('a\n'.repeat(501), 'js').plain).toBe(true);
    expect(codeLayout('a'.repeat(32001), 'js').plain).toBe(true);
});

it('引用定义与引用文本一起解析，普通长文仍独立分块', () => {
    const raw = '[示例][ref]\n\n段落\n\n[ref]: https://example.org';
    expect(splitMarkdownBlocks(raw)).toEqual([{ key: 0, raw }]);
    expect(splitMarkdownBlocks('第一段\n\n第二段')).toHaveLength(2);
});

it('标签双向移动和批量关闭保留正确的激活文件，不修改原数组', () => {
    const panel = {
        active: 'b',
        open: true,
        tabs: ['a', 'b', 'c'].map((id) => ({ id, reference: { kind: 'workspace' as const, path: id, name: '同名' } }))
    };
    const moved = moveTab(panel, 'a', 'c');
    expect(moved.tabs.map((t) => t.id)).toEqual(['b', 'c', 'a']);
    expect(moveTab(moved, 'a', 'b')).toEqual(panel);
    expect(moveTab(panel, '', 'a')).toBe(panel);
    expect(closeTabs(moved, 'others')).toEqual({ ...panel, tabs: [panel.tabs[1]] });
    expect(closeTabs(panel, 'all')).toEqual({ active: 'summary', open: false, tabs: [] });
    expect(panel.tabs).toHaveLength(3);
});

it('快捷键提示和系统按键一致，逗号键有独立名称', () => {
    expect(shortcut('settings', true)).toEqual({ aria: 'Meta+,', title: 'Command + 逗号键', caps: ['⌘', ','] });
    expect(shortcut('settings', false)).toEqual({ aria: 'Control+,', title: 'Ctrl + 逗号键', caps: ['Ctrl', ','] });
    expect(shortcut('new', true).caps).toEqual(['⌘', 'N']);
    expect(shortcut('search', false).aria).toBe('Control+K');
    expect(shortcut('find', true).title).toBe('Command + F');
    expect(shortcut('newline', false).caps).toEqual(['Shift', 'Enter']);
    expect(shortcut('quickOpen', true).caps).toEqual(['⌘', '⇧', 'Space']);
    expect(shortcut('quickOpen', false).caps).toEqual(['Ctrl', 'Shift', 'Space']);
    expect(shortcut('command', true).caps).toEqual(['/']);
});
