import { useRequest } from 'ahooks';
import { App, Button, Switch } from 'antd';
import { useState } from 'react';

import { LoadFailure, LoadingState } from '@/components/ContentState';
import { MemoryList } from '@/components/MemoryItems';
import { SUCCESS_CODE } from '@/constant/code';
import { fetchMemoryApi, patchMemoryApi, triggerMemoryDreamApi } from '@/services';

import useStyles from './styles';

export function MemoryPanel() {
    const { styles, cx } = useStyles();
    const { message } = App.useApp();
    const [dreaming, setDreaming] = useState(false);
    // 开关和条目来自同一份总览。读取失败时不能把默认值当成用户已经开启的设置。
    const { data, error, refresh, loading, mutate } = useRequest(async () => {
        const res = await fetchMemoryApi({ scope: 'global' });
        if (res.code !== SUCCESS_CODE || !res.data || res.data.scope !== 'global') throw new Error('记忆加载失败');
        return res.data;
    });
    const { run: toggle, loading: saving } = useRequest(
        async (field: 'enabled' | 'autoExtract' | 'autoDream', checked: boolean) => {
            const res = await patchMemoryApi({ [field]: checked });
            if (res.code !== SUCCESS_CODE || !res.data) return;
            mutate(res.data);
            if (field === 'enabled') message.success(res.data.enabled ? '记忆已开启' : '记忆已关闭');
        },
        { manual: true }
    );
    if (error) return <LoadFailure title="记忆加载失败" retry={refresh} loading={loading} />;
    if (!data) return <LoadingState />;
    const { enabled, autoExtract, autoDream } = data;
    const busy = saving || loading || dreaming;

    const handleDream = async () => {
        setDreaming(true);
        try {
            const res = await triggerMemoryDreamApi();
            if (res.code === SUCCESS_CODE) message.success('已触发整理，稍后刷新查看');
        } finally {
            setDreaming(false);
        }
    };

    return (
        <div className={cx('memory-panel', styles.toString())}>
            <div className="memory-panel-row">
                <div>
                    <div className="memory-panel-title">开启记忆</div>
                    <div className="memory-panel-hint">开启后，相关记忆会在每轮对话中按需提供给智能体。</div>
                </div>
                <Switch
                    aria-label="开启记忆"
                    checked={enabled}
                    disabled={busy}
                    onChange={(v) => toggle('enabled', v)}
                />
            </div>
            <div className="memory-panel-hint memory-panel-hint--block">
                这里管理「全局画像」记忆；项目专属记忆请到对应项目的设置页管理。请勿存放敏感个人隐私信息。
            </div>

            <div className="memory-panel-autorow">
                <span className="memory-panel-auto-item">
                    <Switch
                        size="small"
                        checked={autoExtract}
                        disabled={!enabled || busy}
                        aria-label="自动沉淀"
                        onChange={(v) => toggle('autoExtract', v)}
                    />
                    自动沉淀（每轮对话后）
                </span>
                <span className="memory-panel-auto-item">
                    <Switch
                        size="small"
                        checked={autoDream}
                        disabled={!enabled || busy}
                        aria-label="自动整理"
                        onChange={(v) => toggle('autoDream', v)}
                    />
                    自动整理（周期去重）
                </span>
                <Button size="small" loading={dreaming} disabled={!enabled || busy} onClick={handleDream}>
                    立即整理
                </Button>
            </div>

            <div className="memory-panel-items">
                <MemoryList scope="global" items={data.items} refresh={refresh} loading={loading || saving} />
            </div>
        </div>
    );
}

export default MemoryPanel;
