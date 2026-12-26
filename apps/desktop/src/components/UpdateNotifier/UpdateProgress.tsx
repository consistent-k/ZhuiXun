import { Button, Progress } from 'antd';

import { cancelDownload } from '@/services/updater';
import { useUpdaterStore } from '@/stores';

const mb = (bytes: number) => (bytes / 1_000_000).toFixed(1);
export function UpdateProgress() {
    const progress = useUpdaterStore((s) => s.progress);
    if (!progress) return null;
    return (
        <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap', width: '100%' }}>
            <span>{progress.total > 0 && progress.transferred === progress.total ? '正在校验' : '正在下载'}</span>
            <Progress percent={progress.percent} size="small" style={{ flex: 1, minWidth: 120, maxWidth: 240 }} />
            {progress.cancellable && (
                <Button size="small" onClick={() => void cancelDownload()}>
                    取消下载
                </Button>
            )}
            <span className="app-update-panel-hint" style={{ width: '100%', fontSize: 12 }}>
                {progress.total > 0
                    ? `${mb(progress.transferred)} / ${mb(progress.total)} MB · 剩余 ${mb(Math.max(0, progress.total - progress.transferred))} MB`
                    : '正在连接…'}
                {progress.speed > 0 && progress.transferred < progress.total && ` · ${mb(progress.speed)} MB/s`}
            </span>
        </div>
    );
}
