import { AppstoreAddOutlined } from '@ant-design/icons';
import { useRequest } from 'ahooks';
import { App, Button, Tabs } from 'antd';
import { useState, useCallback } from 'react';
import { useNavigate, useSearchParams } from 'react-router';

import PageHeader from '@/components/PageHeader';
import { SUCCESS_CODE } from '@/constant/code';
import { usePendingKeys } from '@/hooks/usePendingKeys';
import { deleteSkillApi, fetchSkillsApi, getSkillExportUrl, toggleSkillApi, uploadSkillApi } from '@/services';
import type { SkillListItem } from '@/types/skill';

import { AgentPanel } from './components/AgentPanel';
import { ConnectorPanel } from './components/ConnectorPanel';
import { SkillDetailModal } from './components/SkillDetailModal';
import { SkillForm } from './components/SkillForm';
import { SkillPanel } from './components/SkillPanel';
import useStyles from './styles';

type TabKey = 'agents' | 'skills' | 'connectors';

export function SkillsPage() {
    const { styles, cx } = useStyles();
    const navigate = useNavigate();
    const { message } = App.useApp();
    const { pending, run } = usePendingKeys();
    const [params, setParams] = useSearchParams();
    const tab = params.get('tab');
    const activeTab: TabKey = tab === 'skills' || tab === 'connectors' ? tab : 'agents';
    const setActiveTab = (tab: TabKey) => setParams({ tab }, { replace: true });
    const [selectedSkill, setSelectedSkill] = useState<SkillListItem | null>(null);
    const [detailOpen, setDetailOpen] = useState(false);
    const [formOpen, setFormOpen] = useState(false);
    const [editingSkillId, setEditingSkillId] = useState<string | null>(null);

    // 挂载即拉技能列表；增删改后调用 refresh() 重拉
    const {
        data: skills = [],
        loading,
        error,
        refresh
    } = useRequest(
        async () => {
            const res = await fetchSkillsApi();
            // 请求失败不能当成空列表发布，否则会清掉已选详情和可用数据。
            if (res.code !== SUCCESS_CODE || !res.data) throw new Error('技能列表加载失败');
            return res.data;
        },
        {
            // 详情面板同步：选中项若已被删除则清空，否则刷新引用
            onSuccess: (list) => setSelectedSkill((prev) => (prev ? list.find((s) => s.id === prev.id) || null : null))
        }
    );

    const handleShowDetail = useCallback((skill: SkillListItem) => {
        setSelectedSkill(skill);
        setDetailOpen(true);
    }, []);

    const handleCreate = useCallback(() => {
        setEditingSkillId(null);
        setFormOpen(true);
    }, []);

    const handleEdit = useCallback((skill: SkillListItem) => {
        setEditingSkillId(skill.id);
        setFormOpen(true);
    }, []);

    const handleDelete = useCallback(
        async (skill: SkillListItem) => {
            const res = await deleteSkillApi(skill.id);
            if (res.code === SUCCESS_CODE) {
                message.success('技能已删除');
                refresh();
            }
        },
        [refresh, message]
    );

    const handleToggle = useCallback(
        (skill: SkillListItem) =>
            run(skill.id, async () => {
                const res = await toggleSkillApi(skill.id);
                if (res.code === SUCCESS_CODE) {
                    message.success(res.data?.disabled ? '已停用' : '已启用');
                    refresh();
                }
            }),
        [refresh, run, message]
    );

    const handleExport = useCallback((skill: SkillListItem) => {
        // 后端返回 Content-Disposition: attachment，浏览器据此下载
        const a = document.createElement('a');
        a.href = getSkillExportUrl(skill.id);
        a.download = `${skill.id}.zip`;
        document.body.appendChild(a);
        a.click();
        a.remove();
    }, []);

    const handleUpload = useCallback(
        async (file: File) => {
            const res = await uploadSkillApi(file);
            if (res.code === SUCCESS_CODE) {
                message.success('技能已导入');
                refresh();
            }
        },
        [refresh, message]
    );

    return (
        <div className={cx('skills-page', styles.toString())}>
            <Tabs
                className="skills-page-tabs"
                tabBarGutter={4}
                renderTabBar={(props, TabBar) => (
                    <PageHeader className="skills-page-header" gap={8}>
                        <TabBar {...props} />
                        {activeTab === 'skills' && (
                            <Button
                                className="skills-market-link"
                                type="text"
                                icon={<AppstoreAddOutlined />}
                                aria-label="技能广场"
                                title="技能广场"
                                onClick={() => navigate('/skill-market')}
                            >
                                <span className="skills-market-label">技能广场</span>
                            </Button>
                        )}
                    </PageHeader>
                )}
                classNames={{ body: 'skills-page-tab-body', content: 'skills-page-tab-content' }}
                activeKey={activeTab}
                destroyOnHidden
                onChange={(key) => setActiveTab(key as TabKey)}
                items={[
                    { label: '智能体', key: 'agents', children: <AgentPanel /> },
                    {
                        label: '技能',
                        key: 'skills',
                        children: (
                            <SkillPanel
                                skills={skills}
                                pending={pending}
                                loading={loading}
                                failed={!!error}
                                onRetry={refresh}
                                onShowDetail={handleShowDetail}
                                onCreate={handleCreate}
                                onEdit={handleEdit}
                                onDelete={handleDelete}
                                onToggle={handleToggle}
                                onExport={handleExport}
                                onUpload={handleUpload}
                            />
                        )
                    },
                    { label: '连接器', key: 'connectors', children: <ConnectorPanel /> }
                ]}
            />
            <SkillDetailModal
                skill={selectedSkill}
                toggling={!!selectedSkill && pending.has(selectedSkill.id)}
                toggleDisabled={loading || !!error}
                open={detailOpen}
                onClose={() => setDetailOpen(false)}
                onEdit={handleEdit}
                onDelete={handleDelete}
                onToggle={handleToggle}
                onExport={handleExport}
            />
            <SkillForm
                open={formOpen}
                editingSkillId={editingSkillId}
                onClose={() => setFormOpen(false)}
                onSubmitted={refresh}
            />
        </div>
    );
}

export default SkillsPage;
