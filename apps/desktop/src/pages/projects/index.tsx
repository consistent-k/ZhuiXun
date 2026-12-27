import { useRequest } from 'ahooks';
import { App, Button, Card, Input, Select, Space, Switch, Tag } from 'antd';
import { Check, Search, ChevronLeft, CircleX, FolderOpen, Plus, Save, Trash2 } from 'lucide-react';
import { useEffect, useState } from 'react';
import { useBlocker, useNavigate, useParams } from 'react-router';

import { EmptyState, LoadFailure, LoadingState } from '@/components/ContentState';
import MemoryItems from '@/components/MemoryItems';
import PageHeader, { PageTitle } from '@/components/PageHeader';
import { SUCCESS_CODE } from '@/constant/code';
import { fetchProjectApi, fetchSkillsApi, validateProjectPathApi } from '@/services';
import { useProjectStore } from '@/stores';
import { spacing } from '@/theme/tokens';
import type { ProjectRoot } from '@/types/project';

import { DirectoryPickerModal } from './components/DirectoryPickerModal';
import useStyles from './styles';

const { TextArea } = Input;

const ProjectSettingsPage = () => {
    const { styles, cx } = useStyles();
    const navigate = useNavigate();
    const { projectId } = useParams();
    const { message, modal } = App.useApp();

    const [name, setName] = useState('');
    const [instructions, setInstructions] = useState('');
    const [defaultSkillId, setDefaultSkillId] = useState<string | undefined>();
    const [skillPreset, setSkillPreset] = useState<string[]>([]);
    // 工作目录集合（primary=会话 shell cwd，其余为附加根）
    const [roots, setRoots] = useState<ProjectRoot[]>([]);
    // 是否信任（信任后其根范围内安全命令/写入自动放行）；独立于表单保存，经确认后即时写穿
    const [trusted, setTrusted] = useState(false);
    const [pickerOpen, setPickerOpen] = useState(false);
    const [saving, setSaving] = useState(false);
    const [savedSnapshot, setSavedSnapshot] = useState('');
    const snapshot = JSON.stringify({ name, instructions, defaultSkillId, skillPreset, roots });

    // 项目详情：projectId 变化时重拉，回填表单
    const {
        data: project,
        loading: projectLoading,
        error: projectError,
        refresh
    } = useRequest(
        async () => {
            if (!projectId) return null;
            const res = await fetchProjectApi(projectId);
            return res.code === SUCCESS_CODE ? res.data : null;
        },
        {
            refreshDeps: [projectId],
            ready: !!projectId,
            onSuccess: (data) => {
                if (!data) return;
                setName(data.name);
                setInstructions(data.instructions ?? '');
                setDefaultSkillId(data.defaultSkillId);
                setSkillPreset(data.skillPreset ?? []);
                setRoots(data.roots ?? []);
                setTrusted(!!data.trusted);
                setSavedSnapshot(
                    JSON.stringify({
                        name: data.name,
                        instructions: data.instructions ?? '',
                        defaultSkillId: data.defaultSkillId,
                        skillPreset: data.skillPreset ?? [],
                        roots: data.roots ?? []
                    })
                );
            }
        }
    );

    // 项目切换失败时，旧表单不能作为新项目的可保存内容。
    const ready = !!project && !projectLoading && !projectError && project.id === projectId;
    const dirty = ready && snapshot !== savedSnapshot;
    const blocker = useBlocker(dirty);
    // 页面导航给出明确的保留选择；关闭窗口也使用浏览器原生未保存保护。
    useEffect(() => {
        if (blocker.state !== 'blocked') return;
        const dialog = modal.confirm({
            title: '项目修改尚未保存',
            content: '离开后，本次未保存的修改会丢失。',
            okText: '放弃修改并离开',
            cancelText: '继续编辑',
            okButtonProps: { danger: true },
            onOk: () => blocker.proceed(),
            onCancel: () => blocker.reset()
        });
        return () => dialog.destroy();
    }, [blocker, modal]);
    useEffect(() => {
        if (!dirty) return;
        const protect = (event: BeforeUnloadEvent) => {
            event.preventDefault();
            event.returnValue = '';
        };
        window.addEventListener('beforeunload', protect);
        return () => window.removeEventListener('beforeunload', protect);
    }, [dirty]);

    // 技能列表：用于默认技能 / 技能集选择
    const { data: skills = [] } = useRequest(async () => {
        const res = await fetchSkillsApi();
        return res.code === SUCCESS_CODE && res.data ? res.data : [];
    });

    const skillOptions = skills.filter((s) => !s.disabled).map((s) => ({ label: s.name, value: s.id }));

    // 规范化：保证有且仅一个 primary（无显式则第一个为主）
    const withOnePrimary = (list: ProjectRoot[]): ProjectRoot[] => {
        if (list.length === 0) return [];
        const found = list.findIndex((r) => r.primary);
        const idx = found >= 0 ? found : 0;
        return list.map((r, i) => ({ path: r.path, primary: i === idx }));
    };

    // 从后端目录浏览器选完目录：校验后加入 roots（去重，首个自动为主根）
    const handlePickDir = async (picked: string) => {
        setPickerOpen(false);
        const path = picked.trim();
        if (!path) return;
        if (roots.some((r) => r.path === path)) {
            message.info('该目录已在列表中');
            return;
        }
        const res = await validateProjectPathApi(path);
        if (!(res.code === SUCCESS_CODE && res.data?.ok)) {
            message.error(`目录无效：${res.data?.reason ?? '不可访问'}`);
            return;
        }
        setRoots((prev) => withOnePrimary([...prev, { path, primary: prev.length === 0 }]));
    };

    const removeRoot = (path: string) => setRoots((prev) => withOnePrimary(prev.filter((r) => r.path !== path)));
    const setPrimaryRoot = (path: string) =>
        setRoots((prev) => prev.map((r) => ({ path: r.path, primary: r.path === path })));

    // 信任开关：开启需二次确认（说明自动放行范围与风险），关闭直接写穿
    const handleTrustChange = (next: boolean) => {
        if (!projectId) return;
        const apply = async () => {
            if (!(await useProjectStore.getState().trustProject(projectId, next))) return;
            setTrusted(next);
            message.success(next ? '已信任该项目目录' : '已取消信任');
        };
        if (next) {
            modal.confirm({
                title: '信任此项目目录？',
                content:
                    '信任后，在该项目对话中，落在其任一工作目录范围内的「安全命令」与文件写入将自动放行、不再逐条确认；复合/危险命令、目录外操作仍会确认。请仅对你信任的本地目录开启。',
                okText: '信任并开启',
                cancelText: '取消',
                centered: true,
                okButtonProps: { danger: true },
                onOk: apply
            });
        } else {
            void apply();
        }
    };

    const handleSave = async () => {
        if (!projectId || !ready) return;
        if (!name.trim()) {
            message.warning('请输入项目名称');
            return;
        }
        setSaving(true);
        try {
            const saved = await useProjectStore.getState().updateProject(projectId, {
                name: name.trim(),
                instructions,
                defaultSkillId,
                skillPreset,
                roots
            });
            if (saved) {
                setSavedSnapshot(snapshot);
                message.success('项目已保存');
            }
        } finally {
            setSaving(false);
        }
    };

    if (!projectId) {
        return (
            <div className={cx('project-settings', styles.toString())}>
                <EmptyState title="未指定项目" />
            </div>
        );
    }

    return (
        <div className={cx('project-settings', styles.toString())}>
            <PageHeader gap={spacing.md}>
                <Button type="text" icon={<ChevronLeft />} onClick={() => navigate(-1)}>
                    返回
                </Button>
                <PageTitle className="project-settings-title">
                    {ready ? `项目设置 · ${project.name}` : '项目设置'}
                </PageTitle>
                <Button type="primary" icon={<Save />} loading={saving} disabled={!ready} onClick={handleSave}>
                    保存
                </Button>
            </PageHeader>

            <div className="project-settings-scroll">
                {projectLoading ? (
                    <LoadingState title="正在加载项目设置" />
                ) : !ready ? (
                    <LoadFailure title="项目设置加载失败" retry={refresh} />
                ) : (
                    <div className="project-settings-body">
                        <Card title="基本信息" size="small">
                            <div className="project-field">
                                <label>项目名称</label>
                                <Input value={name} onChange={(e) => setName(e.target.value)} placeholder="项目名称" />
                            </div>
                        </Card>

                        <Card
                            title="项目指令"
                            size="small"
                            extra={<span className="project-hint">该项目内所有会话都会带上这段设定</span>}
                        >
                            <TextArea
                                value={instructions}
                                onChange={(e) => setInstructions(e.target.value)}
                                rows={8}
                                placeholder="如：优先引用项目文档，按要点输出，并标注待确认事项"
                            />
                        </Card>

                        <Card title="默认能力" size="small">
                            <div className="project-field">
                                <label>新会话默认技能</label>
                                <Select
                                    allowClear={{ clearIcon: <CircleX /> }}
                                    value={defaultSkillId}
                                    onChange={setDefaultSkillId}
                                    options={skillOptions}
                                    placeholder="不指定（自动路由）"
                                    style={{ width: '100%' }}
                                />
                            </div>
                            <div className="project-field">
                                <label>技能集（限定路由模式可用技能，为空则不限定）</label>
                                <Select
                                    mode="multiple"
                                    menuItemSelectedIcon={<Check />}
                                    showSearch={{ searchIcon: <Search /> }}
                                    allowClear={{ clearIcon: <CircleX /> }}
                                    value={skillPreset}
                                    onChange={setSkillPreset}
                                    options={skillOptions}
                                    placeholder="不限定"
                                    style={{ width: '100%' }}
                                />
                            </div>
                        </Card>

                        <Card
                            title="工作目录"
                            size="small"
                            extra={
                                <Button size="small" icon={<Plus />} onClick={() => setPickerOpen(true)}>
                                    添加目录
                                </Button>
                            }
                        >
                            {roots.length === 0 ? (
                                <div className="project-hint">
                                    未添加目录时使用独立的临时工作区。添加本地目录后，智能体可在这些目录中工作；第一个目录自动作为主目录。
                                </div>
                            ) : (
                                <Space orientation="vertical" size={8} style={{ width: '100%' }}>
                                    {roots.map((r) => (
                                        <div key={r.path} style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                                            <FolderOpen />
                                            <span
                                                style={{
                                                    flex: 1,
                                                    overflow: 'hidden',
                                                    textOverflow: 'ellipsis',
                                                    whiteSpace: 'nowrap'
                                                }}
                                                title={r.path}
                                            >
                                                {r.path}
                                            </span>
                                            {r.primary ? (
                                                <Tag color="blue">主目录</Tag>
                                            ) : (
                                                <Button type="link" size="small" onClick={() => setPrimaryRoot(r.path)}>
                                                    设为主目录
                                                </Button>
                                            )}
                                            <Button
                                                type="text"
                                                size="small"
                                                danger
                                                icon={<Trash2 />}
                                                aria-label={`移除目录 ${r.path}`}
                                                onClick={() => removeRoot(r.path)}
                                            />
                                        </div>
                                    ))}
                                </Space>
                            )}

                            <div
                                style={{
                                    display: 'flex',
                                    alignItems: 'center',
                                    justifyContent: 'space-between',
                                    gap: spacing.md,
                                    marginTop: spacing.md
                                }}
                            >
                                <div>
                                    <div style={{ fontWeight: 500 }}>信任此项目目录</div>
                                    <div className="project-hint">
                                        开启后，此项目对话中落在上述目录范围内的安全命令与文件写入自动放行（复合/危险命令、目录外仍确认）。仅对你信任的本地目录开启。
                                    </div>
                                </div>
                                <Switch checked={trusted} disabled={roots.length === 0} onChange={handleTrustChange} />
                            </div>
                        </Card>

                        <Card
                            title="项目记忆"
                            size="small"
                            extra={<span className="project-hint">仅本项目可见的长期记忆，按需提供给智能体</span>}
                        >
                            <MemoryItems scope="project" projectId={projectId} />
                        </Card>
                    </div>
                )}
            </div>

            <DirectoryPickerModal
                open={pickerOpen}
                initialPath={roots.find((r) => r.primary)?.path ?? roots[0]?.path}
                onSelect={handlePickDir}
                onClose={() => setPickerOpen(false)}
            />
        </div>
    );
};

export default ProjectSettingsPage;
