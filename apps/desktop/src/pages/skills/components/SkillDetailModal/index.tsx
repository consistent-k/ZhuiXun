import { Button, Popconfirm, Switch, Tag, Typography } from 'antd';
import { CircleAlert, Download, Pencil, Trash2 } from 'lucide-react';

import Modal from '@/components/Modal';
import type { SkillListItem } from '@/types/skill';

import useStyles from './styles';

const { Paragraph } = Typography;

interface SkillDetailModalProps {
    skill: SkillListItem | null;
    open: boolean;
    onClose: () => void;
    onEdit?: (skill: SkillListItem) => void;
    onDelete?: (skill: SkillListItem) => void;
    toggling: boolean;
    toggleDisabled: boolean;
    onToggle?: (skill: SkillListItem) => void;
    onExport?: (skill: SkillListItem) => void;
}

export function SkillDetailModal({
    skill,
    open,
    onClose,
    onEdit,
    onDelete,
    toggling,
    toggleDisabled,
    onToggle,
    onExport
}: SkillDetailModalProps) {
    const { styles, cx } = useStyles();

    if (!skill) return null;

    return (
        <Modal
            className={cx('skill-detail-modal', styles.toString())}
            open={open}
            onCancel={onClose}
            title={skill.name}
            footer={
                <div className="skill-detail-modal-actions">
                    <Switch
                        aria-label="启用技能"
                        loading={toggling}
                        disabled={toggleDisabled}
                        checked={!skill.disabled}
                        onChange={() => onToggle?.(skill)}
                        checkedChildren="已启用"
                        unCheckedChildren="已停用"
                    />
                    <Button size="small" icon={<Download />} onClick={() => onExport?.(skill)}>
                        导出
                    </Button>
                    {skill.editable && (
                        <>
                            <Button
                                size="small"
                                icon={<Pencil />}
                                onClick={() => {
                                    onEdit?.(skill);
                                    onClose();
                                }}
                            >
                                编辑
                            </Button>
                            <Popconfirm
                                icon={<CircleAlert />}
                                title="删除该技能？"
                                description="删除后不可恢复"
                                okText="删除"
                                cancelText="取消"
                                okButtonProps={{ danger: true }}
                                onConfirm={() => {
                                    onDelete?.(skill);
                                    onClose();
                                }}
                            >
                                <Button size="small" danger icon={<Trash2 />}>
                                    删除
                                </Button>
                            </Popconfirm>
                        </>
                    )}
                </div>
            }
        >
            <Paragraph className="skill-detail-modal-description">{skill.description}</Paragraph>
            {(skill.sourceVersion || skill.sourceCanonical) && (
                <Paragraph>
                    安装来源 · {skill.sourceCanonical ?? 'SkillHub'}{' '}
                    {skill.sourceVersion && ' · ' + skill.sourceVersion}
                </Paragraph>
            )}
            {!!skill.serverDependencies?.length && (
                <div className="skill-detail-modal-section">
                    <div className="skill-detail-modal-section-title">声明的 MCP 连接</div>
                    {skill.serverDependencies.map((dep) => (
                        <div key={dep.name} style={{ overflowWrap: 'anywhere' }}>
                            {dep.name} · {dep.connected ? '已连接' : '未连接'}
                        </div>
                    ))}
                    {skill.serverDependencies.some((d) => !d.connected) && (
                        <Paragraph>
                            请在「连接器」检查服务名称和授权，重连后刷新技能列表。连接状态不代表工具已获授权。
                        </Paragraph>
                    )}
                </div>
            )}

            <div className="skill-detail-modal-section">
                <div className="skill-detail-modal-section-title">基本信息</div>
                <div className="skill-detail-modal-info-grid">
                    <div className="skill-detail-modal-info-row">
                        <span className="skill-detail-modal-info-label">技能 ID</span>
                        <span className="skill-detail-modal-info-value">{skill.id}</span>
                    </div>
                    <div className="skill-detail-modal-info-row">
                        <span className="skill-detail-modal-info-label">来源</span>
                        <span className="skill-detail-modal-info-value">
                            {skill.source === 'builtin' ? '共享技能' : '用户技能'}
                        </span>
                    </div>
                    <div className="skill-detail-modal-info-row">
                        <span className="skill-detail-modal-info-label">状态</span>
                        {skill.disabled ? <Tag color="default">已停用</Tag> : <Tag color="green">已启用</Tag>}
                    </div>
                </div>
            </div>

            {skill.tools && skill.tools.length > 0 && (
                <div className="skill-detail-modal-section">
                    <div className="skill-detail-modal-section-title">工具能力（{skill.tools.length}）</div>
                    <div className="skill-detail-modal-tool-list">
                        {skill.tools.map((tool) => (
                            <div key={tool.name} className="skill-detail-modal-tool-item">
                                <div className="skill-detail-modal-tool-name">{tool.name}</div>
                                <div className="skill-detail-modal-tool-description">{tool.description}</div>
                            </div>
                        ))}
                    </div>
                </div>
            )}
        </Modal>
    );
}
