import { useRequest } from 'ahooks';
import { Alert, App, Button, Form, Input, Select, Spin } from 'antd';
import { useRef, useState } from 'react';

import { SUCCESS_CODE } from '@/constant/code';
import { createProviderApi, fetchModelConfigApi, setActiveModelApi, testProviderApi } from '@/services';
import type { ProviderKind } from '@/services';
import { endpointRules, providerEndpoints } from '@/utils/provider-endpoint';

interface ModelStepProps {
    /** 向父级上报模型是否就绪（已存在激活模型或本次创建并激活成功），用于控制推进闸口 */
    onSaving: (saving: boolean) => void;
    onState: (state: 'new' | 'saved' | 'active') => void;
}

interface ModelFormValues {
    name: string;
    kind: ProviderKind;
    baseURL: string;
    apiKey: string;
    model: string;
}

const KIND_OPTIONS = [
    { value: 'openai', label: 'OpenAI（原生）' },
    { value: 'anthropic', label: 'Anthropic（原生）' },
    { value: 'google', label: 'Google Gemini（原生）' },
    { value: 'openai-compatible', label: 'OpenAI 兼容接口' }
];

/**
 * 引导第二步（必填闸口）：配置并激活一个模型 provider。
 * 挂载时探测后端已有激活模型，有则直接放行；否则需填写并保存后才放行。
 */
export function ModelStep({ onState, onSaving }: ModelStepProps) {
    const { message } = App.useApp();
    const [form] = Form.useForm<ModelFormValues>();
    const addresses = useRef({ ...providerEndpoints });
    const previousKind = useRef<ProviderKind>('openai');
    const [active, setActive] = useState('');
    const [selected, setSelected] = useState('');
    const [saving, setSaving] = useState(false);
    const submitting = useRef(false);
    const { data, loading, refresh, mutate } = useRequest(fetchModelConfigApi, {
        onSuccess: (res) => {
            // 删除模型后可能残留失效引用，只有仍在列表中的模型才允许继续。
            const config = res.code === SUCCESS_CODE ? res.data : undefined;
            const ref =
                config?.activeModel &&
                config.providers.some((provider) =>
                    provider.models.some((model) => `${provider.name}/${model}` === config.activeModel)
                )
                    ? config.activeModel
                    : '';
            setActive(ref);
            setSelected(ref);
            onState(ref ? 'active' : 'new');
        }
    });

    const { loading: testing, run: runTest } = useRequest(
        async (ref: string) => {
            const slash = ref.indexOf('/');
            const res = await testProviderApi(ref.slice(0, slash), { model: ref.slice(slash + 1) });
            if (res.code !== SUCCESS_CODE) return;
            if (res.data?.ok) message.success('连接成功');
            else message.error(`连接失败：${res.data?.error || '未知错误'}`);
        },
        { manual: true }
    );

    if (loading)
        return (
            <div role="status">
                <Spin size="small" /> 正在读取模型配置…
            </div>
        );
    if (data?.code !== SUCCESS_CODE || !data.data) {
        return (
            <Alert type="error" showIcon title="无法读取模型配置" action={<Button onClick={refresh}>重试</Button>} />
        );
    }

    const providers = data.data.providers;
    const options = providers.flatMap((p) => p.models.map((model) => `${p.name}/${model}`));

    const selectModel = (ref: string) => {
        setSelected(ref);
        onState(!ref ? 'new' : ref === active ? 'active' : 'saved');
    };

    const save = async (values?: ModelFormValues) => {
        if (submitting.current) return;
        submitting.current = true;
        setSaving(true);
        onSaving(true);
        try {
            let ref = selected;
            if (values) {
                const model = values.model.trim();
                const res = await createProviderApi({
                    name: values.name,
                    kind: values.kind,
                    baseURL: values.baseURL.trim(),
                    apiKey: values.apiKey.trim(),
                    models: [model]
                });
                if (res.code !== SUCCESS_CODE || !res.data) return;
                // 新建与激活是两次写入。创建后立即切换到已保存项，激活失败只重试第二步。
                ref = `${values.name}/${model}`;
                mutate({ ...data, data: { ...data.data, providers: [...providers, res.data] } });
                setSelected(ref);
                onState('saved');
                form.resetFields();
                addresses.current = { ...providerEndpoints };
                previousKind.current = 'openai';
            }
            const result = await setActiveModelApi(ref);
            if (result.code !== SUCCESS_CODE) return;
            setActive(ref);
            onState('active');
            message.success('已激活模型');
        } finally {
            submitting.current = false;
            setSaving(false);
            onSaving(false);
        }
    };

    return (
        <div className="onboarding-step onboarding-model">
            <h2 className="onboarding-step-title">配置 AI 模型</h2>
            {options.length > 0 ? (
                <Select
                    autoFocus
                    aria-label="选择模型"
                    style={{ width: '100%' }}
                    disabled={saving || testing}
                    value={selected}
                    onChange={selectModel}
                    options={[
                        ...options.map((ref) => ({ label: ref, value: ref })),
                        { label: '添加新服务商', value: '' }
                    ]}
                />
            ) : (
                <p className="onboarding-step-desc">
                    选择服务商使用的接口类型。使用 OpenRouter 等兼容服务时，请选择「OpenAI 兼容接口」。
                </p>
            )}

            {selected ? (
                <>
                    <div className="onboarding-model-actions">
                        {selected !== active && (
                            <Button type="primary" loading={saving} disabled={testing} onClick={() => void save()}>
                                激活模型
                            </Button>
                        )}
                        <Button loading={testing} disabled={saving} onClick={() => runTest(selected)}>
                            测试连接
                        </Button>
                    </div>
                    <Alert
                        showIcon
                        type={selected === active ? 'success' : 'info'}
                        title={selected === active ? '模型已激活，可以继续' : '模型已保存，请激活后继续'}
                    />
                </>
            ) : (
                <Form
                    id="onboarding-model-form"
                    form={form}
                    layout="vertical"
                    autoComplete="off"
                    disabled={saving}
                    initialValues={{
                        kind: 'openai',
                        name: providers.length ? '' : 'default',
                        baseURL: providerEndpoints.openai
                    }}
                    scrollToFirstError={{ focus: true, block: 'center' }}
                    onFinish={save}
                >
                    <Form.Item
                        name="name"
                        label="服务商名称"
                        extra="用于本地区分不同配置，例如 work 或 personal。"
                        rules={[
                            { required: true, message: '请输入服务商名称' },
                            { pattern: /^[a-zA-Z0-9_-]+$/, message: '仅支持字母、数字、下划线和连字符' },
                            {
                                validator: (_, name) =>
                                    providers.some((p) => p.name === name)
                                        ? Promise.reject(new Error('该名称已使用，请选择已有模型或更换名称'))
                                        : Promise.resolve()
                            }
                        ]}
                    >
                        <Input autoFocus placeholder="例如 default" />
                    </Form.Item>
                    <Form.Item name="kind" label="接入类型" rules={[{ required: true }]}>
                        <Select
                            options={KIND_OPTIONS}
                            onChange={(kind: ProviderKind) => {
                                // 各协议地址独立保留，切换回来时不覆盖用户手填的网关。
                                addresses.current[previousKind.current] = form.getFieldValue('baseURL') ?? '';
                                previousKind.current = kind;
                                form.setFieldValue('baseURL', addresses.current[kind]);
                                form.setFieldValue('apiKey', '');
                            }}
                        />
                    </Form.Item>
                    <Form.Item
                        name="baseURL"
                        label="API 地址"
                        rules={endpointRules}
                        extra="填写服务商的基础地址，无需追加 /chat/completions。切换接入类型会清空密钥。"
                    >
                        <Input placeholder="https://api.openai.com/v1" autoComplete="url" />
                    </Form.Item>
                    <Form.Item
                        name="apiKey"
                        label="API Key"
                        rules={[{ required: true, whitespace: true, message: '请输入 API Key' }]}
                    >
                        <Input.Password placeholder="输入服务商提供的密钥" autoComplete="new-password" />
                    </Form.Item>
                    <Form.Item
                        name="model"
                        label="模型名称"
                        extra="填写服务商控制台中的模型 ID，保留大小写和版本号。"
                        rules={[{ required: true, whitespace: true, message: '请输入模型名称' }]}
                    >
                        <Input placeholder="输入服务商提供的模型名称" />
                    </Form.Item>
                </Form>
            )}
        </div>
    );
}

export default ModelStep;
