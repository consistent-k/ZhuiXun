import { useRequest } from 'ahooks';
import { App, Button, Switch } from 'antd';

import { LoadFailure, LoadingState } from '@/components/ContentState';

export function DesktopPreferences() {
    const { message } = App.useApp();
    const api = window.zhuixun?.desktopPreferences;
    const { data, error, loading, refresh, mutate } = useRequest(async () => api?.read(), { ready: !!api });
    const { run, loading: saving } = useRequest(
        async (key: 'quickOpen' | 'login', value: boolean) => {
            if (!api) return;
            try {
                const next = await api.change(key, value);
                mutate(next);
                if (key === 'login' && next.login !== value) message.warning('系统未应用此设置，请检查登录项权限');
            } catch {
                message.error(
                    key === 'quickOpen'
                        ? '无法更改唤起快捷键，请检查快捷键冲突或本机权限'
                        : '无法更改开机启动，请检查系统设置'
                );
                refresh();
            }
        },
        { manual: true }
    );
    if (!api) return null;
    if (error) return <LoadFailure title="桌面设置读取失败" retry={refresh} loading={loading} />;
    if (!data) return <LoadingState />;
    return (
        <>
            <div className="settings-page-preference">
                <div className="settings-page-preference-label">全局唤起</div>
                <div className="desktop-preference-control">
                    <Switch
                        aria-label="全局唤起"
                        disabled={saving}
                        checked={data.enabled}
                        onChange={(v) => run('quickOpen', v)}
                    />
                    <span>{window.zhuixun?.platform === 'darwin' ? '⌘ ⇧ Space' : 'Ctrl + Shift + Space'}</span>
                    {data.enabled && !data.registered && (
                        <Button size="small" disabled={saving} onClick={() => run('quickOpen', true)}>
                            快捷键不可用，重试
                        </Button>
                    )}
                </div>
            </div>
            {data.loginSupported && (
                <div className="settings-page-preference">
                    <div className="settings-page-preference-label">开机启动</div>
                    <div className="desktop-preference-control">
                        <Switch
                            aria-label="开机启动"
                            disabled={saving}
                            checked={data.login}
                            onChange={(v) => run('login', v)}
                        />
                        登录系统后打开追寻
                    </div>
                </div>
            )}
        </>
    );
}
