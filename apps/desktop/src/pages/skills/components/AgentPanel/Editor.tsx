import type { AgentProfile } from '@zhuixun/shared';
import { useRequest } from 'ahooks';
import { Button, Form, Input, InputNumber, Modal, Popconfirm, Select, Switch } from 'antd';
import { Search, CircleAlert, CircleX } from 'lucide-react';
import { useState } from 'react';

import { SUCCESS_CODE } from '@/constant/code';
import { deleteAgent, saveAgent } from '@/services/delegation';
import { fetchModelConfigApi } from '@/services/settings';
import { localEndpoint } from '@/utils/provider-endpoint';

export function Editor({ agent, close, refresh }: { agent: AgentProfile; close: () => void; refresh: () => void }) {
    const [form] = Form.useForm<AgentProfile>();
    const access = Form.useWatch('access', form);
    const [busy, setBusy] = useState(false);
    const models = useRequest(fetchModelConfigApi);
    const choices =
        models.data?.data?.providers.flatMap((p) =>
            p.configured || localEndpoint(p.kind, p.baseURL)
                ? p.models.map((model) => ({ value: p.name + '/' + model }))
                : []
        ) ?? [];
    const save = async (action: 'save' | 'delete' = 'save') => {
        if (busy) return;
        const values = action === 'save' ? await form.validateFields().catch(() => null) : null;
        if (action === 'save' && !values) return;
        setBusy(true);
        try {
            const data = { ...agent, ...values };
            const res =
                action === 'delete'
                    ? await deleteAgent(agent.id)
                    : await saveAgent({
                          ...data,
                          model: data.model || undefined,
                          allowedTools: data.access === 'execute' ? data.allowedTools : undefined,
                          costLimit: data.costLimit ?? undefined
                      });
            if (res.code === SUCCESS_CODE) {
                refresh();
                close();
            }
        } finally {
            setBusy(false);
        }
    };
    return (
        <Modal
            open
            title={agent.id ? '编辑智能体' : '新建智能体'}
            width={560}
            onCancel={() => {
                if (!busy) close();
            }}
            confirmLoading={busy}
            onOk={() => void save()}
            okText="保存"
            cancelText="取消"
            styles={{ body: { maxHeight: '65vh', overflowY: 'auto', paddingInlineEnd: 6 } }}
        >
            <Form layout="vertical" form={form} initialValues={{ currency: 'CNY', ...agent }} requiredMark={false}>
                <Form.Item
                    label="名称"
                    name="name"
                    rules={[{ required: true, whitespace: true, message: '请填写名称' }]}
                >
                    <Input maxLength={48} placeholder="例如，数据分析师" />
                </Form.Item>
                <Form.Item
                    label="职责与工作要求"
                    name="instructions"
                    rules={[{ required: true, whitespace: true, message: '请填写工作要求' }]}
                >
                    <Input.TextArea rows={4} maxLength={5000} placeholder="说明工作范围、核对依据和输出格式" />
                </Form.Item>
                <Form.Item label="使用模型" name="model" extra="指定模型会接收子任务材料。不可用时停止执行。">
                    <Select
                        loading={models.loading}
                        allowClear={{ clearIcon: <CircleX /> }}
                        showSearch={{ searchIcon: <Search /> }}
                        options={choices}
                        placeholder="跟随主模型"
                    />
                </Form.Item>
                <Form.Item label="工具权限" name="access" extra="权限限制智能体执行任务时可用的工具，不影响编辑配置。">
                    <Select
                        options={[
                            { value: 'text', label: '仅文本对话' },
                            { value: 'read', label: '只读工具（检索与技能说明）' },
                            { value: 'research', label: '联网调研（只读工具与 WebFetch）' },
                            { value: 'execute', label: '受控执行（只读工具与指定工具）' }
                        ]}
                    />
                </Form.Item>
                {access === 'execute' && (
                    <Form.Item
                        name="allowedTools"
                        label="允许执行的工具"
                        rules={[{ required: true, message: '请选择至少一个工具' }]}
                        extra="文件和命令仅限可写沙盒。可输入已挂载的 MCP 工具全名。委派时仍需逐项指定，需要确认的操作会被拒绝。"
                    >
                        <Select
                            mode="tags"
                            maxCount={32}
                            options={['Edit', 'Write', 'Bash'].map((value) => ({ value }))}
                        />
                    </Form.Item>
                )}
                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12 }}>
                    <Form.Item label="最多步数" name="maxSteps" rules={[{ required: true }]}>
                        <InputNumber min={1} max={25} precision={0} style={{ width: '100%' }} />
                    </Form.Item>
                    <Form.Item label="Token 阈值" name="maxTokens" rules={[{ required: true }]}>
                        <InputNumber min={1} max={100000} precision={0} style={{ width: '100%' }} />
                    </Form.Item>
                    <Form.Item label="单次费用阈值" name="costLimit">
                        <InputNumber min={0.000001} max={10000} placeholder="不限制" style={{ width: '100%' }} />
                    </Form.Item>
                    <Form.Item label="币种" name="currency">
                        <Select
                            options={[
                                { value: 'CNY', label: '人民币' },
                                { value: 'USD', label: '美元' }
                            ]}
                        />
                    </Form.Item>
                </div>
                <Form.Item
                    label="启用智能体"
                    name="enabled"
                    valuePropName="checked"
                    extra="用量和费用按每一步结束后检查，单步可能超出阈值。设置金额时需配置对应币种的模型单价。"
                >
                    <Switch />
                </Form.Item>
                <Form.Item
                    label="允许定时任务委派"
                    name="automation"
                    valuePropName="checked"
                    extra="仅处理提供的文本，不能访问文件或调用工具。"
                >
                    <Switch />
                </Form.Item>
                {agent.id && (
                    <Popconfirm icon={<CircleAlert />} title="删除此智能体？" onConfirm={() => save('delete')}>
                        <Button disabled={busy} danger type="text">
                            删除智能体
                        </Button>
                    </Popconfirm>
                )}
            </Form>
        </Modal>
    );
}
