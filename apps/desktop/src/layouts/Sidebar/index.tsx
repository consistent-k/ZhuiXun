import {
    PlusOutlined,
    SearchOutlined,
    SettingOutlined,
    DeleteOutlined,
    ApiOutlined,
    ClockCircleOutlined,
    FileDoneOutlined,
    ClearOutlined,
    FolderOutlined,
    FormOutlined,
    FolderAddOutlined,
    EditOutlined,
    InboxOutlined,
    LoadingOutlined,
    MessageOutlined,
    SwapOutlined,
    ExportOutlined,
    ImportOutlined,
    MoreOutlined,
    SafetyOutlined,
    ExclamationCircleOutlined,
    DownloadOutlined,
    EllipsisOutlined
} from '@ant-design/icons';
import { Conversations } from '@ant-design/x';
import { App, Button, Collapse, Dropdown, Form, Input, Popconfirm, Tooltip } from 'antd';
import type { InputRef, MenuProps } from 'antd';
import type { ReactNode, Ref } from 'react';
import { useImperativeHandle, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useLocation, useNavigate } from 'react-router';
import { useShallow } from 'zustand/react/shallow';

import Modal from '@/components/Modal';
import { shortcut } from '@/components/Shortcut/keys';
import ProjectFiles from '@/components/WorkspaceFiles/ProjectFiles';
import { SUCCESS_CODE } from '@/constant/code';
import { useStreamingConversations } from '@/hooks';
import { exportConversationsApi, fetchConversationApi, importConversationsApi } from '@/services';
import { useAutomationStore, useChatStore, useProjectStore } from '@/stores';
import { hasComposerDraft, useComposerDraftStore } from '@/stores/composerDraftStore';
import { useConversationJump } from '@/stores/conversationJump';
import { colors } from '@/theme/tokens';
import dayjs from '@/utils/dayjs';

import { groupConversations, UNGROUPED, type ConversationLite, type ProjectLite } from './conversation-groups';
import { parseConversationImport } from './conversation-import';
import { blockHeight, blockSize, rowGap } from './conversation-layout';
import { conversationPattern, searchGroups } from './conversation-search';
import { formatConversationTime } from './conversation-time';
import useStyles from './styles';
import { useBodySearch } from './useBodySearch';

interface ConversationListProps {
    items: ConversationLite[];
    selected: string;
    onSelect: (id: string) => void;
    renderLabel: (item: ConversationLite) => ReactNode;
}

function ConversationRows({ items, selected, onSelect, renderLabel }: ConversationListProps) {
    return (
        <Conversations
            items={items.map((item) => ({ key: item.id, label: renderLabel(item) }))}
            activeKey={selected}
            onActiveChange={(key) => onSelect(key as string)}
        />
    );
}

function ConversationBlock(props: ConversationListProps) {
    const ref = useRef<HTMLDivElement>(null);
    const [near, setNear] = useState(false);
    const [focused, setFocused] = useState(false);
    useLayoutEffect(() => {
        const node = ref.current;
        if (!node) return;
        const root = node.closest('.sidebar-conversations');
        // 提前挂载上下各一段，分组折叠、搜索和窗口缩放时由浏览器重新计算交集。
        const observer = new IntersectionObserver(([entry]) => setNear(entry.isIntersecting), {
            root,
            rootMargin: blockHeight(blockSize) + 'px 0px'
        });
        observer.observe(node);
        return () => observer.disconnect();
    }, []);
    const mounted = near || focused || props.items.some((item) => item.id === props.selected);
    return (
        <div
            ref={ref}
            style={{ height: blockHeight(props.items.length) }}
            onFocusCapture={() => setFocused(true)}
            onBlurCapture={(event) => {
                if (!event.currentTarget.contains(event.relatedTarget)) setFocused(false);
            }}
        >
            {mounted && <ConversationRows {...props} />}
        </div>
    );
}

function ConversationList({ virtualize, ...props }: ConversationListProps & { virtualize: boolean }) {
    if (!virtualize) return <ConversationRows {...props} />;
    const blocks = [];
    for (let index = 0; index < props.items.length; index += blockSize) {
        blocks.push(<ConversationBlock key={index} {...props} items={props.items.slice(index, index + blockSize)} />);
    }
    return <div style={{ display: 'grid', gridTemplateColumns: 'minmax(0, 1fr)', gap: rowGap }}>{blocks}</div>;
}

interface SidebarProps {
    ref?: Ref<{ focusSearch: () => void }>;
    conversations: ConversationLite[];
    projects: ProjectLite[];
    currentConversationId: string | null;
    onSelectConversation: (convId: string) => void;
    /** 在当前选中项目下新建对话（草稿态） */
    onNewConversation: () => void;
    onNewConversationInProject: (projectId: string | null) => void;
    onCreateProject: () => void;
    onOpenProjectSettings: (projectId: string) => void;
    onDeleteProject: (projectId: string) => void;
    onMoveConversation: (convId: string, projectId: string | null) => void;
    /** 重命名会话 */
    onRenameConversation: (convId: string, title: string, expected: string) => Promise<boolean>;
    onDeleteConversation?: (convId: string) => void;
    onClearAll?: () => void;
    /** 导入会话成功后触发（刷新列表） */
    onConversationsChanged?: () => void;
}

/** 触发浏览器下载一个 JSON 文件 */
function downloadJson(filename: string, data: unknown): void {
    const blob = data instanceof Blob ? data : new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    a.click();
    URL.revokeObjectURL(url);
}

// 仅订阅对应会话是否有未发送内容，避免输入时重绘整个侧栏。
function DraftLabel({ id }: { id: string }) {
    const pending = useComposerDraftStore((state) => hasComposerDraft(state.drafts[id]));
    return pending ? <span className="sidebar-conv-draft">草稿</span> : null;
}

function BrandMark() {
    return <img className="sidebar-brand-mark" src="/favicon.svg" alt="" />;
}

/** WorkBuddy 风格的主导航行：图标 + 文案，可选 BETA 标签 / 选中态 */
function NavRow({
    icon,
    label,
    onClick,
    tag,
    hint,
    badge,
    active
}: {
    icon: ReactNode;
    label: string;
    onClick: () => void;
    tag?: string;
    hint?: 'new' | 'settings';
    /** 未读计数角标（如定时任务完成数） */
    badge?: number;
    active?: boolean;
}) {
    const cls = ['sidebar-nav-row'];
    if (active) cls.push('sidebar-nav-row--active');
    return (
        <button
            type="button"
            className={cls.join(' ')}
            aria-keyshortcuts={hint ? shortcut(hint).aria : undefined}
            aria-current={active ? 'page' : undefined}
            onClick={onClick}
        >
            <span className="sidebar-nav-icon">{icon}</span>
            <span className="sidebar-nav-label">{label}</span>
            {badge !== undefined && badge > 0 && (
                <span className="sidebar-nav-badge">{badge > 99 ? '99+' : badge}</span>
            )}
            {tag && <span className="sidebar-nav-tag">{tag}</span>}
        </button>
    );
}

export function Sidebar({
    ref,
    conversations,
    projects,
    currentConversationId,
    onSelectConversation,
    onNewConversation,
    onNewConversationInProject,
    onCreateProject,
    onOpenProjectSettings,
    onDeleteProject,
    onMoveConversation,
    onRenameConversation,
    onDeleteConversation,
    onClearAll,
    onConversationsChanged
}: SidebarProps) {
    const { styles, cx } = useStyles();
    const { message, modal } = App.useApp();
    const importInput = useRef<HTMLInputElement>(null);
    const searchButton = useRef<HTMLButtonElement>(null);
    const [searchOpen, setSearchOpen] = useState(false);
    const [searchText, setSearchText] = useState('');
    const query = useMemo(() => conversationPattern(searchText), [searchText]);
    const { hits, busy: searchingBody, notice: searchNotice } = useBodySearch(searchText);
    const selectResult = (id: string) => {
        const hit = hits.get(id);
        const title = conversations.find((c) => c.id === id)?.title;
        useConversationJump.setState({
            target:
                hit && !query?.test(title ?? '')
                    ? { id, query: searchText.trim(), messageId: hit.messageId }
                    : undefined
        });
        if (query) {
            setSearchText('');
            setSearchOpen(false);
        }
        onSelectConversation(id);
    };
    const searchInput = useRef<InputRef>(null);
    useImperativeHandle(
        ref,
        () => ({
            focusSearch() {
                setSearchOpen(true);
                searchInput.current?.focus({ cursor: 'all' });
            }
        }),
        []
    );
    const closeSearch = () => {
        setSearchText('');
        setSearchOpen(false);
        requestAnimationFrame(() => searchButton.current?.focus());
    };
    const unseenAutomations = useAutomationStore((s) => s.unseenSettles);
    const navigate = useNavigate();
    const { pathname } = useLocation();
    const selectedConversationId = pathname.startsWith('/chat/') ? (currentConversationId ?? '') : '';
    // Electron(mac) 下隐藏了原生标题栏、红绿灯浮在左上角，品牌区需让位 + 作为拖拽区移动窗口。
    // dev:web(无 preload) 下 zhuixun 为空 → 不加平台类，拖拽/让位均不生效(浏览器本就无效)。
    const isMac = window.zhuixun?.platform === 'darwin';
    // 生成中的会话：给对应会话项标注 loading，切走后仍能看出它在后台运行
    const streamingIds = useStreamingConversations();
    const [fileGroup, setFileGroup] = useState<{ name: string; id: string | null }>();
    const projectStatus = useProjectStore((state) => state.projectStatus);
    const listStatus = useChatStore((state) => state.listStatus);
    const listLoaded = useChatStore((state) => state.listLoaded);
    const attentionById = useChatStore((state) => state.attentionById);

    const renderConversationLabel = (conv: ConversationLite, canMove: boolean) => {
        const targets = canMove ? moveTargets(conv) : [];
        const items: MenuProps['items'] = [
            {
                key: 'rename',
                label: '重命名',
                icon: <EditOutlined />,
                onClick: () => openRename(conv)
            }
        ];
        if (canMove) {
            items.push({
                key: 'move',
                label: '移动到项目',
                popupClassName: cx('sidebar-move-menu', styles.toString()),
                icon: <SwapOutlined />,
                disabled: targets.length === 0,
                children: targets
            });
        }
        items.push(
            {
                key: 'export',
                label: '导出会话',
                icon: <DownloadOutlined />,
                onClick: () => void handleExportOne(conv.id)
            },
            {
                key: 'delete',
                label: '删除会话',
                icon: <DeleteOutlined style={{ color: colors.error }} />,
                onClick: () =>
                    modal.confirm({
                        title: '删除这个会话？',
                        centered: true,
                        content: (
                            <span style={{ overflowWrap: 'anywhere' }}>
                                「{conv.title || '未命名会话'}
                                」的记录、附件、交付文件记录和历史版本将永久删除。请先下载需要保留的版本。
                            </span>
                        ),
                        okText: '删除会话',
                        cancelText: '保留会话',
                        okButtonProps: { danger: true },
                        onOk: () => onDeleteConversation?.(conv.id)
                    })
            }
        );
        const status = streamingIds.has(conv.id) ? 'running' : attentionById.get(conv.id);
        const label =
            status === 'running' ? '运行中' : status === 'waiting' ? '待确认' : status === 'failed' ? '失败' : '已停止';
        return (
            <span className="sidebar-conv-label" aria-current={conv.id === selectedConversationId ? 'true' : undefined}>
                {conv.id !== selectedConversationId && <DraftLabel id={conv.id} />}
                <span className="sidebar-conv-title" title={conv.title}>
                    {query
                        ? conv.title.split(query).map((part, i) => (i % 2 ? <mark key={i}>{part}</mark> : part))
                        : conv.title}
                </span>
                {query && hits.has(conv.id) && !query.test(conv.title) && (
                    <span className="sidebar-conv-draft" title={hits.get(conv.id)?.snippet}>
                        正文
                    </span>
                )}
                {status && (
                    <span className={`sidebar-conv-state is-${status}`} title={label} aria-label={label} role="img">
                        {status === 'running' ? (
                            <LoadingOutlined />
                        ) : status === 'waiting' ? (
                            <SafetyOutlined />
                        ) : (
                            <ExclamationCircleOutlined />
                        )}
                    </span>
                )}
                {/* Conversations 内置菜单固定为点击触发，行内菜单自行配置悬停，并保留触屏和键盘点击。 */}
                <Dropdown
                    trigger={['hover', 'click']}
                    placement="bottomRight"
                    openClassName="sidebar-conv-menu-open"
                    menu={{ items, onClick: ({ domEvent }) => domEvent.stopPropagation() }}
                >
                    <button
                        type="button"
                        className="sidebar-conv-meta"
                        aria-label={`会话操作：${conv.title}`}
                        aria-haspopup="menu"
                        onClick={(event) => event.stopPropagation()}
                    >
                        <time className="sidebar-conv-time" dateTime={dayjs(conv.updatedAt).toISOString()}>
                            {formatConversationTime(conv.updatedAt)}
                        </time>
                        <EllipsisOutlined className="sidebar-conv-menu-icon" />
                    </button>
                </Dropdown>
            </span>
        );
    };

    // 重命名弹窗：记录目标会话（id + 原标题），输入值由 Form 托管
    const [renameTarget, setRenameTarget] = useState<{ id: string; title: string } | null>(null);
    const [renameForm] = Form.useForm<{ title: string }>();
    const openRename = (conv: ConversationLite) => {
        setRenameTarget({ id: conv.id, title: conv.title });
        renameForm.setFieldsValue({ title: conv.title });
    };
    const [renaming, setRenaming] = useState(false);
    const currentTitle = renameTarget && conversations.find((item) => item.id === renameTarget.id)?.title;
    const changedTitle = renameTarget && currentTitle !== renameTarget.title;
    const handleRenameConfirm = async (values: { title: string }) => {
        const next = values.title.trim();
        if (!renameTarget || currentTitle == null || !next || renaming) return;
        setRenaming(true);
        try {
            if (next === currentTitle || (await onRenameConversation(renameTarget.id, next, currentTitle)))
                setRenameTarget(null);
        } finally {
            setRenaming(false);
        }
    };

    // 只有首条消息发送后才会出现在后端列表。为切走的本地草稿提供入口，不展示输入内容。
    const savedIds = useMemo(() => new Set(conversations.map((row) => row.id)), [conversations]);
    const newDrafts = useComposerDraftStore(
        useShallow(({ drafts }) =>
            Object.keys(drafts).filter((id) => id && !savedIds.has(id) && hasComposerDraft(drafts[id]))
        )
    );

    const groups = useMemo(() => groupConversations(conversations, projects), [conversations, projects]);

    // 「渠道」分区：按 渠道(channelId) → IM 联系人会话 两级分桶。
    const channelGroups = useMemo(() => {
        const byChannel = new Map<string, { name: string; items: ConversationLite[] }>();
        for (const conv of conversations) {
            if (conv.origin?.kind !== 'channel') continue;
            const { channelId, channelName } = conv.origin;
            const bucket = byChannel.get(channelId);
            if (bucket) bucket.items.push(conv);
            else byChannel.set(channelId, { name: channelName || channelId, items: [conv] });
        }
        const ordered: { key: string; name: string; items: ConversationLite[] }[] = [];
        for (const [key, { name, items }] of byChannel) {
            items.sort((a, b) => b.updatedAt - a.updatedAt);
            ordered.push({ key, name, items });
        }
        return ordered;
    }, [conversations]);

    // 「移动到项目」子菜单项：其余项目 + 未分组（排除会话当前所在分组）
    const moveTargets = (conv: ConversationLite) => {
        const targets: { key: string; label: string; title?: string; onClick: () => void }[] = [];
        for (const p of projects) {
            if (p.id === conv.projectId) continue;
            targets.push({ key: p.id, label: p.name, title: p.name, onClick: () => onMoveConversation(conv.id, p.id) });
        }
        if (conv.projectId) {
            targets.push({ key: UNGROUPED, label: '未分组', onClick: () => onMoveConversation(conv.id, null) });
        }
        return targets;
    };

    // 分组展开态：默认全开（含新建的项目组），只记录用户「主动折叠」的组。
    const [collapsedChannelKeys, setCollapsedChannelKeys] = useState<string[]>([]);
    const [collapsedKeys, setCollapsedKeys] = useState<string[]>([]);
    const activeGroupKeys = groups.map((g) => g.key).filter((k) => !collapsedKeys.includes(k));
    const handleGroupsChange = (keys: string | string[]) => {
        const open = new Set(Array.isArray(keys) ? keys : [keys]);
        setCollapsedKeys(groups.map((g) => g.key).filter((k) => !open.has(k)));
    };

    const visibleGroups = useMemo(() => searchGroups(groups, query, hits), [groups, query, hits]);
    // 侧栏共用一个滚动容器。大量小项目也会超过可视范围，按整栏会话数决定是否分段。
    const virtualize = conversations.length > blockSize * 2;
    const collapseItems = visibleGroups.map((group) => {
        return {
            key: group.key,
            label: (
                <div className="sidebar-group-label">
                    {group.isProject ? <FolderOutlined /> : <InboxOutlined className="sidebar-group-inbox-icon" />}
                    <span className="sidebar-group-name" title={group.name}>
                        {group.name}
                    </span>
                </div>
            ),
            extra: (
                <div
                    className="sidebar-group-actions"
                    onClick={(e) => e.stopPropagation()}
                    onKeyDown={(e) => {
                        if (e.key === 'Enter' || e.key === ' ') e.stopPropagation();
                    }}
                >
                    <Tooltip title="项目文件">
                        <Button
                            type="text"
                            size="small"
                            aria-label={group.name + '的文件'}
                            icon={<FileDoneOutlined />}
                            onClick={() => setFileGroup({ name: group.name, id: group.isProject ? group.key : null })}
                        />
                    </Tooltip>
                    <Tooltip title="在此新建对话">
                        <Button
                            type="text"
                            size="small"
                            aria-label={`在${group.name}新建对话`}
                            icon={<PlusOutlined />}
                            onClick={() => onNewConversationInProject(group.isProject ? group.key : null)}
                        />
                    </Tooltip>
                    {group.isProject && (
                        <>
                            <Tooltip title="项目设置">
                                <Button
                                    type="text"
                                    size="small"
                                    aria-label={`项目设置：${group.name}`}
                                    icon={<EditOutlined />}
                                    onClick={() => onOpenProjectSettings(group.key)}
                                />
                            </Tooltip>
                            <Popconfirm
                                title="删除项目"
                                description="删除后该项目下的会话将移到「未分组」，不会被删除。"
                                onConfirm={() => onDeleteProject(group.key)}
                                okText="删除项目"
                                cancelText="取消"
                                okButtonProps={{ danger: true }}
                            >
                                <Tooltip title="删除项目">
                                    <Button
                                        danger
                                        type="text"
                                        size="small"
                                        aria-label={`删除项目：${group.name}`}
                                        icon={<DeleteOutlined />}
                                    />
                                </Tooltip>
                            </Popconfirm>
                        </>
                    )}
                </div>
            ),
            children:
                group.items.length > 0 ? (
                    <ConversationList
                        virtualize={virtualize}
                        items={group.items}
                        selected={selectedConversationId}
                        onSelect={selectResult}
                        renderLabel={(conv) => renderConversationLabel(conv, true)}
                    />
                ) : (
                    listStatus === 'ready' && <div className="sidebar-group-empty">暂无会话</div>
                )
        };
    });

    const visibleChannelGroups = useMemo(() => searchGroups(channelGroups, query, hits), [channelGroups, query, hits]);
    const matches = useMemo(() => {
        if (!query) return { count: 0, only: undefined };
        const sections = [...visibleGroups, ...visibleChannelGroups];
        const count = sections.reduce((total, group) => total + group.items.length, 0);
        return { count, only: count === 1 ? sections[0].items[0].id : undefined };
    }, [query, visibleGroups, visibleChannelGroups]);
    const channelCollapseItems = visibleChannelGroups.map((group) => ({
        key: `channel:${group.key}`,
        label: (
            <div className="sidebar-group-label">
                <MessageOutlined />
                <span className="sidebar-group-name" title={group.name}>
                    {group.name}
                </span>
            </div>
        ),
        children:
            group.items.length > 0 ? (
                <ConversationList
                    virtualize={virtualize}
                    items={group.items}
                    selected={selectedConversationId}
                    onSelect={selectResult}
                    renderLabel={(conv) => renderConversationLabel(conv, false)}
                />
            ) : (
                listStatus === 'ready' && <div className="sidebar-group-empty">暂无会话</div>
            )
    }));

    const handleNavigateToSkills = () => navigate('/skills');
    const handleNavigateToSettings = () => navigate('/settings');
    const handleNavigateToAutomations = () => navigate('/automations');

    // 导出单个会话全量为 JSON 文件
    const handleExportOne = async (convId: string) => {
        const res = await fetchConversationApi(convId);
        if (res.code === SUCCESS_CODE && res.data) {
            downloadJson(`conversation-${convId}.json`, res.data);
            message.info('正在导出会话记录，附件原文件不包含在 JSON 中');
        }
    };

    const transferPending = useRef(false);
    const [transfer, setTransfer] = useState<'import' | 'export' | null>(null);

    const runTransfer = async (kind: 'import' | 'export', operation: () => Promise<void>) => {
        // 同一轮事件可能在 React 刷新菜单前重复触发，重复导入还会因后端重映射而生成多份会话。
        if (transferPending.current) return;
        transferPending.current = true;
        setTransfer(kind);
        const close = message.loading(kind === 'import' ? '正在导入会话…' : '正在准备会话备份…', 0);
        try {
            await operation();
        } catch {
            message.error(
                kind === 'import' ? '导入中断，请先检查会话列表再重试' : '会话导出失败，请检查本地服务后重试'
            );
        } finally {
            transferPending.current = false;
            close();
            setTransfer(null);
        }
    };

    const handleExportAll = async () => {
        const { blob, count, skipped } = await exportConversationsApi();
        if (!count) {
            message.warning(skipped ? `${skipped} 个会话文件缺失，未生成备份` : '暂无可导出的会话');
            return;
        }
        const stamp = dayjs().format('YYYY-MM-DD');
        downloadJson(`追寻-conversations-${stamp}.json`, blob);
        const summary = `正在导出 ${count} 个会话，不含附件原文件`;
        if (skipped) message.warning(`${summary}。另有 ${skipped} 个会话文件缺失，备份不完整`, 8);
        else message.info(summary);
    };

    const handleImportFile = async (file: File) => {
        let conversations: unknown[];
        try {
            conversations = parseConversationImport(await file.text());
        } catch (error) {
            message.error(error instanceof SyntaxError ? '文件不是有效的 JSON' : '无法读取文件，请检查访问权限');
            return;
        }
        if (!conversations.length) {
            message.warning('文件中没有可导入的会话');
            return;
        }
        const res = await importConversationsApi(conversations);
        if (res.code !== SUCCESS_CODE || !res.data) {
            message.error(
                res.code === -1 ? '与本地服务的连接中断，请先检查会话列表再重试' : res.message || '会话导入失败'
            );
            return;
        }
        const { imported } = res.data;
        if (!imported) {
            message.warning('没有导入任何会话，请检查文件中的会话格式');
            return;
        }
        const skipped = conversations.length - imported;
        if (skipped) message.warning(`已导入 ${imported} 个会话，跳过 ${skipped} 条格式不正确的记录`);
        else message.success(`已导入 ${imported} 个会话`);
        onConversationsChanged?.();
    };

    return (
        <div className={cx('sidebar', isMac && 'platform-darwin', styles.toString())}>
            <div className="sidebar-brand">
                <BrandMark />
                <div className="sidebar-brand-text">
                    <span className="sidebar-brand-name">追寻</span>
                </div>
            </div>

            <nav className="sidebar-nav">
                <NavRow icon={<FormOutlined />} label="新建对话" hint="new" onClick={onNewConversation} />
                <NavRow
                    icon={<ApiOutlined />}
                    label="能力中心"
                    onClick={handleNavigateToSkills}
                    active={pathname.startsWith('/skills') || pathname.startsWith('/skill-market')}
                />
                <NavRow
                    icon={<ClockCircleOutlined />}
                    label="任务中心"
                    onClick={handleNavigateToAutomations}
                    active={pathname.startsWith('/automations')}
                    badge={unseenAutomations}
                />
                {fileGroup && <ProjectFiles group={fileGroup} onClose={() => setFileGroup(undefined)} />}
            </nav>

            <div className="sidebar-section">
                <div className="sidebar-section-header">
                    <span className="sidebar-section-title">项目与会话</span>
                    <div className="sidebar-section-actions">
                        {/* 悬停浮层会占据 Esc 栈顶，导致退出搜索后第二次 Esc 只关闭提示。 */}
                        <Button
                            ref={searchButton}
                            className="sidebar-search-trigger"
                            title={`搜索会话（${shortcut('search').title}）`}
                            aria-keyshortcuts={shortcut('search').aria}
                            type="text"
                            size="small"
                            aria-label="搜索会话"
                            aria-expanded={searchOpen}
                            icon={<SearchOutlined />}
                            onClick={() => {
                                if (searchOpen) closeSearch();
                                else setSearchOpen(true);
                            }}
                        />
                        <Tooltip title="新建项目">
                            <Button
                                type="text"
                                size="small"
                                aria-label="新建项目"
                                icon={<FolderAddOutlined />}
                                onClick={onCreateProject}
                            />
                        </Tooltip>
                        <Dropdown
                            trigger={['click']}
                            placement="bottomRight"
                            menu={{
                                items: [
                                    {
                                        key: 'import',
                                        label: transfer === 'import' ? '正在导入…' : '导入会话…',
                                        disabled: !!transfer,
                                        icon: <ImportOutlined />,
                                        onClick: () => importInput.current?.click()
                                    },
                                    {
                                        key: 'export',
                                        label: transfer === 'export' ? '正在导出…' : '导出全部会话',
                                        disabled: !!transfer,
                                        icon: <ExportOutlined />,
                                        onClick: () => void runTransfer('export', handleExportAll)
                                    },
                                    { type: 'divider' },
                                    {
                                        key: 'clear',
                                        label: '清空所有会话…',
                                        icon: <ClearOutlined />,
                                        danger: true,
                                        disabled: !!transfer || !conversations.length || !onClearAll,
                                        onClick: () => {
                                            modal.confirm({
                                                title: '清空所有会话',
                                                centered: true,
                                                content: `将永久删除全部 ${conversations.length} 个会话及其附件、交付文件记录和历史版本。请先下载需要保留的文件。项目会保留。`,
                                                okText: '清空会话',
                                                cancelText: '取消',
                                                okButtonProps: { danger: true },
                                                onOk: onClearAll
                                            });
                                        }
                                    }
                                ]
                            }}
                        >
                            <Button type="text" size="small" aria-label="会话管理" icon={<MoreOutlined />} />
                        </Dropdown>
                        <input
                            hidden
                            type="file"
                            accept="application/json,.json"
                            ref={importInput}
                            onChange={(event) => {
                                const file = event.currentTarget.files?.[0];
                                event.currentTarget.value = '';
                                if (file) void runTransfer('import', () => handleImportFile(file));
                            }}
                        />
                    </div>
                </div>
                {searchOpen && (
                    <Input
                        ref={searchInput}
                        className="sidebar-search"
                        suffix={
                            <span className="sidebar-search-count" role="status">
                                {searchingBody ? (
                                    <LoadingOutlined aria-label="搜索正文中" />
                                ) : query && matches.count ? (
                                    matches.count === 1 ? (
                                        '回车打开'
                                    ) : (
                                        `${matches.count} 条`
                                    )
                                ) : (
                                    ''
                                )}
                            </span>
                        }
                        size="small"
                        autoFocus
                        allowClear
                        aria-label="按会话名称、消息或附件名搜索"
                        placeholder="搜索标题、消息或附件"
                        prefix={<SearchOutlined />}
                        value={searchText}
                        onChange={(event) => setSearchText(event.target.value)}
                        onKeyDown={(event) => {
                            if (event.nativeEvent.isComposing || event.keyCode === 229) {
                                event.stopPropagation();
                                return;
                            }
                            if (event.key === 'Enter' && !searchingBody && matches.only && !event.repeat) {
                                event.preventDefault();
                                selectResult(matches.only);
                                return;
                            }
                            if (event.key !== 'Escape') return;
                            // 先退出搜索，不把同一次 Escape 交给外层导航抽屉。
                            event.stopPropagation();
                            closeSearch();
                        }}
                    />
                )}
                <div className="sidebar-conversations">
                    {!query &&
                        newDrafts.map((id, index) =>
                            id === selectedConversationId ? null : (
                                <Button
                                    key={id}
                                    type="text"
                                    block
                                    className="sidebar-new-draft"
                                    onClick={() => onSelectConversation(id)}
                                >
                                    <span className="sidebar-conv-draft">草稿</span>
                                    <span className="sidebar-conv-title">
                                        新对话{newDrafts.length > 1 ? ' ' + (index + 1) : ''}
                                    </span>
                                </Button>
                            )
                        )}
                    {(projectStatus === 'error' || projectStatus === 'retrying') && (
                        <div className="sidebar-list-status" role="status">
                            <span>{projectStatus === 'error' ? '项目列表读取失败' : '正在重新加载项目…'}</span>
                            <Button
                                type="link"
                                size="small"
                                loading={projectStatus === 'retrying'}
                                onClick={() => void useProjectStore.getState().refresh()}
                            >
                                重试
                            </Button>
                        </div>
                    )}
                    {listStatus !== 'ready' && (
                        <div className="sidebar-list-status" role="status">
                            {listStatus === 'error' ? (
                                <>
                                    <span>{listLoaded ? '会话列表刷新失败' : '会话列表加载失败'}</span>
                                    <Button
                                        type="link"
                                        size="small"
                                        onClick={() => void useChatStore.getState().refreshList()}
                                    >
                                        重试
                                    </Button>
                                </>
                            ) : (
                                <>
                                    <LoadingOutlined />
                                    正在加载会话…
                                </>
                            )}
                        </div>
                    )}
                    {searchNotice && (
                        <p className="sidebar-group-empty" role="status">
                            {searchNotice}
                        </p>
                    )}
                    {listStatus === 'ready' &&
                        query &&
                        !searchingBody &&
                        !searchNotice &&
                        !collapseItems.length &&
                        !channelCollapseItems.length && (
                            <p className="sidebar-group-empty" role="status">
                                没有匹配的会话
                            </p>
                        )}
                    <Collapse
                        ghost
                        activeKey={query ? visibleGroups.map((group) => group.key) : activeGroupKeys}
                        onChange={query ? undefined : handleGroupsChange}
                        items={collapseItems}
                        className="sidebar-groups"
                    />

                    {visibleChannelGroups.length > 0 && (
                        <>
                            <div className="sidebar-subsection-title">渠道</div>
                            <Collapse
                                ghost
                                activeKey={visibleChannelGroups
                                    .map((group) => `channel:${group.key}`)
                                    .filter((key) => query || !collapsedChannelKeys.includes(key))}
                                onChange={
                                    query
                                        ? undefined
                                        : (keys) => {
                                              const open = new Set(Array.isArray(keys) ? keys : [keys]);
                                              setCollapsedChannelKeys(
                                                  channelGroups
                                                      .map((group) => `channel:${group.key}`)
                                                      .filter((key) => !open.has(key))
                                              );
                                          }
                                }
                                items={channelCollapseItems}
                                className="sidebar-groups"
                            />
                        </>
                    )}
                </div>
            </div>

            <div className="sidebar-footer">
                <NavRow
                    icon={<SettingOutlined />}
                    label="设置"
                    hint="settings"
                    onClick={handleNavigateToSettings}
                    active={pathname.startsWith('/settings')}
                />
            </div>

            <Modal
                title="重命名会话"
                open={!!renameTarget}
                confirmLoading={renaming}
                okText={changedTitle && currentTitle != null ? '使用我的标题' : '保存'}
                okButtonProps={{ disabled: currentTitle == null }}
                onOk={() => renameForm.submit()}
                onCancel={() => {
                    if (!renaming) setRenameTarget(null);
                }}
            >
                <Form form={renameForm} onFinish={handleRenameConfirm}>
                    {changedTitle && (
                        <p role="alert" style={{ overflowWrap: 'anywhere' }}>
                            {currentTitle == null
                                ? '会话已不在列表中，请先复制需要保留的标题。'
                                : '标题已改为「' + currentTitle + '」。使用你的标题会覆盖这次更改。'}
                        </p>
                    )}
                    <Form.Item name="title" rules={[{ required: true, whitespace: true, message: '请输入会话标题' }]}>
                        <Input disabled={renaming} placeholder="输入会话标题" maxLength={50} autoFocus />
                    </Form.Item>
                </Form>
            </Modal>
        </div>
    );
}
