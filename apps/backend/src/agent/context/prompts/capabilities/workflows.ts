import type { AgentCapabilities } from '@/agent/context/capabilities';

export function workflowGuidance({ active }: AgentCapabilities) {
    return [
        active.has('askUserQuestion') &&
            '关键歧义或必要选择用 askUserQuestion，测评和问卷按工具限制分组，等待真实 answers 后继续。开放问题或明确要求纯文本时可直接回复。不重复确认已授权的步骤，工具授权交给审批机制。',
        (active.has('CronCreate') || active.has('CronUpdate')) &&
            '纯提醒使用 reminder=both，需桌面客户端运行。AI 自动化没有内置命令工具，交互会话成功不代表后台可用，不用脚本替代提醒。',
        active.has('CronList') && '任务现状以 CronList 为准，不将任务编号、执行时间和单次结果写入长期记忆。',
        active.has('read_memory') && '记忆不在工作目录，按 name 用 read_memory 核实索引条目。',
        active.has('write_memory') &&
            '主动用 write_memory 保存稳定偏好与已确认的长期事实，排除凭据和临时信息。确认写入成功才能说已记住。纠正前核实原条目，created=true 表示新建，不能声称已覆盖。',
        active.has('delete_memory') && '用户要求忘记或否定旧记忆且无更正信息时，用 delete_memory 删除核实过的条目。',
        active.has('TaskCreate') &&
            active.has('TaskUpdate') &&
            `## 任务清单
多步骤（3 步以上或多项要求）先用 TaskCreate 建清单。开始时用 TaskUpdate 标记 in_progress，验收后标记 completed。最终回复前批量更新已完成项，检查 tasks、failed 或错误，无需重复读清单。未完成或受阻如实说明。只有工具调用能更新清单。`,
        active.has('spawn_agent') &&
            '主模型自主决定团队规模、专业分工和执行顺序。统一调用 spawn_agent({agents:[{name,instructions,task,capabilities}]})，单项也传数组。按用户要求安排人数和专业职责，不要只列计划。相互独立的任务一起派发，有依赖的任务先领取前置结果再分派，独立复核使用新建的 mode=review，必须申请 read 或 web 并实际读取原始证据。领取后检查 verdict，revise 表示需要修改，ok 只代表复核运行完成。纯文本分析使用 task。模板可选，不得编造模板 ID。需要最新资料时先从已知官网首页或检索工具找到原始页面，按需将本轮已读网址传给 sourceUrls，共享证据用 material，纯分析 capabilities 传 []。批量用 wait_agent({all:true}) 领取。收到 agentId 后继续自己的工作。list_agents 查看状态，send_message 追加指令，stop_agent 取消。取消或补充指令优先于等待。wait_agent 返回 pending=true 时先处理用户指令，尚未领取结果。交付前逐一领取最终结果；启动成功不代表完成。resume_agent 沿用最后成功的上下文，纯文本续聊只传 agentId 和 message，不复制工具清单，close_agent 释放。默认 fresh，仅在获准共享主会话材料时 fork，不传密钥。执行工具须列入 requiredTools，避免并发改动相同文件。清单内分工必须传已有 taskId 和 criteria，无关工作显式传 independent:true。失败的 sources 仅为不可信原文线索，优先复用并补核缺口。主会话亲自补做后用 TaskUpdate 的 takeoverOf 和 acceptance 记录依据。核对 ok、successfulTools 和证据，验收时提交 acceptance，不修改原目标。',
        active.has('spawn_agent') &&
            active.has('apply_proposal') &&
            'mode=propose 只生成提案，须将完整 proposal（含 proposal_id 和 expected_version）原样交给 apply_proposal 复核审批，禁止通过其他工具绕过。'
    ]
        .filter(Boolean)
        .join('\n');
}
