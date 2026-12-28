import type { AgentProfile } from '@zhuixun/shared';
import { useRequest } from 'ahooks';
import { Button, Tag } from 'antd';
import { Bot, Pencil, Plus } from 'lucide-react';
import { useState } from 'react';

import { EmptyState, LoadFailure, LoadingState } from '@/components/ContentState';
import { SUCCESS_CODE } from '@/constant/code';
import { fetchAgents } from '@/services/delegation';

import { Editor } from './Editor';
import useStyles from './styles';

const accessLabels = {
    text: '仅文本对话',
    read: '只读工具',
    research: '联网调研',
    execute: '受控执行'
};
const blank: AgentProfile = {
    id: '',
    name: '',
    instructions: '',
    enabled: true,
    access: 'text',
    automation: false,
    maxSteps: 15,
    maxTokens: 50000
};
export function AgentPanel() {
    const { styles, cx } = useStyles();
    const [editing, edit] = useState<AgentProfile>();
    const { data, loading, error, refresh } = useRequest(async () => {
        const r = await fetchAgents();
        if (r.code !== SUCCESS_CODE || !r.data) throw Error();
        return r.data;
    });
    return (
        <section className={cx('agents', styles.toString())}>
            <header>
                <h2>我的智能体</h2>
                <Button type="primary" icon={<Plus />} onClick={() => edit(blank)}>
                    新建智能体
                </Button>
            </header>
            {error ? (
                <LoadFailure title="智能体加载失败" retry={refresh} />
            ) : !data && loading ? (
                <LoadingState />
            ) : !data?.length ? (
                <EmptyState
                    icon={<Bot />}
                    title="还没有自定义智能体"
                    hint="把常用的职责、模型和工具权限保存下来，方便主助手按需调用。"
                />
            ) : (
                <div className="agent-grid">
                    {data.map((agent) => (
                        <article key={agent.id} className="agent-card">
                            <div className="agent-head">
                                <span className="agent-icon">
                                    <Bot />
                                </span>
                                <span className="agent-name" title={agent.name}>
                                    {agent.name}
                                </span>
                                {!agent.enabled && <Tag>已停用</Tag>}
                                <Button
                                    type="text"
                                    size="small"
                                    aria-label={'编辑' + agent.name}
                                    icon={<Pencil />}
                                    onClick={() => edit(agent)}
                                />
                            </div>
                            <div className="agent-desc">{agent.instructions}</div>
                            <div className="agent-foot agent-note">
                                <span className="agent-model" title={agent.model}>
                                    {agent.model || '跟随主模型'}
                                </span>
                                {agent.automation && <span>定时可用 · </span>}
                                {accessLabels[agent.access]}
                            </div>
                        </article>
                    ))}
                </div>
            )}
            {editing && <Editor agent={editing} close={() => edit(undefined)} refresh={refresh} />}
        </section>
    );
}
