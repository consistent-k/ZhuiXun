import {
    AuditOutlined,
    ClusterOutlined,
    EditOutlined,
    FileTextOutlined,
    PartitionOutlined,
    PlusOutlined,
    RobotOutlined,
    SearchOutlined,
    ToolOutlined
} from '@ant-design/icons';
import type { AgentProfile } from '@zhuixun/shared';
import { useRequest } from 'ahooks';
import { Button, Tag } from 'antd';
import { useState } from 'react';

import { LoadFailure, LoadingState } from '@/components/ContentState';
import { SUCCESS_CODE } from '@/constant/code';
import { fetchAgents } from '@/services/delegation';

import { Editor } from './Editor';
import { Runs } from './Runs';
import useStyles from './styles';

const icons = new Map([
    ['explorer', SearchOutlined],
    ['writer', FileTextOutlined],
    ['reviewer', AuditOutlined],
    ['general', ClusterOutlined],
    ['worker', ToolOutlined],
    ['planner', PartitionOutlined]
]);
const blank: AgentProfile = {
    id: '',
    name: '',
    instructions: '',
    enabled: true,
    builtin: false,
    access: 'text',
    automation: false,
    maxSteps: 15,
    maxTokens: 50000
};
export function AgentPanel() {
    const { styles, cx } = useStyles();
    const [editing, edit] = useState<AgentProfile>();
    const [history, showHistory] = useState(false);
    const { data, loading, error, refresh } = useRequest(async () => {
        const r = await fetchAgents();
        if (r.code !== SUCCESS_CODE || !r.data) throw Error();
        return r.data;
    });
    return (
        <section className={cx('agents', styles.toString())}>
            {history ? (
                <Runs back={() => showHistory(false)} />
            ) : (
                <>
                    <header>
                        <h2>智能体</h2>
                        <div className="agent-head">
                            <Button onClick={() => showHistory(true)}>执行记录</Button>
                            <Button type="primary" icon={<PlusOutlined />} onClick={() => edit(blank)}>
                                新建智能体
                            </Button>
                        </div>
                    </header>
                    <div className="agent-note">主助手会按需分派任务。每轮最多 6 项，同时执行 2 项。</div>
                    {error ? (
                        <LoadFailure title="智能体加载失败" retry={refresh} />
                    ) : !data && loading ? (
                        <LoadingState />
                    ) : (
                        [false, true].map((builtin) => {
                            const group = data?.filter((a) => a.builtin === builtin);
                            return (
                                !!group?.length && (
                                    <section key={String(builtin)}>
                                        <h3>
                                            {builtin ? '内置智能体' : '我的智能体'} · {group.length}
                                        </h3>
                                        <div className="agent-grid">
                                            {group.map((agent) => {
                                                const Icon = icons.get(agent.id) ?? RobotOutlined;
                                                return (
                                                    <article key={agent.id} className="agent-card">
                                                        <div className="agent-head">
                                                            <span className="agent-icon">
                                                                <Icon />
                                                            </span>
                                                            <span className="agent-name" title={agent.name}>
                                                                {agent.name}
                                                            </span>
                                                            {!agent.enabled && <Tag>已停用</Tag>}
                                                            <Button
                                                                type="text"
                                                                size="small"
                                                                aria-label={'编辑' + agent.name}
                                                                icon={<EditOutlined />}
                                                                onClick={() => edit(agent)}
                                                            />
                                                        </div>
                                                        <div className="agent-desc">{agent.instructions}</div>
                                                        <div className="agent-foot agent-note">
                                                            <span className="agent-model" title={agent.model}>
                                                                {agent.model || '跟随主模型'}
                                                            </span>
                                                            {agent.automation && <span>定时可用 · </span>}
                                                            {agent.id === 'worker'
                                                                ? '仅生成修改提案'
                                                                : agent.access === 'text'
                                                                  ? '仅文本对话'
                                                                  : '只读工具'}
                                                        </div>
                                                    </article>
                                                );
                                            })}
                                        </div>
                                    </section>
                                )
                            );
                        })
                    )}
                    {editing && <Editor agent={editing} close={() => edit(undefined)} refresh={refresh} />}
                </>
            )}
        </section>
    );
}
