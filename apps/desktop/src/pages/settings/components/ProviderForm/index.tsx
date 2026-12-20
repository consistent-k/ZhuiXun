import type { ModelMeta } from '@zhuixun/shared';
import { Form, Input, InputNumber, Select } from 'antd';
import { useEffect, useRef, useState } from 'react';

import Modal from '@/components/Modal';
import type { ProviderConfig, ProviderKind, ProviderView } from '@/services';
import { endpointRules, providerEndpoints } from '@/utils/provider-endpoint';

interface ProviderFormProps {
    open: boolean;
    /** 编辑时传入现有 provider（脱敏视图）；新增时为 null */
    editingProvider?: ProviderView | null;
    onClose: () => void;
    onSubmit: (values: ProviderConfig) => Promise<void>;
}

interface FormValues {
    name: string;
    kind: ProviderKind;
    baseURL: string;
    apiKey?: string;
    models: string[];
    /** 每模型上下文窗口（选填），key=模型名；空 InputNumber 取 null，提交时归一为不写入 */
    modelMeta?: Record<
        string,
        {
            contextWindow?: number | null;
            attachmentMode?: string;
            pricing?: { input?: number | null; output?: number | null; currency?: 'CNY' | 'USD' };
        }
    >;
}

const KIND_OPTIONS = [
    { value: 'openai', label: 'OpenAI（原生）' },
    { value: 'anthropic', label: 'Anthropic（原生）' },
    { value: 'google', label: 'Google Gemini（原生）' },
    { value: 'openai-compatible', label: 'OpenAI 兼容（DeepSeek / 千帆 / 本地网关等）' }
];

/** 按接入类型给出 API 地址输入提示，减少用户查文档；实际值仍由用户填写 */
const BASE_URL_PLACEHOLDER: Record<ProviderKind, string> = {
    ...providerEndpoints,
    'openai-compatible': 'https://your-gateway.example.com/v1'
};

/** 去掉首尾空白（粘贴「a, b」时逗号后的空格会留在下一项开头）、丢弃空项并去重，保留模型名内部空格 */
function normalizeModels(value?: string[]): string[] {
    const seen = new Set<string>();
    for (const raw of value ?? []) {
        const m = raw.trim();
        if (m) seen.add(m);
    }
    return [...seen];
}

export function ProviderForm({ open, editingProvider, onClose, onSubmit }: ProviderFormProps) {
    const [saving, setSaving] = useState(false);
    const submitInFlight = useRef(false);
    const [form] = Form.useForm<FormValues>();
    const isEdit = !!editingProvider;
    const configured = !!editingProvider?.configured;
    // 当前录入的模型列表：用于按模型名动态渲染 contextWindow 输入项
    const models = Form.useWatch('models', form) ?? [];
    const kind = Form.useWatch('kind', form) ?? 'openai';

    useEffect(() => {
        if (!open) return;
        // setFieldsValue 深合并嵌套字段。切换提供方时先清掉上次编辑的同名模型上限。
        form.resetFields();
        if (editingProvider) {
            form.setFieldsValue({
                name: editingProvider.name,
                kind: editingProvider.kind,
                baseURL: editingProvider.baseURL,
                apiKey: '',
                models: editingProvider.models,
                modelMeta: editingProvider.modelMeta ?? {}
            });
        } else {
            form.setFieldsValue({
                kind: 'openai',
                models: [],
                modelMeta: {}
            });
        }
    }, [open, editingProvider, form]);

    const handleSubmit = async (values: FormValues) => {
        if (submitInFlight.current) return;
        const selectedModels = values.models ?? [];
        const modelMeta: Record<string, ModelMeta> = {};
        for (const m of selectedModels) {
            const { contextWindow, pricing, attachmentMode } = values.modelMeta?.[m] ?? {};
            const entry: ModelMeta = {};
            if (contextWindow != null && contextWindow > 0) entry.contextWindow = contextWindow;
            if (attachmentMode === 'text' || attachmentMode === 'image') entry.attachmentMode = attachmentMode;
            if (pricing?.input != null || pricing?.output != null) {
                if (pricing.input == null || pricing.output == null) {
                    form.setFields([
                        {
                            name: ['modelMeta', m, 'pricing', pricing.input == null ? 'input' : 'output'],
                            errors: ['请同时填写输入和输出单价']
                        }
                    ]);
                    return;
                }
                entry.pricing = { input: pricing.input, output: pricing.output, currency: pricing.currency ?? 'CNY' };
            }
            if (Object.keys(entry).length) modelMeta[m] = entry;
        }
        submitInFlight.current = true;
        setSaving(true);
        try {
            await onSubmit({
                name: values.name,
                kind: values.kind,
                baseURL: values.baseURL.trim(),
                // 留空表示保留后端已存密钥
                apiKey: values.apiKey?.trim() || undefined,
                models: selectedModels,
                // 后端把缺省字段视为保留旧值，清空最后一项时也必须显式提交空对象。
                modelMeta
            });
        } finally {
            submitInFlight.current = false;
            setSaving(false);
        }
    };

    return (
        <Modal
            title={isEdit ? '编辑模型提供方' : '添加模型提供方'}
            open={open}
            confirmLoading={saving}
            cancelButtonProps={{ disabled: saving }}
            onCancel={() => {
                if (!submitInFlight.current) onClose();
            }}
            onOk={() => form.submit()}
        >
            <Form<FormValues>
                disabled={saving}
                scrollToFirstError={{ block: 'center', focus: true }}
                onFinish={handleSubmit}
                form={form}
                layout="vertical"
                autoComplete="off"
                initialValues={{ kind: 'openai', models: [] }}
            >
                <div className="modal-form-grid">
                    <Form.Item
                        name="name"
                        label="名称"
                        extra="唯一标识，激活模型以「名称/模型名」引用它"
                        rules={[
                            { required: true, message: '请输入名称' },
                            { pattern: /^[a-zA-Z0-9_-]+$/, message: '仅支持字母、数字、下划线、连字符' }
                        ]}
                    >
                        <Input placeholder="openai-main" disabled={isEdit} />
                    </Form.Item>
                    <Form.Item name="kind" label="接入类型" rules={[{ required: true }]}>
                        <Select options={KIND_OPTIONS} />
                    </Form.Item>
                </div>

                <Form.Item name="baseURL" label="API 地址" rules={endpointRules}>
                    <Input placeholder={BASE_URL_PLACEHOLDER[kind]} autoComplete="url" />
                </Form.Item>
                <Form.Item
                    name="apiKey"
                    label="API Key"
                    rules={configured ? [] : [{ required: true, whitespace: true, message: '请输入 API Key' }]}
                    extra={configured ? '已配置密钥；留空表示保留原值，如需更换请重新输入' : undefined}
                >
                    <Input.Password
                        placeholder={configured ? '已配置（留空保留原值）' : 'sk-xxx'}
                        autoComplete="new-password"
                    />
                </Form.Item>
                <section className="modal-form-section">
                    <h3>模型配置</h3>
                    <Form.Item
                        name="models"
                        label="模型列表"
                        extra="输入模型名后回车添加，可用逗号分隔批量添加"
                        normalize={normalizeModels}
                    >
                        {/* 空格不能作分隔符：部分模型名本身含空格（如「Opus 5.5」），会被错误拆成两个模型 */}
                        <Select
                            mode="tags"
                            placeholder="gpt-4o、claude-sonnet-5-5、gemini-2.5-pro …"
                            tokenSeparators={[',', '，']}
                            open={false}
                        />
                    </Form.Item>
                    {models.length > 0 && (
                        <Form.Item
                            label="模型参数（选填）"
                            extra="单价按每百万 Token 填写，留空不估算。按标准输入和输出计价，不含缓存折扣和其他费用。"
                        >
                            {models.map((m) => (
                                <div key={m} style={{ marginBottom: 12 }}>
                                    <div style={{ marginBottom: 6, overflowWrap: 'anywhere' }}>{m}</div>
                                    <div
                                        style={{
                                            display: 'grid',
                                            gridTemplateColumns: 'minmax(0,1fr) minmax(0,1fr)',
                                            gap: 8
                                        }}
                                    >
                                        <Form.Item name={['modelMeta', m, 'contextWindow']} style={{ marginBottom: 8 }}>
                                            <InputNumber
                                                min={1}
                                                precision={0}
                                                style={{ width: '100%' }}
                                                aria-label={m + ' 上下文窗口'}
                                                placeholder="上下文窗口上限"
                                            />
                                        </Form.Item>
                                        <Form.Item
                                            name={['modelMeta', m, 'attachmentMode']}
                                            style={{ marginBottom: 8 }}
                                        >
                                            <Select
                                                allowClear
                                                aria-label={m + ' 附件限制'}
                                                placeholder="附件不限制"
                                                options={[
                                                    { label: '仅文本', value: 'text' },
                                                    { label: '文本和图片', value: 'image' }
                                                ]}
                                            />
                                        </Form.Item>
                                    </div>
                                    <div
                                        style={{
                                            display: 'grid',
                                            gridTemplateColumns: '86px minmax(0,1fr) minmax(0,1fr)',
                                            gap: 8
                                        }}
                                    >
                                        <Form.Item
                                            name={['modelMeta', m, 'pricing', 'currency']}
                                            style={{ marginBottom: 0 }}
                                        >
                                            <Select
                                                aria-label={m + ' 币种'}
                                                placeholder="CNY"
                                                options={[
                                                    { label: 'CNY', value: 'CNY' },
                                                    { label: 'USD', value: 'USD' }
                                                ]}
                                            />
                                        </Form.Item>
                                        {(['input', 'output'] as const).map((key) => (
                                            <Form.Item
                                                key={key}
                                                name={['modelMeta', m, 'pricing', key]}
                                                style={{ marginBottom: 0 }}
                                            >
                                                <InputNumber
                                                    min={0}
                                                    max={1e9}
                                                    style={{ width: '100%' }}
                                                    aria-label={m + (key === 'input' ? ' 输入单价' : ' 输出单价')}
                                                    placeholder={key === 'input' ? '输入单价' : '输出单价'}
                                                />
                                            </Form.Item>
                                        ))}
                                    </div>
                                </div>
                            ))}
                        </Form.Item>
                    )}
                </section>
            </Form>
        </Modal>
    );
}

export default ProviderForm;
