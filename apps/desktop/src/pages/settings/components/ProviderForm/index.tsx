import { Collapse, Form, Input, Select } from 'antd';
import { useState } from 'react';

import Modal from '@/components/Modal';
import type { ProviderConfig, ProviderKind, ProviderView } from '@/services';
import { endpointRules, providerEndpoints } from '@/utils/provider-endpoint';

const kinds: Record<ProviderKind, string> = {
    openai: 'OpenAI',
    anthropic: 'Anthropic',
    google: 'Google Gemini',
    'openai-compatible': 'OpenAI 兼容'
};
const presets: Array<[string, string, ProviderKind, string]> = [
    ['OpenAI', 'OpenAI', 'openai', providerEndpoints.openai],
    ['Anthropic', 'Anthropic', 'anthropic', providerEndpoints.anthropic],
    ['Google Gemini', 'Gemini', 'google', providerEndpoints.google],
    ['DeepSeek', 'DeepSeek', 'openai-compatible', 'https://api.deepseek.com'],
    ['阿里云百炼', 'Bailian', 'openai-compatible', ''],
    ['火山引擎', 'Volcengine', 'openai-compatible', 'https://ark.cn-beijing.volces.com/api/v3'],
    ['智谱 AI', 'Zhipu', 'openai-compatible', 'https://open.bigmodel.cn/api/paas/v4'],
    ['Moonshot', 'Moonshot', 'openai-compatible', 'https://api.moonshot.cn/v1'],
    ['OpenRouter', 'OpenRouter', 'openai-compatible', 'https://openrouter.ai/api/v1'],
    ['自定义', '', 'openai-compatible', '']
];
type Connection = Omit<ProviderConfig, 'models' | 'modelMeta'>;
export function ProviderForm({
    provider,
    busy,
    close,
    save
}: {
    provider?: ProviderView;
    busy: boolean;
    close: () => void;
    save: (data: Connection) => void;
}) {
    const [form] = Form.useForm<Connection>();
    const [preset, setPreset] = useState(0);
    const custom = !!provider || !presets[preset][1];
    const bailian = !provider && presets[preset][1] === 'Bailian';
    const [expanded, setExpanded] = useState(false);
    const fields = (
        <>
            <Form.Item name="kind" label="接入协议">
                <Select
                    options={Object.entries(kinds).map(([value, label]) => ({ value, label }))}
                    onChange={(kind: ProviderKind) => form.setFieldValue('baseURL', providerEndpoints[kind])}
                />
            </Form.Item>
            <Form.Item name="baseURL" label="API 地址" rules={endpointRules}>
                <Input placeholder="https://example.com/v1" />
            </Form.Item>
        </>
    );
    return (
        <Modal
            open
            title={provider ? '编辑连接' : '添加提供方'}
            onCancel={close}
            confirmLoading={busy}
            onOk={() => form.submit()}
            okText={provider ? '保存' : '保存并获取模型'}
        >
            <Form
                form={form}
                layout="vertical"
                initialValues={provider ?? { name: 'OpenAI', kind: 'openai', baseURL: providerEndpoints.openai }}
                onFinishFailed={() => setExpanded(true)}
                onFinish={({ name, baseURL, kind, apiKey }) =>
                    save({ name, kind, baseURL: baseURL.trim(), apiKey: apiKey?.trim() || undefined })
                }
            >
                {!provider && (
                    <Form.Item label="提供方预设">
                        <Select
                            value={preset}
                            options={presets.map(([label], value) => ({ label, value }))}
                            onChange={(index) => {
                                setPreset(index);
                                const [, name, kind, baseURL] = presets[index];
                                form.setFieldsValue({ name, kind, baseURL, apiKey: '' });
                                setExpanded(false);
                            }}
                        />
                    </Form.Item>
                )}
                <Form.Item
                    label="提供方名称"
                    name="name"
                    rules={[
                        { required: true, message: '请输入名称' },
                        { pattern: /^[a-zA-Z0-9_-]+$/, message: '仅支持英文、数字、下划线和连字符' }
                    ]}
                >
                    <Input />
                </Form.Item>
                {bailian && (
                    <Form.Item label="北京地域工作空间 ID" required>
                        <Input
                            key={preset}
                            placeholder="输入 ID 自动填写 API 地址"
                            onChange={(e) =>
                                form.setFieldValue(
                                    'baseURL',
                                    /^[a-z0-9-]+$/i.test(e.target.value.trim())
                                        ? 'https://' +
                                              e.target.value.trim() +
                                              '.cn-beijing.maas.aliyuncs.com/compatible-mode/v1'
                                        : ''
                                )
                            }
                        />
                    </Form.Item>
                )}
                {custom && fields}
                <Form.Item
                    name="apiKey"
                    label="API Key"
                    rules={
                        provider?.configured ? [] : [{ required: true, whitespace: true, message: '请输入 API Key' }]
                    }
                >
                    <Input.Password
                        autoComplete="new-password"
                        placeholder={provider?.configured ? '已配置，留空保留现有密钥' : '请输入密钥'}
                    />
                </Form.Item>
                {!custom && (
                    <Collapse
                        ghost
                        activeKey={expanded ? ['connection'] : []}
                        onChange={(keys) => setExpanded(!!keys.length)}
                        items={[{ key: 'connection', label: '高级连接设置', children: fields, forceRender: true }]}
                    />
                )}
            </Form>
        </Modal>
    );
}
