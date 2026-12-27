/**
 * projects 模块公开契约：项目元数据、知识文件与工作目录探活。
 * 索引缓存由 store 独占，公开返回独立快照；upsert 在入队前捕获输入。
 * 索引与单项目读取共用关键元信息校验；索引失效时只读重建，待写操作再持久化。
 */
export type { ProjectMeta, ProjectRoot, ProjectUpsert, SavedProject } from './store';
export {
    allRootPaths,
    createProjectStore,
    getProjectStore,
    isValidProjectId,
    normalizeRoots,
    primaryRootPath,
    toProjectDetail
} from './store';
export type { ResolvedRoots } from './roots';
export { resolveEffectiveRoots, validateDir } from './roots';
export { buildInjectedProject } from './inject';
