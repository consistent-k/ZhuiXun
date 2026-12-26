import type { ArtifactEntry, GoalArmRequest } from '@zhuixun/shared';
import { App, Button, Checkbox, Collapse, Form, Input, InputNumber, Modal, Select, Space } from 'antd';
import { useEffect, useRef, useState } from 'react';

import ProjectFiles from '@/components/WorkspaceFiles/ProjectFiles';
import { prepareDraft } from '@/components/WorkspaceFiles/reuse';
import { SUCCESS_CODE } from '@/constant/code';
import { startGoal } from '@/services/task-center';
import { useProjectStore, useChatStore } from '@/stores';

type InputValues = Omit<GoalArmRequest, 'sessionId'>;
export default function GoalEditor({
    initial,
    close,
    created
}: {
    initial: InputValues;
    close: () => void;
    created: (id: string) => void;
}) {
    const [reuse, setReuse] = useState(false);
    const [form] = Form.useForm<InputValues>();
    const [saving, setSaving] = useState(false);
    const reading = useRef<AbortController | null>(null);
    useEffect(() => () => reading.current?.abort(), []);
    const lock = useRef(false);
    const [references, setReferences] = useState<ArtifactEntry[]>([]);
    const projectId = useProjectStore((s) => s.currentProjectId);
    const { modal, message } = App.useApp();
    const submit = async (values: InputValues) => {
        if (lock.current) return;
        lock.current = true;
        setSaving(true);
        try {
            let goal = values.goal;
            if (references.length) {
                try {
                    const controller = new AbortController();
                    reading.current = controller;
                    const prepared = await prepareDraft(
                        references.map((e) => ({ id: e.id })),
                        values.goal,
                        (name) =>
                            new Promise<boolean>((resolve) =>
                                modal.confirm({
                                    title: '允许本次读取？',
                                    content: name,
                                    onOk: () => resolve(true),
                                    onCancel: () => resolve(false),
                                    afterClose: () => resolve(false)
                                })
                            ),
                        controller.signal,
                        (prompt) =>
                            new Promise<boolean>((resolve) =>
                                modal.confirm({
                                    title: '核对任务及引用正文',
                                    content: <Input.TextArea readOnly rows={12} value={prompt} />,
                                    okText: '确认启动任务',
                                    onOk: () => resolve(true),
                                    onCancel: () => resolve(false),
                                    afterClose: () => resolve(false)
                                })
                            )
                    );
                    if (!prepared || controller.signal.aborted) return;
                    goal = prepared;
                } catch (e) {
                    message.error(e instanceof Error ? e.message : '读取文件失败');
                    return;
                }
            }
            const limits = Object.fromEntries(Object.entries(values.limits ?? {}).filter(([, v]) => v != null));
            const res = await startGoal({ ...values, goal, maxRounds: values.maxRounds ?? undefined, limits });
            if (res.code !== SUCCESS_CODE || !res.data?.executionId) return;
            void useChatStore.getState().refreshList();
            created(res.data.executionId);
        } catch {
            message.warning('未能确认启动结果，请先刷新任务列表');
        } finally {
            lock.current = false;
            setSaving(false);
        }
    };
    return (
        <Modal
            open
            title="新建自主任务"
            onCancel={() => {
                if (!lock.current) close();
            }}
            onOk={() => form.submit()}
            confirmLoading={saving}
            okText="开始执行"
            cancelText="取消"
        >
            <Button type="link" disabled={saving} onClick={() => setReuse(true)}>
                引用已有文件
            </Button>
            {references.map((e) => (
                <Button
                    key={e.id}
                    disabled={saving}
                    size="small"
                    onClick={() => setReferences((items) => items.filter((item) => item.id !== e.id))}
                >
                    {e.title} ×
                </Button>
            ))}
            {reuse && (
                <ProjectFiles
                    picker
                    group={{ name: '当前项目', id: projectId }}
                    initialSelection={references}
                    onPick={setReferences}
                    onClose={() => setReuse(false)}
                />
            )}
            <Form
                layout="vertical"
                form={form}
                initialValues={{ ...initial, limits: { currency: 'CNY', ...initial.limits } }}
                onFinish={submit}
            >
                <Form.Item
                    name="goal"
                    label="任务目标"
                    rules={[{ required: true, whitespace: true, message: '请填写任务目标' }]}
                >
                    <Input.TextArea
                        autoSize={{ minRows: 3, maxRows: 7 }}
                        maxLength={12000}
                        placeholder="希望追寻帮你完成什么？"
                    />
                </Form.Item>
                <Form.Item name="criteria" label="验收标准">
                    <Input.TextArea rows={2} maxLength={2000} placeholder="例如，列出三个方案，标明来源和取舍" />
                </Form.Item>
                <Space wrap>
                    <Form.Item name="requireArtifact" valuePropName="checked">
                        <Checkbox>必须登记交付文件</Checkbox>
                    </Form.Item>
                    <Form.Item name="requireReview" valuePropName="checked">
                        <Checkbox>交付前由审查助手复核</Checkbox>
                    </Form.Item>
                </Space>
                <Form.Item name="maxRounds" label="最多执行轮数">
                    <InputNumber min={1} max={50} precision={0} placeholder="应用默认" style={{ width: 140 }} />
                </Form.Item>
                <Collapse
                    ghost
                    items={[
                        {
                            key: 'budget',
                            forceRender: true,
                            label: '执行预算（可选）',
                            children: (
                                <>
                                    <Space wrap>
                                        {(
                                            [
                                                ['tokens', 'Token'],
                                                ['minutes', '执行分钟'],
                                                ['tools', '主工具次数'],
                                                ['agents', '委派次数']
                                            ] as const
                                        ).map(([key, label]) => (
                                            <Form.Item key={key} name={['limits', key]} label={label}>
                                                <InputNumber
                                                    min={1}
                                                    max={1000000000}
                                                    precision={0}
                                                    placeholder="不限"
                                                />
                                            </Form.Item>
                                        ))}
                                        <Form.Item name={['limits', 'amount']} label="估算费用">
                                            <InputNumber min={0.000001} placeholder="不限" />
                                        </Form.Item>
                                        <Form.Item name={['limits', 'currency']} label="币种">
                                            <Select options={['CNY', 'USD'].map((value) => ({ value }))} />
                                        </Form.Item>
                                    </Space>
                                    每轮结束后核对额度，已发出的请求可能超额。未提供价格时，设置费用上限的任务将在本轮后停止。
                                </>
                            )
                        }
                    ]}
                />
            </Form>
        </Modal>
    );
}
