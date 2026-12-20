import type { MessageBoxOptions } from 'electron';

// 桌面端需要进程内的审批授权服务，不能直接接管 CLI 的后端。只在用户确认重试后重新申请实例。
export async function startWithInstanceRetry<T>(
    start: () => Promise<T>,
    prompt: (options: MessageBoxOptions) => Promise<{ response: number }>
): Promise<T | undefined> {
    for (;;) {
        try {
            return await start();
        } catch (error) {
            if (!error || typeof error !== 'object' || !('code' in error) || error.code !== 'ZHUIXUN_BACKEND_BUSY') {
                throw error;
            }
            const { response } = await prompt({
                type: 'info',
                title: '追寻',
                message: '另一个追寻服务正在使用本地数据',
                detail: '请先等待当前任务完成。如果先启动了追寻 CLI，请在终端输入 /exit 退出。若单独启动了后端，请先停止该服务。\n\n点击「重试」打开桌面版，之后可重新启动 CLI 连接桌面版。',
                buttons: ['重试', '退出桌面版'],
                defaultId: 0,
                cancelId: 1,
                noLink: true
            });
            if (response !== 0) return undefined;
        }
    }
}
