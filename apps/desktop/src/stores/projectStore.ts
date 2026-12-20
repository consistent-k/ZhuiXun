import { create } from 'zustand';

import { SUCCESS_CODE } from '@/constant/code';
import {
    createProjectApi,
    deleteProjectApi,
    fetchProjectsApi,
    restoreProjectApi,
    trustProjectApi,
    updateProjectApi
} from '@/services';
import type { ProjectMeta, ProjectUpsertInput } from '@/types/project';

interface ProjectState {
    /** 项目列表元信息，启动时从后端 hydrate */
    projects: ProjectMeta[];
    projectStatus: 'loading' | 'ready' | 'error' | 'retrying';
    /** 当前选中的项目 id：用于「新建会话」的默认归属目标。运行时态，不持久化 */
    currentProjectId: string | null;
}

interface ProjectActions {
    /** 启动时从后端加载项目列表，幂等 */
    hydrate: () => Promise<void>;
    refresh: () => Promise<void>;
    /** 创建项目：写穿后端成功后入内存并选中，返回新项目 id（失败返回 null） */
    createProject: (input: ProjectUpsertInput) => Promise<string | null>;
    /** 更新项目（名称/指令/技能集/归档等）：写穿后端后同步内存元信息 */
    updateProject: (id: string, input: ProjectUpsertInput) => Promise<boolean>;
    /** 删除项目：默认软删（可从回收站恢复），确认后重读列表 */
    deleteProject: (id: string) => Promise<boolean>;
    /** 彻底删除项目（回收站用）：cascade=true 连同会话一起删 */
    hardDeleteProject: (id: string, cascade?: boolean) => Promise<boolean>;
    /** 恢复软删项目：成功后加回列表 */
    restoreProject: (id: string) => Promise<boolean>;
    /** 切换项目信任态：写穿后端后同步内存元信息 */
    trustProject: (id: string, trusted: boolean) => Promise<boolean>;
    setCurrentProject: (projectId: string | null) => void;
}

export const useProjectStore = create<ProjectState & ProjectActions>((set) => {
    // 已复现启动 GET 晚于创建时抹掉新项目。列表只由权威重读发布，
    // 写响应只承担成功结果与选择态；旧读/旧写响应不再拼装项目列表。
    let refreshVersion = 0;
    let hydratePromise: Promise<void> | undefined;
    const refresh = async () => {
        const version = ++refreshVersion;
        set((state) => (state.projectStatus === 'error' ? { projectStatus: 'retrying' } : state));
        try {
            const res = await fetchProjectsApi();
            if (version !== refreshVersion) return;
            // 读取失败时保留原有项目归属，并给首次启动的空列表提供明确重试入口。
            if (res.code !== SUCCESS_CODE || !Array.isArray(res.data)) {
                set({ projectStatus: 'error' });
                return;
            }
            // 其他窗口可能已经删除当前项目。只在取得最新有效列表后清除失效选择。
            const projects = res.data;
            set(({ currentProjectId }) => ({
                projects,
                projectStatus: 'ready',
                currentProjectId: projects.some((project) => project.id === currentProjectId) ? currentProjectId : null
            }));
        } catch (err) {
            if (version === refreshVersion) set({ projectStatus: 'error' });
            console.error('[projectStore] 加载项目列表失败:', err);
        }
    };
    const remove = async (id: string, options?: { hard: true; cascade: boolean }) => {
        const res = await deleteProjectApi(id, options);
        if (res.code !== SUCCESS_CODE) return false;
        // 删除确认后只清除被删项目的选择；失败保留当前选择，其他项目不受影响。
        set((state) => ({ currentProjectId: state.currentProjectId === id ? null : state.currentProjectId }));
        await refresh();
        return true;
    };
    return {
        projects: [],
        projectStatus: 'loading',
        currentProjectId: null,
        // React StrictMode 与重复挂载共享首次 promise；写后读取不占用首次 hydrate。
        hydrate: () => (hydratePromise ??= refresh()),
        refresh,

        createProject: async (input) => {
            const res = await createProjectApi(input);
            if (res.code !== SUCCESS_CODE || !res.data) return null;
            const id = res.data.id;
            set({ currentProjectId: id });
            await refresh();
            return id;
        },

        updateProject: async (id, input) => {
            const res = await updateProjectApi(id, input);
            if (res.code !== SUCCESS_CODE || !res.data) return false;
            await refresh();
            return true;
        },

        deleteProject: (id) => remove(id),
        hardDeleteProject: (id, cascade = false) => remove(id, { hard: true, cascade }),

        restoreProject: async (id) => {
            const res = await restoreProjectApi(id);
            if (res.code !== SUCCESS_CODE || !res.data) return false;
            await refresh();
            return true;
        },

        trustProject: async (id, trusted) => {
            const res = await trustProjectApi(id, trusted);
            if (res.code !== SUCCESS_CODE || !res.data) return false;
            await refresh();
            return true;
        },

        setCurrentProject: (projectId) => set({ currentProjectId: projectId })
    };
});

/** 便捷 selector：按 id 取项目名（找不到返回 undefined） */
export function selectProjectName(id: string | null | undefined): string | undefined {
    if (!id) return undefined;
    return useProjectStore.getState().projects.find((p) => p.id === id)?.name;
}
