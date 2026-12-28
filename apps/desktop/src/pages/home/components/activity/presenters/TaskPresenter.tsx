import { Bot } from 'lucide-react';

import { batchStatus, delegationSummary } from '../delegation';
import { truncateSingleLine } from '../format';
import { readInput, readOutputRecord, readString, type ToolItem } from '../model';
import type { ToolPresentation } from '../presentation';

import { TaskBody } from './bodies/TaskBody';

export function taskPresentation(item: ToolItem): ToolPresentation {
    const input = readInput(item);
    const output = readOutputRecord(item);
    if (item.toolName === 'spawn_agent' && !Array.isArray(output.results)) {
        const total = Array.isArray(input.agents) ? input.agents.length : 0;
        return {
            icon: <Bot />,
            kindLabel: '派发子智能体',
            primary: total ? `${total} 个分工` : '分配任务',
            autoOpen: 'attention',
            Body: TaskBody
        };
    }
    const batch = batchStatus(output, item.toolName === 'spawn_agent');
    if (batch && output.pending !== true) {
        const sent = item.toolName === 'spawn_agent';
        return {
            icon: <Bot />,
            kindLabel: sent ? '批量派发' : '批量领取',
            primary: batch.label,
            autoOpen: 'attention',
            Body: TaskBody
        };
    }
    if (output.pending === true)
        return {
            icon: <Bot />,
            kindLabel: '等待中断',
            primary: '主智能体已收到补充指令',
            autoOpen: 'attention',
            Body: TaskBody
        };
    const description = readString(readOutputRecord(item), ['description']) || readString(input, ['description']);
    return {
        icon: <Bot />,
        ...delegationSummary(input, readOutputRecord(item)),
        primary: description ? truncateSingleLine(description, 90) : '子任务',
        sourceLabel: undefined,
        autoOpen: 'attention',
        Body: TaskBody
    };
}
