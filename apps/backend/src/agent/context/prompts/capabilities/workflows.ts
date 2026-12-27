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
        active.has('Task') &&
            'Task 可委派独立只读任务，依赖完成后再委派。仅同批并发可称并行。子任务不能联网、运行命令或操作浏览器，先取证再提供必要材料，不传密钥。关联清单时传 taskId、criteria、requiredTools，纯材料分析传 []。核对 ok、successfulTools 和证据，验收时提交 acceptance，不修改原目标。',
        active.has('Task') &&
            active.has('Edit') &&
            '执行助手只生成提案，须将完整 proposal（含 proposal_id 和 expected_version）原样交给 Edit 复核审批，禁止通过其他工具绕过。'
    ]
        .filter(Boolean)
        .join('\n');
}
