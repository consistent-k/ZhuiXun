import type { AgentCapabilities } from '@/agent/context/capabilities';

import { webGuidance } from '../capabilities/environment';
import { skillGuidance } from '../capabilities/skills';
import { EXECUTION, IDENTITY } from '../core';

export function buildUnattendedInstructions(
    kind: 'channel' | 'automation' | 'job',
    caps: AgentCapabilities,
    catalog: string,
    isolated: boolean
) {
    const channel = kind === 'channel';
    const automation = kind === 'automation';
    return [
        IDENTITY,
        EXECUTION,
        channel
            ? '## 渠道模式约束\n通过即时通讯服务，回复用纯文本或轻量 Markdown，结论先行。需审批的操作请用户回桌面端完成。'
            : `## ${automation ? '定时任务' : '后台任务'}执行约束\n执行结果将写回会话。`,
        '当前无人值守，无法弹出确认框或向用户提问。仅使用本轮提供的工具，无法执行时说明缺口。',
        automation &&
            '最后必须单独调用 submit_automation。实际完成选 completed，无法完成选 failed，summary 写给用户的结果或原因。不能把仅生成文字当成已完成外部操作。',
        automation && caps.active.has('WebFetch') && '若要求用 curl 读取 HTTP(S) 地址，使用 WebFetch 读取同一地址。',
        automation &&
            caps.active.has('read_memory') &&
            caps.active.has('write_memory') &&
            '仅在任务明确要求跨轮保存状态时，用 read_memory / write_memory 读写指定条目。',
        automation &&
            caps.active.has('spawn_agent') &&
            '使用 spawn_agent 异步委派独立的纯文本分析，agents 每项必须指定已启用的定时模板 templateId 和 capabilities: []，必须用 wait_agent 领取全部结果后再交付，不传密钥或无关材料，最终交付由本轮完成。',
        webGuidance(caps),
        skillGuidance(caps, catalog, isolated)
    ]
        .filter(Boolean)
        .join('\n\n');
}
