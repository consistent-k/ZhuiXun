import { App, Button } from 'antd';
import { useEffect } from 'react';

import {
    downloadUpdate,
    getAppVersion,
    isUpdaterSupported,
    openInstaller,
    openReleasePage,
    quitAndInstall,
    subscribeUpdaterEvents
} from '@/services/updater';
import { useUpdaterStore } from '@/stores';

import { UpdateProgress } from './UpdateProgress';

/**
 * 全局更新提示：挂在 <App/> 上下文内，订阅主进程推送的更新事件，写入 store 并弹可操作通知。
 * - win：新版可用 → 提示下载 → 下载完成 → 提示重启安装。
 * - mac：新版可用 → 下载校验后提示打开 DMG 手动安装。
 * - 自动检查失败仅写入设置页，用户主动下载的失败则明确提示。
 */
export function UpdateNotifier() {
    const { notification } = App.useApp();
    const applyEvent = useUpdaterStore((s) => s.applyEvent);
    const setCurrentVersion = useUpdaterStore((s) => s.setCurrentVersion);

    useEffect(() => {
        if (!isUpdaterSupported()) return;
        void getAppVersion().then((v) => {
            if (v) setCurrentVersion(v);
        });

        return subscribeUpdaterEvents((payload) => {
            const previous = useUpdaterStore.getState().status;
            applyEvent(payload);
            // 同一个通知只保留当前渠道可执行的操作。
            const key = 'app-update';
            if (payload.type === 'progress') {
                // 通知内容订阅 store，不随每个进度事件重开，用户可关闭后转到设置查看。
                if (previous !== 'downloading')
                    notification.open({ key, title: '下载更新', description: <UpdateProgress />, duration: 0 });
                return;
            }
            if (payload.type === 'error' && (previous === 'downloading' || previous === 'downloaded')) {
                notification.error({ key, title: '更新失败', description: payload.message });
                return;
            }
            if (payload.type === 'available' && payload.cancelled) {
                notification.info({
                    key,
                    title: '下载已取消',
                    duration: 0,
                    actions: (
                        <Button size="small" onClick={() => void downloadUpdate()}>
                            重新下载
                        </Button>
                    )
                });
                return;
            }
            if (payload.type !== 'available' && payload.type !== 'downloaded') {
                notification.destroy(key);
                return;
            }
            if (payload.type === 'available') {
                notification.open({
                    key,
                    title: `发现新版本 v${payload.version}`,
                    description: payload.canAutoInstall
                        ? '新版本已就绪，可直接下载更新。'
                        : payload.canDownload
                          ? '可在「关于与更新」查看下载进度，下载后打开安装包手动安装。'
                          : '请前往下载页手动安装新版本。',
                    duration: 0,
                    actions: (
                        <Button
                            type="primary"
                            size="small"
                            onClick={() => {
                                if (payload.canDownload) void downloadUpdate();
                                else {
                                    notification.destroy(key);
                                    void openReleasePage(payload.releaseUrl);
                                }
                            }}
                        >
                            {payload.canDownload ? '下载更新' : '前往下载'}
                        </Button>
                    )
                });
            }

            if (payload.type === 'downloaded') {
                notification.success({
                    key,
                    title: `v${payload.version} 已下载完成`,
                    description: payload.canAutoInstall ? '重启应用以完成安装。' : '安装包已校验并保存在下载目录。',
                    duration: 0,
                    actions: (
                        <>
                            {!payload.canAutoInstall && (
                                <Button type="text" size="small" onClick={() => notification.destroy(key)}>
                                    稍后安装
                                </Button>
                            )}
                            <Button
                                type="primary"
                                size="small"
                                onClick={() => {
                                    notification.destroy(key);
                                    void (payload.canAutoInstall ? quitAndInstall() : openInstaller());
                                }}
                            >
                                {payload.canAutoInstall ? '重启并安装' : '打开安装包'}
                            </Button>
                        </>
                    )
                });
            }
        });
    }, [applyEvent, setCurrentVersion, notification]);

    return null;
}

export default UpdateNotifier;
