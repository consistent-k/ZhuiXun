import type { AgentRun } from '@zhuixun/shared';
import { Bot, ChevronDown } from 'lucide-react';
import { useEffect, useState } from 'react';

import { isActive, panelPhase, useAgentProgressStore } from '@/stores/agentProgressStore';

const labels: Record<AgentRun['state'], string> = {
    running: '运行中',
    queued: '排队中',
    completed: '已完成',
    canceled: '已取消',
    failed: '失败',
    interrupted: '已中断',
    proposed: '已提案',
    applying: '应用中',
    denied: '已拒绝',
    conflict: '有冲突'
};
export function AgentProgress({ sessionId }: { sessionId: string }) {
    const rows = useAgentProgressStore((state) => state.sessions.get(sessionId));
    const [choice, setChoice] = useState<{ key: string; open: boolean }>();
    const { active, key, expanded } = panelPhase(rows ?? [], choice);
    const [now, setNow] = useState(Date.now);
    const ticking = expanded && active;
    useEffect(() => {
        if (!ticking) return;
        const timer = setInterval(() => setNow(Date.now()), 1000);
        return () => clearInterval(timer);
    }, [ticking]);
    if (!rows?.length) return null;
    const count = (state: AgentRun['state']) => rows.filter((row) => row.state === state).length;
    const running = count('running'),
        queued = count('queued');
    const completed = count('completed'),
        proposed = count('proposed'),
        applying = count('applying');
    const other = rows.length - running - queued - completed - proposed - applying;
    return (
        <section className="agent-progress" aria-label="子智能体进度">
            <button type="button" aria-expanded={expanded} onClick={() => setChoice({ key, open: !expanded })}>
                <Bot size={16} />
                子智能体
                <span aria-live="polite">
                    {[
                        '已完成 ' + completed + '/' + rows.length,
                        running && running + ' 运行中',
                        queued && queued + ' 排队中',
                        proposed && proposed + ' 已提案',
                        applying && applying + ' 应用中',
                        other && other + ' 未完成'
                    ]
                        .filter(Boolean)
                        .join(' · ')}
                </span>
                <ChevronDown size={15} style={{ transform: expanded ? 'rotate(180deg)' : undefined }} />
            </button>
            {expanded && (
                <div className="agent-rows">
                    {rows.map((row) => {
                        const seconds = Math.max(
                            0,
                            Math.floor(((isActive(row) ? now : (row.endedAt ?? row.createdAt)) - row.createdAt) / 1000)
                        );
                        return (
                            <details key={row.id}>
                                <summary>
                                    <strong title={row.name}>{row.name}</strong>
                                    <span className="agent-task">{row.description}</span>
                                    <span className="agent-state" data-state={row.state}>
                                        {labels[row.state]}
                                    </span>
                                    <span>{!isActive(row) && row.endedAt === undefined ? '—' : seconds + 's'}</span>
                                </summary>
                                <div className="agent-detail">
                                    {row.description}
                                    <div>
                                        {[
                                            row.steps + ' 步',
                                            row.lastTool && '最近调用 ' + row.lastTool,
                                            row.parentWaiting && '主智能体等待中'
                                        ]
                                            .filter(Boolean)
                                            .join(' · ')}
                                    </div>
                                    {row.error || row.result}
                                </div>
                            </details>
                        );
                    })}
                </div>
            )}
        </section>
    );
}
