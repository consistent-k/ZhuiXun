import type { Task, TaskStatus } from '@zhuixun/shared';

/** 状态图标，用于 push 注入系统提示词时的紧凑展示 */
const STATUS_ICON: Record<TaskStatus, string> = {
    pending: '⬜',
    in_progress: '🔄',
    completed: '✅'
};

/** 拼进系统提示词：空清单不注入。列出 id/状态/依赖，让模型按 id 精确更新并据依赖决定下一步。 */
export function buildInjectedTasks(tasks: Task[]): string {
    if (tasks.length === 0) return '';
    const lines = tasks.map((t) => {
        const dep = t.blockedBy.length > 0 ? ` 依赖[${t.blockedBy.join(',')}]` : '';
        const active = t.status === 'in_progress' && t.activeForm ? `（${t.activeForm}）` : '';
        return `- [${t.id}] ${STATUS_ICON[t.status]} ${t.subject}${active}${dep}`.replace(/\s+/gu, ' ');
    });
    return [
        '## 当前任务清单',
        '这是本会话的任务清单（真源在服务端）。请按 id 用 TaskUpdate 更新状态；',
        '同一时刻最多一个任务 in_progress；被未完成任务阻塞的任务不可置 in_progress。',
        '',
        ...lines
    ].join('\n');
}
