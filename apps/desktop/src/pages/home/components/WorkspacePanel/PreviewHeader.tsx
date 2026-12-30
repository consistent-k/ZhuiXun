import { Button, Dropdown, Tooltip } from 'antd';
import {
    FileCode2,
    FileJson,
    FileText,
    Image,
    LayoutGrid,
    Maximize,
    Minimize,
    PanelRightClose,
    Sheet,
    X
} from 'lucide-react';
import { useContext, useLayoutEffect, useRef, type Ref } from 'react';

import { NavigationContext } from '@/components/PageHeader/navigation-context';
import { useConversationPanel, useWorkspacePanelStore } from '@/stores/workspacePanelStore';

import { endFileOpen } from './file-opening';
import { closeTabs, moveTab } from './tab-actions';

function fileIcon(name: string, size = 14) {
    if (/\.jsonc?$/i.test(name)) return <FileJson size={size} />;
    if (/\.(svg|png|jpe?g|gif|webp|avif)$/i.test(name)) return <Image size={size} />;
    if (/\.(xlsx?|csv)$/i.test(name)) return <Sheet size={size} />;
    if (/\.(html?|css|[cm]?[jt]sx?|py|go|rs|java|sh|vue|xml)$/i.test(name)) return <FileCode2 size={size} />;
    return <FileText size={size} />;
}

export default function PreviewHeader({
    id,
    expanded,
    onExpand,
    onClose,
    closeRef
}: {
    id: string;
    expanded: boolean;
    onExpand: () => void;
    onClose: () => void;
    closeRef: Ref<HTMLButtonElement>;
}) {
    const { compact } = useContext(NavigationContext);
    const platform = window.zhuixun?.platform;
    const platformClass =
        platform === 'darwin'
            ? 'platform-mac' + (compact ? ' platform-mac-compact' : '')
            : platform
              ? 'platform-win'
              : '';
    const { tabs, active } = useConversationPanel(id);
    const strip = useRef<HTMLDivElement>(null);
    const dragged = useRef('');
    const fullscreen = expanded ? '退出全屏' : '全屏';
    const select = (key: string) => {
        // 标签操作使仍在解析的旧文件链接失效，避免晚到的响应再次抢占当前标签。
        endFileOpen(id);
        useWorkspacePanelStore.getState().change(id, (p) => ({ ...p, active: key }));
    };
    const remove = (key: string) => {
        endFileOpen(id);
        useWorkspacePanelStore.getState().closeFile(id, key);
    };
    useLayoutEffect(() => {
        const el = strip.current;
        if (!el) return;
        // 标签变多或分栏收窄时只滚动标签容器，不移动聊天记录与正文。
        const reveal = () => {
            const item = el.querySelector<HTMLElement>('[data-active="true"]');
            if (!item) return;
            if (item.offsetLeft < el.scrollLeft) el.scrollLeft = item.offsetLeft;
            else if (item.offsetLeft + item.offsetWidth > el.scrollLeft + el.clientWidth)
                el.scrollLeft = item.offsetLeft + item.offsetWidth - el.clientWidth;
        };
        reveal();
        const observer = new ResizeObserver(reveal);
        observer.observe(el);
        return () => observer.disconnect();
    }, [active, tabs]);
    return (
        <header className={'workspace-preview-header ' + platformClass}>
            <Dropdown
                autoFocus
                trigger={['click']}
                placement="bottomLeft"
                menu={{
                    selectable: true,
                    selectedKeys: [active],
                    style: { maxHeight: '70vh', overflowY: 'auto' },
                    items: [
                        ...tabs.map(({ id: key, reference }) => ({
                            key,
                            icon: fileIcon(reference.name, 16),
                            label: (
                                <span
                                    title={reference.kind === 'workspace' ? reference.path : reference.name}
                                    style={{
                                        display: 'block',
                                        maxWidth: 260,
                                        overflow: 'hidden',
                                        textOverflow: 'ellipsis',
                                        whiteSpace: 'nowrap'
                                    }}
                                >
                                    {reference.name}
                                </span>
                            )
                        })),
                        { type: 'divider' },
                        { key: 'others', label: '关闭其他标签', disabled: tabs.length === 1 },
                        { key: 'all', label: '关闭全部标签' }
                    ],
                    onClick: ({ key }) => {
                        if (key !== 'others' && key !== 'all') return select(key);
                        endFileOpen(id);
                        useWorkspacePanelStore.getState().change(id, (p) => closeTabs(p, key));
                    }
                }}
            >
                <Button type="text" aria-label="管理预览标签" title="全部标签" icon={<LayoutGrid />} />
            </Dropdown>
            <div className="workspace-tabs" ref={strip} role="tablist" aria-label="文件标签">
                {tabs.map(({ id: key, reference }, i) => {
                    const selected = active === key;
                    return (
                        <div
                            key={key}
                            className="workspace-tab"
                            data-active={selected}
                            draggable
                            onDragStart={(event) => {
                                dragged.current = key;
                                event.dataTransfer.effectAllowed = 'move';
                            }}
                            onDragEnd={() => {
                                dragged.current = '';
                            }}
                            onDragOver={(event) => {
                                if (dragged.current) event.preventDefault();
                            }}
                            onDrop={(event) => {
                                const source = dragged.current;
                                if (!source) return;
                                event.preventDefault();
                                dragged.current = '';
                                useWorkspacePanelStore.getState().change(id, (p) => moveTab(p, source, key));
                            }}
                        >
                            <button
                                type="button"
                                className="workspace-tab-label"
                                role="tab"
                                aria-label={reference.name}
                                aria-selected={selected}
                                tabIndex={selected ? 0 : -1}
                                title={reference.kind === 'workspace' ? reference.path : reference.name}
                                onClick={() => select(key)}
                                onKeyDown={(event) => {
                                    const n = tabs.length;
                                    const next = {
                                        ArrowLeft: (i + n - 1) % n,
                                        ArrowRight: (i + 1) % n,
                                        Home: 0,
                                        End: n - 1,
                                        Delete: i > 0 ? i - 1 : 1
                                    };
                                    if (!Object.hasOwn(next, event.key)) return;
                                    event.preventDefault();
                                    const index = next[event.key as keyof typeof next];
                                    const buttons = strip.current?.querySelectorAll<HTMLElement>('[role="tab"]');
                                    buttons?.[index]?.focus({ preventScroll: true });
                                    if (event.key === 'Delete') remove(key);
                                    else select(tabs[index].id);
                                }}
                            >
                                {fileIcon(reference.name)}
                                <span>{reference.name}</span>
                            </button>
                            <button
                                type="button"
                                className="workspace-tab-close"
                                aria-label={'关闭 ' + reference.name}
                                tabIndex={selected ? 0 : -1}
                                onClick={() => remove(key)}
                            >
                                <X />
                            </button>
                        </div>
                    );
                })}
            </div>
            <Tooltip title={fullscreen}>
                <Button
                    type="text"
                    aria-label={fullscreen}
                    aria-pressed={expanded}
                    icon={expanded ? <Minimize /> : <Maximize />}
                    onClick={onExpand}
                />
            </Tooltip>
            <Tooltip title="收起文件预览">
                <Button
                    ref={closeRef}
                    type="text"
                    aria-label="收起文件预览"
                    icon={<PanelRightClose />}
                    onClick={onClose}
                />
            </Tooltip>
        </header>
    );
}
