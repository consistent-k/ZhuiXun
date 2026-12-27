import { Button, Popconfirm, Switch } from 'antd';
import { CircleAlert, Download, Pencil, Trash2 } from 'lucide-react';
import type { MouseEvent } from 'react';

import type { SkillListItem } from '@/types/skill';

import useStyles from './styles';

interface SkillCardProps {
    skill: SkillListItem;
    onShowDetail?: (skill: SkillListItem) => void;
    onEdit?: (skill: SkillListItem) => void;
    onDelete?: (skill: SkillListItem) => void;
    toggling: boolean;
    toggleDisabled: boolean;
    onToggle?: (skill: SkillListItem) => void;
    onExport?: (skill: SkillListItem) => void;
}

export function SkillCard({
    skill,
    onShowDetail,
    onEdit,
    onDelete,
    toggling,
    toggleDisabled,
    onToggle,
    onExport
}: SkillCardProps) {
    const { styles, cx } = useStyles();

    // 阻止操作控件冒泡触发卡片的「查看详情」
    const stop = (e: MouseEvent) => e.stopPropagation();

    return (
        <div
            className={cx('skill-card', styles.toString(), skill.disabled && 'disabled')}
            onClick={() => onShowDetail?.(skill)}
        >
            <div className="skill-card-header">
                <button
                    type="button"
                    className="skill-card-name"
                    title={skill.name}
                    onClick={(event) => {
                        stop(event);
                        onShowDetail?.(skill);
                    }}
                >
                    {skill.name}
                </button>
                <span className="skill-card-switch" onClick={stop}>
                    <Switch
                        size="small"
                        aria-label={`启用 ${skill.name}`}
                        loading={toggling}
                        disabled={toggleDisabled}
                        checked={!skill.disabled}
                        onChange={() => onToggle?.(skill)}
                        checkedChildren="启用"
                        unCheckedChildren="停用"
                    />
                </span>
            </div>

            <span className="skill-card-description">{skill.description}</span>

            <div className="skill-card-footer">
                <div className="skill-card-meta">
                    <span>{skill.source === 'builtin' ? '共享技能' : '用户技能'}</span>
                    {skill.tools.length > 0 && <span>· {skill.tools.length} 个工具</span>}
                </div>
                <div className="skill-card-actions" onClick={stop}>
                    <Button
                        type="text"
                        size="small"
                        icon={<Download />}
                        title="导出为 zip"
                        onClick={() => onExport?.(skill)}
                    />
                    {skill.editable && (
                        <>
                            <Button
                                type="text"
                                size="small"
                                icon={<Pencil />}
                                title="编辑"
                                onClick={() => onEdit?.(skill)}
                            />
                            <Popconfirm
                                icon={<CircleAlert />}
                                title="删除该技能？"
                                description="删除后不可恢复"
                                okText="删除"
                                cancelText="取消"
                                okButtonProps={{ danger: true }}
                                onConfirm={() => onDelete?.(skill)}
                            >
                                <Button type="text" size="small" danger icon={<Trash2 />} title="删除" />
                            </Popconfirm>
                        </>
                    )}
                </div>
            </div>
        </div>
    );
}
