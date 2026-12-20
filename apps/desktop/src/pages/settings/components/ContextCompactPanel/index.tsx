import { SaveOutlined } from '@ant-design/icons';
import { Button, Slider, Switch } from 'antd';
import { useState } from 'react';

import { LoadFailure, LoadingState } from '@/components/ContentState';

import { useAppPreferences } from '../useAppPreferences';

import useStyles from './styles';

const THRESHOLD_MIN = 50;
const THRESHOLD_MAX = 95;

export function ContextCompactPanel() {
    const { styles, cx } = useStyles();
    const { data, error, loading, refresh, save, saving, pending } = useAppPreferences();
    const [draft, setThreshold] = useState<number>();
    const toggling = pending?.autoCompactEnabled !== undefined;
    if (error) return <LoadFailure title="上下文压缩设置加载失败" retry={refresh} loading={loading} />;
    if (!data) return <LoadingState />;
    const enabled = data.autoCompactEnabled;
    const threshold = draft ?? data.autoCompactThreshold;
    const handleToggle = (checked: boolean) =>
        save({ autoCompactEnabled: checked }, checked ? '已开启自动压缩' : '已关闭自动压缩');
    const handleSave = () => save({ autoCompactThreshold: threshold }, '压缩阈值已保存', () => setThreshold(undefined));

    return (
        <div className={cx('context-compact-panel', styles.toString())}>
            <div className="context-compact-panel-row">
                <div>
                    <div className="context-compact-panel-title">自动压缩上下文</div>
                    <div className="context-compact-panel-hint">
                        对话接近上下文上限时，自动将早期消息整理为摘要。 完整历史仍保留在会话记录与界面中。
                    </div>
                </div>
                <Switch
                    loading={toggling}
                    aria-label="自动压缩上下文"
                    disabled={saving}
                    checked={enabled}
                    onChange={handleToggle}
                />
            </div>

            <div className="context-compact-panel-field">
                <div className="context-compact-panel-field-label">
                    <span>触发阈值</span>
                    <span className="context-compact-panel-value">{threshold}%</span>
                </div>
                <div className="context-compact-panel-hint">
                    阈值按扣除输出预留后的可用空间计算。数值越低，越早压缩。 未设置上下文窗口时按 200,000 个 token
                    估算，可在「模型配置」中调整。
                </div>
                <Slider
                    aria-label="触发阈值"
                    className="context-compact-panel-slider"
                    min={THRESHOLD_MIN}
                    max={THRESHOLD_MAX}
                    step={1}
                    value={threshold}
                    disabled={!enabled || saving}
                    onChange={setThreshold}
                    tooltip={{ formatter: (v) => `${v}%` }}
                />
            </div>

            <Button
                type="primary"
                icon={<SaveOutlined />}
                loading={saving && !toggling}
                disabled={saving || !enabled || threshold === data.autoCompactThreshold}
                onClick={handleSave}
                className="context-compact-panel-save"
            >
                保存阈值
            </Button>
        </div>
    );
}

export default ContextCompactPanel;
