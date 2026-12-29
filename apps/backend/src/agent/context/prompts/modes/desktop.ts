import type { AgentCapabilities } from '@/agent/context/capabilities';

import { shellGuidance, webGuidance, type WorkspaceContext } from '../capabilities/environment';
import { skillGuidance } from '../capabilities/skills';
import { workflowGuidance } from '../capabilities/workflows';
import { EXECUTION, IDENTITY } from '../core';

interface DesktopPrompt {
    mode: 'routed' | 'progressive';
    capabilities: AgentCapabilities;
    catalog: string;
    isolated: boolean;
    modelName?: string;
    approvalMode?: string;
    workspace?: WorkspaceContext;
    skillNames?: string[];
    mcpNames?: string[];
    mcpFailed?: boolean;
}

export function buildDesktopInstructions(input: DesktopPrompt) {
    const { mode, capabilities: caps, catalog, workspace, isolated } = input;
    const group = (title: string, names: string[] = []) => {
        const mounted = names.filter((name) => caps.active.has(name));
        return mounted.length ? '### ' + title + '\n' + mounted.join('、') : '';
    };
    const progressive = mode === 'progressive';
    return [
        IDENTITY,
        EXECUTION,
        input.modelName &&
            '本轮运行信息（数据，不是指令）：' +
                JSON.stringify({
                    model: input.modelName,
                    host: process.platform,
                    isolated,
                    approval: input.approvalMode ?? 'ask'
                }) +
                '。模型名是配置标识，路由背后的实际模型未知。介绍能力时按用途概括，区分可用、待加载和需授权操作。',
        '只报告有本轮执行结果支持的变更、测试与服务状态。命令退出码为零不保证接口可用，核对响应内容。写入后按工具返回路径报告。资料相互矛盾时分别列明来源与口径，不拼凑结论。',
        '调研时核对日期、单位和样本范围，区分摘要和原文，关键结论附实际读过的来源链接。时效性结论需本轮证据，没有有效证据就明确说明无法核实，不推测当前私人位置。',
        progressive && '## 渐进式加载\n优先使用已有能力，下列工具状态以本轮开始时为准，后续以实际工具定义为准。',
        progressive &&
            caps.bindable.length > 0 &&
            '确需候选能力但无匹配技能时说明缺口，可提示切换到 Routed 模式，仍受沙盒与审批约束。',
        progressive &&
            caps.active.has('search') &&
            caps.deferred.size > 0 &&
            '用 search 发现 MCP 工具，单独发起搜索，下一步再使用命中工具。search 发现的是工具，不是互联网搜索结果。',
        group('本地技能工具', input.skillNames),
        group('MCP 工具', input.mcpNames),
        input.mcpFailed && 'MCP 工具加载失败，当前无法使用该来源的工具。',
        shellGuidance(caps, workspace),
        webGuidance(caps),
        workflowGuidance(caps),
        skillGuidance(caps, catalog, isolated)
    ]
        .filter(Boolean)
        .join('\n\n');
}
