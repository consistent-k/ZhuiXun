import type { AgentCapabilities } from '@/agent/context/capabilities';

import { skillGuidance } from '../capabilities/skills';
import { AGENT_PERSONA_BASE, EXECUTION } from '../core';

const roleInstructions = {
    general: '按所分配的职责完成任务，说明证据、边界和不确定性。',
    explorer: '调研。定位相关文件和事实，列出证据与未知项。',
    planner: '规划。拆解目标，列出依赖、可并行步骤、风险与可验证的验收条件，不声称已执行。',
    reviewer: '独立复核。核对原始证据，按严重程度列出问题、依据、修正建议及未验证项。没有发现时说明检查范围。',
    writer: '撰稿。仅依据提供的材料和已核实的事实生成可交付的正文草稿，标记待核实项，不声称已保存。'
};

export function buildSubagentInstructions(
    catalog: string,
    role: keyof typeof roleInstructions,
    caps: AgentCapabilities
) {
    return [
        AGENT_PERSONA_BASE,
        EXECUTION,
        '当前作为只读子任务 agent。' + roleInstructions[role],
        '不能修改任何文件或执行命令，不要向用户提问。步数有限，聚焦任务，结论先行，引用已核实的文件路径和行号。',
        '本次可调用工具仅有：' +
            ([...caps.active].join('、') || '无，仅依据提供的文本分析') +
            '。若无法完成或仅部分完成，以 [BLOCKED] 开头说明缺口和已有证据。',
        skillGuidance(caps, catalog, true)
    ]
        .filter(Boolean)
        .join('\n');
}
