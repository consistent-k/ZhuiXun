import {
    ClockCircleOutlined,
    DeleteOutlined,
    EditOutlined,
    HistoryOutlined,
    PlayCircleOutlined
} from '@ant-design/icons';
import { Button, Popconfirm, Spin, Switch, Tag, Tooltip } from 'antd';

import type { AutomationView } from '@/types/automation';
import dayjs from '@/utils/dayjs';

import { describeSchedule, dispatchTag, lifecycleTag } from '../helpers';

interface AutomationTableProps {
    data: AutomationView[];
    pending: ReadonlySet<string>;
    loading: boolean;
    onToggle: (row: AutomationView, enabled: boolean) => void;
    onRun: (row: AutomationView) => void;
    onEdit: (row: AutomationView) => void;
    onDelete: (row: AutomationView) => void;
    onHistory: (row: AutomationView) => void;
}

export default function AutomationTable({
    data,
    pending,
    loading,
    onToggle,
    onRun,
    onEdit,
    onDelete,
    onHistory
}: AutomationTableProps) {
    return (
        <Spin spinning={loading}>
            <ul className="automation-list" aria-label="自动化任务">
                {data.map((row) => {
                    const partial =
                        !!row.lastError && (row.lastDelivery === 'fallback' || row.lastDelivery === 'system');
                    const life =
                        partial && row.lifecycleStatus === 'failed'
                            ? { color: 'warning', text: '部分送达' }
                            : lifecycleTag(row.lifecycleStatus);
                    const time =
                        row.schedule.kind === 'daily' || row.schedule.kind === 'weekly'
                            ? row.schedule.time
                            : row.nextRunAt
                              ? dayjs(row.nextRunAt).format('HH:mm')
                              : row.lastRunAt
                                ? dayjs(row.lastRunAt).format('HH:mm')
                                : '计划时间';
                    const title = row.title.replaceAll('{{time}}', time);
                    const prompt = row.prompt.replaceAll('{{time}}', time);
                    const dispatch = dispatchTag(row.dispatchStatus);
                    return (
                        <li className="automation-row" key={row.id}>
                            <div className="automation-info">
                                <div className="automation-title">
                                    <h3>{title}</h3>
                                    {row.reminder && row.reminder !== 'off' && (
                                        <Tag>
                                            {row.reminder === 'chat'
                                                ? '会话提醒'
                                                : row.reminder === 'system'
                                                  ? '系统提醒'
                                                  : '系统和会话提醒'}
                                        </Tag>
                                    )}
                                    {/* active 仅表示生命周期未结束，关闭开关后仍可为 active，不能据此显示生效中。 */}
                                    {row.lifecycleStatus === 'active' ? (
                                        <span className={row.enabled ? 'is-enabled' : undefined}>
                                            {row.enabled ? '已启用' : '已停用'}
                                        </span>
                                    ) : (
                                        <Tag color={life.color}>{life.text}</Tag>
                                    )}
                                    {dispatch && <Tag color={dispatch.color}>{dispatch.text}</Tag>}
                                </div>
                                <div className="automation-prompt" title={prompt}>
                                    {prompt}
                                </div>
                                {row.lastError && (
                                    <div className="automation-last-error">
                                        {partial ? '上次部分送达' : '上次失败'}：{row.lastError}
                                    </div>
                                )}
                            </div>
                            <div className="automation-schedule">
                                <div>
                                    <ClockCircleOutlined aria-hidden /> {describeSchedule(row.schedule)}
                                </div>
                                <span>
                                    {row.nextRunAt
                                        ? '下次运行 ' + dayjs(row.nextRunAt).format('YYYY-MM-DD HH:mm')
                                        : '暂无下次运行时间'}
                                </span>
                            </div>
                            <div className="automation-actions">
                                <Switch
                                    aria-label={`启用任务 ${title}`}
                                    disabled={pending.has(row.id)}
                                    checked={row.enabled}
                                    onChange={(next) => onToggle(row, next)}
                                />
                                <Tooltip title="立即运行一次">
                                    <Button
                                        type="text"
                                        aria-label={`立即运行 ${title}`}
                                        icon={<PlayCircleOutlined />}
                                        disabled={!row.enabled || row.dispatchStatus !== 'idle' || pending.has(row.id)}
                                        onClick={() => onRun(row)}
                                    />
                                </Tooltip>
                                <Tooltip title="运行历史">
                                    <Button
                                        type="text"
                                        aria-label={`查看运行历史 ${title}`}
                                        icon={<HistoryOutlined />}
                                        onClick={() => onHistory(row)}
                                    />
                                </Tooltip>
                                <Tooltip title="编辑">
                                    <Button
                                        type="text"
                                        aria-label={`编辑 ${title}`}
                                        icon={<EditOutlined />}
                                        onClick={() => onEdit(row)}
                                    />
                                </Tooltip>
                                <Popconfirm
                                    title="删除任务"
                                    description="删除后该任务及其调度将被移除，不可撤销。"
                                    okText="删除"
                                    cancelText="取消"
                                    okButtonProps={{ danger: true }}
                                    onConfirm={() => onDelete(row)}
                                >
                                    <Button
                                        type="text"
                                        danger
                                        icon={<DeleteOutlined />}
                                        aria-label={`删除 ${title}`}
                                        title="删除"
                                    />
                                </Popconfirm>
                            </div>
                        </li>
                    );
                })}
            </ul>
        </Spin>
    );
}
