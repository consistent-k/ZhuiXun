/**
 * tasks 模块公开契约：会话任务清单（每会话一文件）。模块外只从这里 import。
 * 返回任务均为独立快照；依赖关系只能通过仓储更新，以保持反向边和状态约束。
 */
export type { Task, TaskStatus } from '@zhuixun/shared';
export type { TaskBatchResult, TaskCreateInput, TaskUpdateInput } from './store';
export { createTaskStore, getTaskStore } from './store';
export { buildInjectedTasks } from './inject';
