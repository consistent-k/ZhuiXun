import { PlusOutlined, SearchOutlined, UploadOutlined } from '@ant-design/icons';
import { Alert, Button, Input, Segmented, Upload } from 'antd';
import { useMemo, useRef, useState } from 'react';

import { EmptyState, LoadFailure, LoadingState } from '@/components/ContentState';
import type { SkillListItem, SkillSource } from '@/types/skill';

import { filterSkills } from '../../skill-data';
import { SkillCard } from '../SkillCard';

import useStyles from './styles';

interface SkillPanelProps {
    skills: SkillListItem[];
    pending: ReadonlySet<string>;
    loading: boolean;
    failed: boolean;
    onRetry: () => void;
    onShowDetail?: (skill: SkillListItem) => void;
    onCreate?: () => void;
    onEdit?: (skill: SkillListItem) => void;
    onDelete?: (skill: SkillListItem) => void;
    onToggle?: (skill: SkillListItem) => void;
    onExport?: (skill: SkillListItem) => void;
    onUpload?: (file: File) => void;
}

type SourceFilter = 'all' | SkillSource;

const SOURCE_FILTERS: Array<{ id: SourceFilter; label: string }> = [
    { id: 'all', label: '全部' },
    { id: 'builtin', label: '共享技能' },
    { id: 'user', label: '用户技能' }
];

export function SkillPanel({
    skills,
    pending,
    loading,
    failed,
    onRetry,
    onShowDetail,
    onCreate,
    onEdit,
    onDelete,
    onToggle,
    onExport,
    onUpload
}: SkillPanelProps) {
    const { styles, cx } = useStyles();
    const content = useRef<HTMLDivElement>(null);
    const [searchText, setSearchText] = useState('');
    const [activeSource, setActiveSource] = useState<SourceFilter>('all');

    const filteredSkills = useMemo(
        () => filterSkills(skills, searchText, activeSource),
        [skills, searchText, activeSource]
    );
    const filtering = !!searchText.trim() || activeSource !== 'all';

    return (
        <div className={cx('skill-panel', styles.toString())}>
            <div className="skill-panel-toolbar">
                <div className="skill-panel-title">
                    <h2>我的技能</h2>
                    <span className="skill-panel-count" role="status">
                        {loading
                            ? '正在加载技能…'
                            : failed
                              ? '技能列表未更新'
                              : filtering
                                ? `匹配 ${filteredSkills.length} / ${skills.length} 个技能`
                                : `共 ${skills.length} 个技能`}
                    </span>
                </div>
                <div className="skill-panel-actions">
                    <Upload
                        accept=".md,.zip"
                        showUploadList={false}
                        beforeUpload={(file) => {
                            onUpload?.(file);
                            return false;
                        }}
                    >
                        <Button icon={<UploadOutlined />}>上传</Button>
                    </Upload>
                    <Button type="primary" icon={<PlusOutlined />} onClick={onCreate}>
                        新增
                    </Button>
                </div>
            </div>

            <div className="skill-panel-filters">
                <Input
                    className="skill-panel-search-input"
                    aria-label="搜索技能"
                    placeholder="搜索技能、ID、描述或工具"
                    allowClear
                    prefix={<SearchOutlined />}
                    value={searchText}
                    onChange={(e) => {
                        setSearchText(e.target.value);
                        content.current?.scrollTo(0, 0);
                    }}
                />
                <Segmented<SourceFilter>
                    aria-label="技能来源"
                    options={SOURCE_FILTERS.map(({ id, label }) => ({ value: id, label }))}
                    value={activeSource}
                    onChange={(value) => {
                        setActiveSource(value);
                        content.current?.scrollTo(0, 0);
                    }}
                />
            </div>

            <div className="skill-panel-content" ref={content}>
                {failed &&
                    (skills.length ? (
                        <Alert
                            type="warning"
                            showIcon
                            title="刷新失败，当前显示上次加载的技能"
                            action={
                                <Button size="small" loading={loading} onClick={onRetry}>
                                    重试
                                </Button>
                            }
                        />
                    ) : (
                        <LoadFailure title="技能列表加载失败" retry={onRetry} loading={loading} />
                    ))}
                {loading && !skills.length && !failed ? (
                    <LoadingState title="正在加载技能" />
                ) : filteredSkills.length > 0 ? (
                    <div className="skill-panel-grid">
                        {filteredSkills.map((skill) => (
                            <SkillCard
                                key={skill.id}
                                skill={skill}
                                toggling={pending.has(skill.id)}
                                toggleDisabled={loading || failed}
                                onShowDetail={onShowDetail}
                                onEdit={onEdit}
                                onDelete={onDelete}
                                onToggle={onToggle}
                                onExport={onExport}
                            />
                        ))}
                    </div>
                ) : (
                    !failed && (
                        <EmptyState
                            title={skills.length ? '没有匹配的技能' : '还没有技能'}
                            hint={skills.length ? undefined : '从技能广场安装，或自行添加技能。'}
                        >
                            {skills.length > 0 && (
                                <Button
                                    onClick={() => {
                                        setSearchText('');
                                        setActiveSource('all');
                                    }}
                                >
                                    清除筛选
                                </Button>
                            )}
                        </EmptyState>
                    )
                )}
            </div>
        </div>
    );
}
