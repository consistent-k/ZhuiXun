import { CloseOutlined, MoreOutlined } from '@ant-design/icons';
import type { WorkspaceFileReference, WorkspaceSummary } from '@zhuixun/shared';
import { Alert, Button, Dropdown, Tabs } from 'antd';
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';

import { useMediaQuery } from '@/hooks/useMediaQuery';
import { useChatStore } from '@/stores';
import { useConversationPanel, useWorkspacePanelStore, useWorkspaceSummaries } from '@/stores/workspacePanelStore';

import { endFileOpen } from './file-opening';
import { FileTurnContext } from './file-reference';
import { FilePreview } from './FilePreview';
import { FileReference } from './FileReference';
import useStyles from './styles';
import { closeTabs, moveTab } from './tab-actions';

/** 与 ChatSession 的流式 Context 分离，只订阅工作区结构化状态。 */
export function ChatWorkspace({ children }: { children: ReactNode }) {
    const { styles, cx } = useStyles();
    const id = useChatStore((s) => s.currentConversationId) ?? '';
    // 离开再返回同一会话时，先前尚未完成的解析不能抢走当前预览。
    useEffect(() => () => endFileOpen(id), [id]);
    const panel = useConversationPanel(id);
    const summaries = useWorkspaceSummaries(id);
    const width = useWorkspacePanelStore((s) => s.width);
    const identityError = useWorkspacePanelStore((s) => s.identityError);
    const instance = useWorkspacePanelStore((s) => s.instance);
    const container = useRef<HTMLDivElement>(null);
    const [available, setAvailable] = useState(0);
    // 展开侧栏后窗口可能仍很宽，但工作区无法容纳聊天、分隔条和预览三者。
    const compact = useMediaQuery('(max-width: 760px)') || (available > 0 && available < 320 + 5 + 280);
    const closeButton = useRef<HTMLButtonElement>(null);
    const drag = useRef<AbortController | null>(null);
    // 文件始终内嵌；扣除分隔线后为聊天保留 320px，不足时预览覆盖聊天区。
    const maxWidth = Math.max(280, Math.min(720, available - 325));
    const [dragWidth, setDragWidth] = useState<number>();
    const actualWidth = Math.max(280, Math.min(dragWidth ?? width, maxWidth));
    useEffect(() => {
        const element = container.current;
        if (!element) return;
        const observer = new ResizeObserver(([entry]) => setAvailable(entry.contentRect.width));
        observer.observe(element);
        return () => {
            observer.disconnect();
        };
    }, []);
    useEffect(() => {
        void useWorkspacePanelStore.getState().initialize();
    }, []);
    useEffect(() => {
        if (id && instance) void useWorkspacePanelStore.getState().load(id);
    }, [id, instance]);
    const hasError = useWorkspacePanelStore((state) => !!state.summaryErrors[id]);
    const hasSummary = summaries.some(
        (summary) => summary.tasks.length > 0 || summary.sources.length > 0 || summary.artifacts.length > 0
    );
    // 按用户当前窗口适配：工作区达到 1140px 即展示，并为摘要预留右侧空间。
    const previewOpen = panel.open && panel.tabs.some((tab) => tab.id === panel.active);
    // 收起、切换会话或改变布局时，即使没有收到 pointerup 也要结束旧拖动。
    useEffect(() => () => drag.current?.abort(), [id, previewOpen, compact, maxWidth]);
    const showSummary = (hasSummary || hasError) && !previewOpen && available >= 1140;
    // 收起面板或关闭末个标签后，焦点会落回 body。只在同一会话恢复，避免切换布局时抢走其他控件的焦点。
    const returnFocus = useRef<{ id: string; element: HTMLElement } | null>(null);
    useEffect(() => {
        const active = document.activeElement;
        const previous = returnFocus.current;
        returnFocus.current = null;
        if (previewOpen) {
            if (active instanceof HTMLElement && container.current?.contains(active)) {
                returnFocus.current = { id, element: active };
            }
        } else if (active === document.body && previous?.id === id && previous.element.isConnected) {
            previous.element.focus({ preventScroll: true });
        }
    }, [id, previewOpen]);
    useEffect(() => {
        if (compact && previewOpen) closeButton.current?.focus({ preventScroll: true });
    }, [compact, previewOpen]);
    const close = () => {
        endFileOpen(id);
        useWorkspacePanelStore.getState().change(id, (p) => ({ ...p, open: false }));
    };
    const panelContent = <PanelContents id={id} />;
    return (
        <div
            className={cx(
                'chat-workspace',
                {
                    'chat-workspace-preview-open': previewOpen,
                    'chat-workspace-summary-visible': showSummary,
                    'chat-workspace-compact': compact
                },
                styles.toString()
            )}
            ref={container}
            onKeyDown={(event) => {
                if (
                    !previewOpen ||
                    event.key !== 'Escape' ||
                    event.defaultPrevented ||
                    event.nativeEvent.isComposing ||
                    event.keyCode === 229 ||
                    event.repeat ||
                    !(event.target instanceof Element) ||
                    !event.currentTarget.contains(event.target) ||
                    !event.target.closest('.workspace-panel, .workspace-divider')
                )
                    return;
                event.preventDefault();
                event.stopPropagation();
                close();
            }}
        >
            <div className="chat-workspace-chat" inert={compact && previewOpen}>
                {identityError && (
                    <Alert
                        type="warning"
                        title={identityError}
                        action={
                            <Button onClick={() => void useWorkspacePanelStore.getState().initialize()}>重试</Button>
                        }
                    />
                )}
                {children}
            </div>
            {previewOpen && (
                <>
                    <div
                        className="workspace-divider"
                        role="separator"
                        aria-label="调整文件预览宽度"
                        aria-orientation="vertical"
                        aria-valuenow={actualWidth}
                        aria-valuemin={280}
                        aria-valuemax={maxWidth}
                        tabIndex={0}
                        onKeyDown={(event) => {
                            const next = {
                                ArrowLeft: actualWidth + 20,
                                ArrowRight: actualWidth - 20,
                                Home: 280,
                                End: maxWidth
                            };
                            if (!Object.hasOwn(next, event.key)) return;
                            event.preventDefault();
                            useWorkspacePanelStore
                                .getState()
                                .setWidth(Math.min(maxWidth, next[event.key as keyof typeof next]));
                        }}
                        onPointerDown={(event) => {
                            if (event.button !== 0 || !event.isPrimary) return;
                            drag.current?.abort();
                            const controller = new AbortController();
                            drag.current = controller;
                            const { signal } = controller;
                            const { pointerId, clientX } = event;
                            // 宽度在持久化 store 中，逐个 pointermove 写入会同步序列化所有会话标签。
                            let pending = actualWidth;
                            let frame: number | undefined;
                            signal.addEventListener(
                                'abort',
                                () => {
                                    if (frame !== undefined) cancelAnimationFrame(frame);
                                    if (pending !== actualWidth) useWorkspacePanelStore.getState().setWidth(pending);
                                    setDragWidth(undefined);
                                },
                                { once: true }
                            );
                            const end = (pointer: PointerEvent) => {
                                if (pointer.pointerId === pointerId) controller.abort();
                            };
                            window.addEventListener(
                                'pointermove',
                                (pointer) => {
                                    if (pointer.pointerId !== pointerId) return;
                                    if (!(pointer.buttons & 1)) return controller.abort();
                                    pending = Math.max(
                                        280,
                                        Math.min(maxWidth, actualWidth + clientX - pointer.clientX)
                                    );
                                    frame ??= requestAnimationFrame(() => {
                                        frame = undefined;
                                        setDragWidth(pending);
                                    });
                                },
                                { signal }
                            );
                            window.addEventListener('pointerup', end, { signal });
                            window.addEventListener('pointercancel', end, { signal });
                            window.addEventListener('blur', () => controller.abort(), { signal });
                        }}
                    />
                    <aside className="workspace-panel" style={{ width: actualWidth }} aria-label="文件预览">
                        <Button
                            ref={closeButton}
                            className="workspace-close"
                            type="text"
                            icon={<CloseOutlined />}
                            aria-label="收起文件预览"
                            onClick={close}
                        />
                        {panelContent}
                    </aside>
                </>
            )}
            {showSummary && (
                <aside className="workspace-summary-float" aria-label="会话摘要">
                    <SummaryView key={id} id={id} />
                </aside>
            )}
        </div>
    );
}

function PanelContents({ id }: { id: string }) {
    const panel = useConversationPanel(id);
    const summaries = useWorkspaceSummaries(id);
    const active = panel.tabs.find((tab) => tab.id === panel.active);
    // 同一路径在多轮登记时复用标签，但正文和授权必须随来源轮次重新解析。
    // 仅切换行号不重建读取周期，避免重复确认同一引用。
    const previewKey = active && JSON.stringify([id, active.id, active.reference.turnId, fileKey(active.reference)]);
    const changed =
        active?.reference.kind === 'workspace'
            ? summaries
                  .filter((s) =>
                      s.changedPaths.includes(active.reference.kind === 'workspace' ? active.reference.path : '')
                  )
                  .map(
                      (s) =>
                          `${s.turnId}:${s.changedPaths.filter((file) => active.reference.kind === 'workspace' && file === active.reference.path).length}`
                  )
                  .join('|')
            : '';
    const dragged = useRef('');
    return (
        <>
            <Tabs
                type="editable-card"
                hideAdd
                tabBarExtraContent={
                    panel.tabs.length > 1 && (
                        <Dropdown
                            trigger={['click']}
                            placement="bottomRight"
                            menu={{
                                items: [
                                    { key: 'others', label: '关闭其他标签' },
                                    { key: 'all', label: '关闭全部标签' }
                                ],
                                onClick: ({ key }) => {
                                    if (key !== 'others' && key !== 'all') return;
                                    endFileOpen(id);
                                    useWorkspacePanelStore.getState().change(id, (p) => closeTabs(p, key));
                                }
                            }}
                        >
                            <Button type="text" aria-label="管理预览标签" icon={<MoreOutlined />} />
                        </Dropdown>
                    )
                }
                activeKey={panel.active}
                onChange={(key) => {
                    // 标签操作比尚在解析的文件链接更新，旧请求返回时不能抢走当前标签。
                    endFileOpen(id);
                    useWorkspacePanelStore.getState().change(id, (p) => ({ ...p, active: key }));
                }}
                onEdit={(key, action) => {
                    if (action === 'remove' && typeof key === 'string') {
                        endFileOpen(id);
                        useWorkspacePanelStore.getState().closeFile(id, key);
                    }
                }}
                items={[
                    ...panel.tabs.map((tab) => ({
                        key: tab.id,
                        label: (
                            <span
                                className="workspace-tab-label"
                                title={tab.reference.kind === 'workspace' ? tab.reference.path : tab.reference.name}
                                draggable
                                onDragStart={() => {
                                    dragged.current = tab.id;
                                }}
                                onDragEnd={() => {
                                    dragged.current = '';
                                }}
                                onDragOver={(event) => {
                                    if (dragged.current) event.preventDefault();
                                }}
                                onDrop={(event) => {
                                    // 取消拖动后不让外部文件拖入复用上一次的来源。
                                    const source = dragged.current;
                                    if (!source) return;
                                    event.preventDefault();
                                    dragged.current = '';
                                    useWorkspacePanelStore.getState().change(id, (p) => moveTab(p, source, tab.id));
                                }}
                            >
                                {tab.reference.name}
                            </span>
                        ),
                        closable: true
                    }))
                ]}
            />
            <div className="workspace-active-content">
                {active ? (
                    <Alert.ErrorBoundary key={previewKey}>
                        <FileTurnContext.Provider value={active.reference.turnId}>
                            <FilePreview id={id} tab={active} changed={changed} />
                        </FileTurnContext.Provider>
                    </Alert.ErrorBoundary>
                ) : null}
            </div>
        </>
    );
}
function fileKey(file: WorkspaceFileReference): string {
    return file.kind === 'workspace' ? `workspace:${file.path}` : `attachment:${file.attachmentId}`;
}

const statusLabels = { running: '进行中', waiting: '等待确认', completed: '已结束', stopped: '已停止', failed: '失败' };
function SummaryView({ id }: { id: string }) {
    const summaries = useWorkspaceSummaries(id);
    const error = useWorkspacePanelStore((state) => state.summaryErrors[id]);
    const summary = useMemo(() => {
        if (!summaries.length) return;
        const tasks = new Map<string, WorkspaceSummary['tasks'][number]>();
        const sources = new Map<string, WorkspaceSummary['sources'][number]>();
        const artifacts = new Map<string, WorkspaceFileReference>();
        // 按轮次顺序覆盖，保留任务最新状态及文件最近一次有效引用。
        for (const turn of summaries) {
            for (const task of turn.tasks) tasks.set(task.id, task);
            for (const source of turn.sources)
                sources.set(source.file ? fileKey(source.file) : (source.url ?? source.id), source);
            for (const file of turn.artifacts) artifacts.set(fileKey(file), file);
        }
        return {
            status: summaries.at(-1)!.status,
            tasks: [...tasks.values()],
            sources: [...sources.values()],
            artifacts: [...artifacts.values()]
        };
    }, [summaries]);
    const warning = error && (
        <Alert
            type="error"
            title="摘要加载失败"
            description={error}
            action={<Button onClick={() => void useWorkspacePanelStore.getState().load(id)}>重试</Button>}
        />
    );
    if (!summary && warning) return warning;
    if (!summary)
        return (
            <div className="workspace-empty">
                <h3>会话工作区</h3>
                <p>任务、参考来源和交付文件会汇集在这里。</p>
            </div>
        );
    return (
        <div className="workspace-summary">
            {warning}
            <div className="workspace-summary-top">
                <span>{statusLabels[summary.status]}</span>
            </div>
            {summary.tasks.length > 0 && (
                <section>
                    <h3>
                        任务{' '}
                        <small>
                            {summary.tasks.filter((t) => t.status === 'completed').length}/{summary.tasks.length}
                        </small>
                    </h3>
                    <ul>
                        {summary.tasks.map((task) => (
                            <li key={task.id} className={`workspace-task-${task.status}`}>
                                <span>
                                    {task.status === 'completed' ? '✓' : task.status === 'in_progress' ? '◉' : '○'}
                                </span>{' '}
                                {task.status === 'in_progress' ? (task.activeForm ?? task.subject) : task.subject}
                            </li>
                        ))}
                    </ul>
                </section>
            )}
            {summary.sources.length > 0 && (
                <section>
                    <h3>
                        来源 <small>{summary.sources.length}</small>
                    </h3>
                    <ul>
                        {summary.sources.map((source) => (
                            <li key={source.file ? fileKey(source.file) : (source.url ?? source.id)}>
                                {source.file ? (
                                    <FileReference reference={source.file} />
                                ) : (
                                    source.url && (
                                        <a href={source.url} target="_blank" rel="noreferrer">
                                            {source.name}
                                        </a>
                                    )
                                )}
                            </li>
                        ))}
                    </ul>
                </section>
            )}
            <section>
                <h3>
                    交付产物 <small>{summary.artifacts.length}</small>
                </h3>
                <ul>
                    {summary.artifacts.map((file) => (
                        <li key={file.kind === 'workspace' ? file.path : file.attachmentId}>
                            <FileReference reference={file} />
                        </li>
                    ))}
                </ul>
                {!summary.artifacts.length && <p className="workspace-muted">完成的交付文件将在登记后显示</p>}
            </section>
        </div>
    );
}
