/**
 * hooks 模块公开契约：hooks.json（仅手工编辑）的只读视图、hash 信任闸口与执行器。
 *
 * 信任闸口：只有总开关开启且当前文件 sha256 等于用户确认过的 hash 才执行；
 * 文件被改动即回到「待信任」。`settings.hooks` 不参与设置导入导出。
 */
export type { HookAuditEntry, HooksView } from '@zhuixun/shared';
export { hooksView, HooksTrustError, resetHooksCache, updateHooksTrust } from './config';
export { createHookRunner, readHookAudit, type HookRunContext, type HookRunner } from './runner';
