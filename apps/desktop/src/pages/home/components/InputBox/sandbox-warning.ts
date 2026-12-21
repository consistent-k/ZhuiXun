import type { SandboxStatus } from '@zhuixun/shared';

// 刷新失败时即使有上次成功的缓存，也不能显示已确认的安全状态。
export function sandboxWarning(status: SandboxStatus | undefined, error: unknown, loading: boolean) {
    return error
        ? '无法确认系统沙盒状态'
        : !status
          ? loading
              ? '正在检查系统沙盒'
              : '系统沙盒状态未知'
          : status.available
            ? undefined
            : status.reason || '系统沙盒不可用，已停用本地命令';
}
