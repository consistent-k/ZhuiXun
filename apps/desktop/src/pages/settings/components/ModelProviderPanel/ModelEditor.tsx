import { Button, Collapse, Flex, Form, InputNumber, Select } from 'antd';
import { useState } from 'react';

import Modal from '@/components/Modal';
import type { ModelMeta } from '@/services';

import { windows, modes } from './parameters';
const defaults: Values = { contextWindow: 'auto', attachmentMode: 'auto', currency: 'CNY', input: null, output: null };
type Values = {
    contextWindow: number | 'auto';
    attachmentMode: keyof typeof modes;
    currency: 'CNY' | 'USD';
    input: number | null;
    output: number | null;
};
export function ModelEditor({
    id,
    meta,
    busy,
    close,
    save
}: {
    id: string;
    meta?: ModelMeta;
    busy: boolean;
    close: () => void;
    save: (meta: ModelMeta) => void;
}) {
    const [form] = Form.useForm<Values>();
    const [expanded, setExpanded] = useState(!!meta?.pricing);
    const options =
        meta?.contextWindow && !windows.some((o) => o.value === meta.contextWindow)
            ? [...windows, { value: meta.contextWindow, label: String(meta.contextWindow) }]
            : windows;
    return (
        <Modal open title={'模型设置 · ' + id} onCancel={close} onOk={() => form.submit()} confirmLoading={busy}>
            <Form
                form={form}
                layout="vertical"
                initialValues={{ ...defaults, ...meta, ...meta?.pricing }}
                onFinishFailed={() => setExpanded(true)}
                onFinish={({ contextWindow, attachmentMode, input, output, currency }) => {
                    const data: ModelMeta = {};
                    if (contextWindow !== 'auto') data.contextWindow = contextWindow;
                    if (attachmentMode !== 'auto') data.attachmentMode = attachmentMode;
                    if (input != null && output != null) data.pricing = { currency, input, output };
                    save(data);
                }}
            >
                <Form.Item name="contextWindow" label="上下文窗口" extra="自动按模型名称匹配，未知时仅显示已用量。">
                    <Select options={options} />
                </Form.Item>
                <Form.Item name="attachmentMode" label="附件限制">
                    <Select options={Object.entries(modes).map(([value, label]) => ({ value, label }))} />
                </Form.Item>
                <Collapse
                    activeKey={expanded ? ['price'] : []}
                    onChange={(keys) => setExpanded(!!keys.length)}
                    items={[
                        {
                            key: 'price',
                            forceRender: true,
                            label: '费用估算（选填，每百万 Token）',
                            children: (
                                <Flex wrap gap={12}>
                                    <Form.Item label="币种" name="currency">
                                        <Select
                                            options={[
                                                { value: 'CNY', label: '人民币' },
                                                { value: 'USD', label: '美元' }
                                            ]}
                                        />
                                    </Form.Item>
                                    {(['input', 'output'] as const).map((key) => {
                                        const other = key === 'input' ? 'output' : 'input';
                                        return (
                                            <Form.Item
                                                key={key}
                                                name={key}
                                                label={key === 'input' ? '输入单价' : '输出单价'}
                                                dependencies={[other]}
                                                rules={[
                                                    ({ getFieldValue }) => ({
                                                        validator: (_, v) =>
                                                            v == null && getFieldValue(other) != null
                                                                ? Promise.reject(new Error('请补全单价'))
                                                                : Promise.resolve()
                                                    })
                                                ]}
                                            >
                                                <InputNumber
                                                    style={{ width: 150 }}
                                                    min={0}
                                                    max={1e9}
                                                    placeholder="免费填 0"
                                                />
                                            </Form.Item>
                                        );
                                    })}
                                </Flex>
                            )
                        }
                    ]}
                />
                <Button type="link" onClick={() => form.setFieldsValue(defaults)}>
                    恢复默认参数
                </Button>
            </Form>
        </Modal>
    );
}
