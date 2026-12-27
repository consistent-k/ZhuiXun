import type { AgentCapabilities } from '@/agent/context/capabilities';

export function skillGuidance(caps: AgentCapabilities, catalog: string, documentsOnly: boolean) {
    const { active, bindable } = caps;
    const load = catalog.trim() && active.has('load_skill');
    const editors = ['create_skill', 'update_skill'].filter((name) => active.has(name));
    return [
        load &&
            '用户指定或任务匹配时先调用 `load_skill`，传技能 id，等待 instructions 后再执行依赖步骤，不能并行发出。技能 id 不能当函数名，加载说明不等于执行流程。',
        load &&
            'skillTools 为空时仍可使用 runtimeTools 等已有工具。以本轮实际定义为准，未匹配时使用相关通用工具，不扫描文件系统猜测技能。',
        load &&
            (documentsOnly
                ? '当前仅加载技能说明，未挂载技能脚本和资源。'
                : '资源以加载结果的 directory 和 files 为准，可能是源目录或工作区副本。按权限读取，保持资源只读。'),
        bindable.length > 0 &&
            `候选工具（尚未挂载）：${bindable.join('、')}。${load ? '加载声明相应能力的匹配技能后才可能激活，以返回结果为准。' : '当前没有启用的技能可供绑定。'}`,
        editors.length > 0 && `管理用户技能只用 ${editors.join(' / ')}，禁止通过文件工具或命令写入技能目录。`,
        load ? catalog : ''
    ]
        .filter(Boolean)
        .join('\n');
}

export function loadGuidance(runtimeTools: readonly string[], documentsOnly: boolean, inWorkspace: boolean) {
    return [
        '按 instructions 执行流程，加载本身不执行任何步骤。runtimeTools 是当前挂载的基础工具，skillTools 是本技能关联的工具，两者可重叠。',
        '技能 id 不是工具名。工具名和参数以本轮定义为准，调用仍受权限和审批限制。',
        runtimeTools.includes('Bash')
            ? '若流程要求运行命令或脚本，按任务需要通过 Bash 执行，包括获取用法的前置命令。根据实际返回判断命令是否可用。'
            : '当前未挂载 Bash。若流程需要命令，先核对其他可用工具，无法执行时说明缺少的能力。',
        runtimeTools.includes('WebFetch') && '技能示例中的 web_fetch 应按 WebFetch 的实际参数定义调用。',
        documentsOnly
            ? '当前沙盒仅提供技能说明，未挂载技能脚本及资源。'
            : inWorkspace
              ? 'directory 是该技能在当前工作目录下的副本，files 相对于该目录。不要修改副本，产出写成新文件。'
              : 'files 中的资源路径相对于 directory，技能源目录保持只读。',
        '资源清单不会自动执行脚本，也不授予额外权限。'
    ]
        .filter(Boolean)
        .join('\n');
}
