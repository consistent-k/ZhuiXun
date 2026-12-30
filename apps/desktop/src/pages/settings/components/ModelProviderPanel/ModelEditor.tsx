import type { ReasoningEffort } from '@zhuixun/shared';
import { Button, Checkbox, Collapse, Flex, Form, InputNumber, Select } from 'antd';
import { useState } from 'react';

import Modal from '@/components/Modal';
import type { ModelMeta } from '@/services';
import { levelOptions, labels } from '@/stores/reasoningStore';

import { windows, modes } from './parameters';
const defaults: Values = {
    reasoningMode: 'auto',
    levels: [],
    effort: 'default',
    contextWindow: 'auto',
    attachmentMode: 'auto',
    currency: 'CNY',
    input: null,
    output: null
};
type Values = {
    reasoningMode: 'auto' | 'disabled' | 'custom';
    levels: ReasoningEffort[];
    effort: ReasoningEffort | 'default';
    contextWindow: number | 'auto';
    attachmentMode: keyof typeof modes;
    currency: 'CNY' | 'USD';
    input: number | null;
    output: number | null;
};
export function ModelEditor({
    id,
    meta,
    detected,
    busy,
    close,
    save
}: {
    id: string;
    meta?: ModelMeta;
    detected: ReasoningEffort[];
    busy: boolean;
    close: () => void;
    save: (meta: ModelMeta) => void;
}) {
    const [form] = Form.useForm<Values>();
    const custom = meta?.reasoning?.efforts;
    const initialMode = custom === undefined ? 'auto' : custom.length ? 'custom' : 'disabled';
    const mode = Form.useWatch('reasoningMode', form) ?? initialMode;
    const selected = Form.useWatch('levels', { form, preserve: true }) ?? custom ?? detected;
    const available = mode === 'custom' ? selected : mode === 'auto' ? detected : [];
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
                initialValues={{
                    ...defaults,
                    ...meta,
                    ...meta?.pricing,
                    reasoningMode: initialMode,
                    levels: custom?.length ? custom : detected,
                    effort: meta?.reasoning?.default ?? 'default'
                }}
                onValuesChange={(changes, values: Values) => {
                    if (changes.reasoningMode || changes.levels) {
                        const levels =
                            values.reasoningMode === 'custom'
                                ? values.levels
                                : values.reasoningMode === 'auto'
                                  ? detected
                                  : [];
                        if (values.effort !== 'default' && !levels.includes(values.effort))
                            form.setFieldValue('effort', 'default');
                    }
                }}
                onFinishFailed={({ errorFields }) => {
                    if (errorFields.some((f) => f.name[0] === 'input' || f.name[0] === 'output')) setExpanded(true);
                }}
                onFinish={({ contextWindow, attachmentMode, input, output, currency, effort }) => {
                    const data: ModelMeta = {};
                    if (contextWindow !== 'auto') data.contextWindow = contextWindow;
                    if (attachmentMode !== 'auto') data.attachmentMode = attachmentMode;
                    if (input != null && output != null) data.pricing = { currency, input, output };
                    const choice = effort && effort !== 'default' && available.includes(effort) ? effort : undefined;
                    if (mode !== 'auto' || choice)
                        data.reasoning = {
                            efforts:
                                mode === 'auto'
                                    ? undefined
                                    : mode === 'disabled'
                                      ? []
                                      : levelOptions.map((o) => o.value).filter((v) => selected.includes(v)),
                            default: choice
                        };
                    save(data);
                }}
            >
                <Form.Item name="contextWindow" label="上下文窗口" extra="自动按模型名称匹配，未知时仅显示已用量。">
                    <Select options={options} />
                </Form.Item>
                <Form.Item name="attachmentMode" label="附件限制">
                    <Select options={Object.entries(modes).map(([value, label]) => ({ value, label }))} />
                </Form.Item>
                <Form.Item
                    label="推理强度"
                    name="reasoningMode"
                    extra={
                        mode === 'auto'
                            ? detected.length
                                ? '识别到的档位：' + detected.map((level) => labels[level]).join('、')
                                : '未识别到可调档位。可按服务商文档自定义。'
                            : mode === 'disabled'
                              ? '隐藏强度选择，不发送推理参数。'
                              : '仅勾选服务商支持的档位。'
                    }
                >
                    <Select
                        options={[
                            { value: 'auto', label: '自动识别' },
                            { value: 'disabled', label: '禁用调节' },
                            { value: 'custom', label: '自定义' }
                        ]}
                    />
                </Form.Item>
                <Form.Item
                    label="支持的档位"
                    name="levels"
                    hidden={mode !== 'custom'}
                    rules={
                        mode === 'custom'
                            ? [{ type: 'array', required: true, min: 1, message: '请至少选择一个档位' }]
                            : []
                    }
                >
                    <Checkbox.Group
                        options={levelOptions.map((o) => ({ ...o, label: <span title={o.value}>{o.label}</span> }))}
                    />
                </Form.Item>
                <Form.Item
                    name="effort"
                    label="默认强度"
                    hidden={!available.length}
                    extra="与输入框中的推理强度同步，同一模型的所有会话共用。"
                >
                    <Select
                        options={[
                            { value: 'default', label: '跟随模型默认' },
                            ...levelOptions.filter((o) => available.includes(o.value))
                        ]}
                    />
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
                <Button type="link" onClick={() => form.setFieldsValue({ ...defaults, levels: detected })}>
                    恢复默认参数
                </Button>
            </Form>
        </Modal>
    );
}
