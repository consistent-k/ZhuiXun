/**
 * 后端配置的只读镜像协调器。保存结果使旧读取失效；并发读取仅发布最后发起的一次。
 * 已复现启动 GET 晚于保存完成时覆盖新配置，因此版本属于读取发布权，而非服务端数据版本。
 * hydrate 始终共享首次 promise（包括失败）；恢复由显式 refresh 发起，不隐式重试。
 */
export function createConfigMirror<T extends object>(read: () => Promise<T | undefined>, publish: (data: T) => void) {
    let revision = 0;
    let initial: Promise<void> | undefined;
    const refresh = async () => {
        const started = ++revision;
        const data = await read();
        if (started === revision && data !== undefined) publish(data);
    };
    return {
        hydrate: () => (initial ??= refresh()),
        refresh,
        apply: (data: T) => {
            revision++;
            publish(data);
        }
    };
}
