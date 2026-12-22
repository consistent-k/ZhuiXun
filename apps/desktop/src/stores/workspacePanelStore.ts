import type { WorkspaceFileReference, WorkspaceSummary } from '@zhuixun/shared';
import { create } from 'zustand';
import { createJSONStorage, persist } from 'zustand/middleware';

import { SUCCESS_CODE } from '@/constant/code';
import { fetchWorkspaceApi, fetchWorkspaceIdentityApi } from '@/services/workspace';
import { staticApi } from '@/utils/antdStatic';

export interface FileTab {
    id: string;
    reference: WorkspaceFileReference;
    line?: number;
}
export interface PanelState {
    tabs: FileTab[];
    active: string;
    open: boolean;
}
export const EMPTY_PANEL: PanelState = { tabs: [], active: 'summary', open: false };
const EMPTY_SUMMARIES: WorkspaceSummary[] = [];
interface State {
    instance: string;
    identityError: string;
    panels: Record<string, PanelState>;
    summaries: Record<string, WorkspaceSummary[]>;
    summaryErrors: Record<string, string>;
    width: number;
    initialize: () => Promise<void>;
    load: (id: string) => Promise<void>;
    receive: (summary: WorkspaceSummary) => void;
    change: (id: string, update: (state: PanelState) => PanelState) => void;
    openFile: (id: string, reference: WorkspaceFileReference, resourceKey?: string) => void;
    closeFile: (id: string, tab: string) => void;
    setWidth: (width: number) => void;
    release: (id: string) => void;
    forget: (id: string) => void;
    forgetAll: () => void;
}
let identityPromise: Promise<void> | undefined;
const loadVersions = new Map<string, symbol>();

/** 业务摘要不进 UI 持久快照；标签以稳定引用恢复，不保存 fileId/Blob/临时授权。 */
export const useWorkspacePanelStore = create<State>()(
    persist(
        (set, get) => ({
            instance: '',
            identityError: '',
            panels: {},
            summaries: {},
            summaryErrors: {},
            width: 420,
            initialize: () => {
                identityPromise ??= (async () => {
                    const res = await fetchWorkspaceIdentityApi();
                    if (res.code === SUCCESS_CODE && res.data)
                        set({ instance: res.data.workspaceInstanceId, identityError: '' });
                    else {
                        set({ identityError: res.message ?? '无法恢复工作面板，请重试' });
                        identityPromise = undefined;
                    }
                })();
                return identityPromise;
            },
            load: async (id) => {
                // 删除后同一会话标识可能重新打开，旧请求不能与新请求共用版本。
                const version = Symbol();
                loadVersions.set(id, version);
                const before = get().summaries[id] ?? EMPTY_SUMMARIES;
                const result = await fetchWorkspaceApi(id);
                if (loadVersions.get(id) !== version) return;
                loadVersions.delete(id);
                if (result.code !== SUCCESS_CODE || !result.data) {
                    // 请求期间已收到实时更新，迟到的错误不能遮住新摘要。
                    if ((get().summaries[id] ?? EMPTY_SUMMARIES) !== before) return;
                    set((state) => ({
                        summaryErrors: {
                            ...state.summaryErrors,
                            [id]: result.code === 404 ? '' : (result.message ?? '摘要加载失败')
                        }
                    }));
                    return;
                }
                const previous = get().summaries[id] ?? EMPTY_SUMMARIES;
                // GET 可能晚于实时事件返回，按轮 revision 合并，且移除已回滚的轮次。
                const revisions = new Map(before.map((s) => [s.turnId, s.revision]));
                const pending = new Map(previous.map((s) => [s.turnId, s]));
                const summaries = result.data.map((s) => {
                    const live = pending.get(s.turnId);
                    pending.delete(s.turnId);
                    return live && live.revision > s.revision ? live : s;
                });
                for (const live of pending.values()) {
                    const revision = revisions.get(live.turnId);
                    if (revision === undefined || revision < live.revision) summaries.push(live);
                }
                set((state) => ({
                    summaries: { ...state.summaries, [id]: summaries },
                    summaryErrors: { ...state.summaryErrors, [id]: '' }
                }));
                const current = get();
                if (!current.panels[`${current.instance}:${id}`]?.tabs.length) return;
                const validTurns = new Set(summaries.map((s) => s.turnId));
                get().change(id, (panel) => {
                    const tabs = panel.tabs.filter(
                        // 附件按会话上传目录解析，不依赖工作区轮次。
                        (tab) =>
                            tab.reference.kind === 'attachment' ||
                            !tab.reference.turnId ||
                            validTurns.has(tab.reference.turnId)
                    );
                    return {
                        ...panel,
                        tabs,
                        active: tabs.some((tab) => tab.id === panel.active) ? panel.active : (tabs[0]?.id ?? 'summary'),
                        open: panel.open && tabs.length > 0
                    };
                });
            },
            receive: (summary) =>
                set((state) => {
                    const previous = state.summaries[summary.conversationId] ?? [];
                    if (previous.some((s) => s.turnId === summary.turnId && s.revision >= summary.revision))
                        return state;
                    const next = previous.some((s) => s.turnId === summary.turnId)
                        ? previous.map((s) => (s.turnId === summary.turnId ? summary : s))
                        : [...previous, summary];
                    return {
                        summaryErrors: { ...state.summaryErrors, [summary.conversationId]: '' },
                        summaries: { ...state.summaries, [summary.conversationId]: next }
                    };
                }),
            change: (id, update) => {
                const instance = get().instance;
                if (!instance) return;
                const key = `${instance}:${id}`;
                set((state) => {
                    // 更新后移到末尾，只保留最近使用的 100 个会话。
                    const panels = { ...state.panels };
                    delete panels[key];
                    panels[key] = update(state.panels[key] ?? EMPTY_PANEL);
                    return { panels: Object.fromEntries(Object.entries(panels).slice(-100)) };
                });
            },
            openFile: (id, reference, resourceKey) =>
                get().change(id, (panel) => {
                    const key =
                        resourceKey ??
                        `${reference.kind}:${reference.kind === 'workspace' ? reference.path : reference.attachmentId}`;
                    const existing = panel.tabs.find((t) => t.id === key);
                    const tab = {
                        id: key,
                        reference,
                        line: reference.kind === 'workspace' ? reference.line : undefined
                    };
                    return {
                        ...panel,
                        tabs: existing ? panel.tabs.map((t) => (t.id === key ? tab : t)) : [...panel.tabs, tab],
                        active: key,
                        open: true
                    };
                }),
            closeFile: (id, tab) =>
                get().change(id, (panel) => {
                    const index = panel.tabs.findIndex((t) => t.id === tab);
                    const tabs = panel.tabs.filter((t) => t.id !== tab);
                    return {
                        ...panel,
                        tabs,
                        active: panel.active === tab ? (tabs[Math.max(0, index - 1)]?.id ?? 'summary') : panel.active,
                        open: panel.open && tabs.length > 0
                    };
                }),
            setWidth: (width) => set({ width: Math.max(280, Math.min(720, width)) }),
            release: (id) => {
                loadVersions.delete(id);
                set((state) => {
                    if (!(id in state.summaries) && !(id in state.summaryErrors)) return state;
                    const summaries = { ...state.summaries };
                    const summaryErrors = { ...state.summaryErrors };
                    delete summaries[id];
                    delete summaryErrors[id];
                    return { summaries, summaryErrors };
                });
            },
            forgetAll: () => {
                // 清空时只持久化一次，并保留其他后端实例的标签。
                loadVersions.clear();
                set((state) => ({
                    summaries: {},
                    summaryErrors: {},
                    panels: Object.fromEntries(
                        Object.entries(state.panels).filter(([key]) => !key.startsWith(`${state.instance}:`))
                    )
                }));
            },
            forget: (id) => {
                get().release(id);
                set((state) => {
                    const panels = { ...state.panels };
                    delete panels[`${state.instance}:${id}`];
                    return { panels };
                });
            }
        }),
        {
            name: 'zhuixun-workspace-panel',
            version: 1,
            partialize: (state) => ({ panels: state.panels, width: state.width }),
            storage: createJSONStorage(() => ({
                getItem: (key) => localStorage.getItem(key),
                setItem: (key, value) => {
                    try {
                        localStorage.setItem(key, value);
                    } catch {
                        staticApi.message?.warning('面板状态保存失败，重启后可能无法恢复');
                    }
                },
                removeItem: (key) => localStorage.removeItem(key)
            })),
            merge: (persisted, current) => {
                const saved = persisted as { width?: number; panels?: Record<string, PanelState> } | undefined;
                const panels: Record<string, PanelState> = {};
                for (const [key, panel] of Object.entries(saved?.panels ?? {}).slice(-100)) {
                    if (!panel || !Array.isArray(panel.tabs) || typeof panel.active !== 'string') continue;
                    const tabs = panel.tabs.filter(
                        (t) =>
                            t &&
                            typeof t.id === 'string' &&
                            t.reference &&
                            typeof t.reference.name === 'string' &&
                            ((t.reference.kind === 'workspace' && typeof t.reference.path === 'string') ||
                                (t.reference.kind === 'attachment' && typeof t.reference.attachmentId === 'string'))
                    );
                    panels[key] = {
                        tabs,
                        active: tabs.some((t) => t.id === panel.active) ? panel.active : 'summary',
                        // 旧版 Summary 标签不再恢复为分栏，只有文件预览可恢复打开状态。
                        open: panel.open === true && tabs.some((t) => t.id === panel.active)
                    };
                }
                return {
                    ...current,
                    panels,
                    width:
                        typeof saved?.width === 'number' && Number.isFinite(saved.width)
                            ? Math.max(280, Math.min(720, saved.width))
                            : 420
                };
            }
        }
    )
);
/** 精确订阅当前会话面板，避免每个 token 更新整个页面。 */
export function useConversationPanel(id: string) {
    return useWorkspacePanelStore((state) => state.panels[`${state.instance}:${id}`] ?? EMPTY_PANEL);
}
/** 摘要只随结构化结果变化。 */
export function useWorkspaceSummaries(id: string) {
    return useWorkspacePanelStore((state) => state.summaries[id] ?? EMPTY_SUMMARIES);
}
