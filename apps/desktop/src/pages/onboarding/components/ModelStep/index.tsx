import { useRequest } from 'ahooks';
import { Alert, App, Button, Form, Input, Select, Spin } from 'antd';
import { useRef, useState } from 'react';

import { ModelConnection } from '@/components/ModelConnection';
import { headerValues, type HeaderRow } from '@/components/ModelConnection/headers';
import { presetName } from '@/components/ModelConnection/presets';
import { SUCCESS_CODE } from '@/constant/code';
import { createProviderApi, fetchModelConfigApi, setActiveModelApi, testProviderApi } from '@/services';
import type { ProviderKind } from '@/services';
import { modelOptions } from '@/stores/modelStore';
import { providerEndpoints } from '@/utils/provider-endpoint';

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
    headerRows?: HeaderRow[];
    model: string;
}

/**
 * 引导第二步（必填闸口）：配置并激活一个模型 provider。
 * 挂载时探测后端已有激活模型，有则直接放行；否则需填写并保存后才放行。
 */
export function ModelStep({ onState, onSaving }: ModelStepProps) {
    const { message } = App.useApp();
    const [expand, setExpand] = useState(false);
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
                modelOptions(config).some((option) => !option.disabled && option.value === config.activeModel)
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
    const options = modelOptions(data.data);

    const selectModel = (ref: string) => {
        setExpand(false);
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
                    apiKey: values.apiKey?.trim(),
                    headers: headerValues(values.headerRows),
                    models: [model]
                });
                if (res.code !== SUCCESS_CODE || !res.data) return;
                // 新建与激活是两次写入。创建后立即切换到已保存项，激活失败只重试第二步。
                ref = `${values.name}/${model}`;
                mutate({ ...data, data: { ...data.data, providers: [...providers, res.data] } });
                setSelected(ref);
                onState('saved');
                setExpand(false);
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
                    aria-label="选择模型"
                    style={{ width: '100%' }}
                    disabled={saving || testing}
                    value={selected}
                    onChange={selectModel}
                    options={[...options, { label: '添加新服务商', value: '' }]}
                />
            ) : (
                <p className="onboarding-step-desc">选择服务商并填写模型 ID。使用自建网关时请选择自定义接口。</p>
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
                // 表单实例随新建页面一起卸载，防止重进后默认预设复用上一家的地址和密钥。
                <Form<ModelFormValues>
                    id="onboarding-model-form"
                    layout="vertical"
                    autoComplete="off"
                    disabled={saving}
                    initialValues={{
                        kind: 'openai',
                        name: presetName(
                            'OpenAI',
                            providers.map((p) => p.name)
                        ),
                        baseURL: providerEndpoints.openai
                    }}
                    scrollToFirstError={{ focus: true, block: 'center' }}
                    onFinish={save}
                    onFinishFailed={({ errorFields }) =>
                        setExpand(errorFields.some((e) => ['baseURL', 'name', 'kind'].includes(String(e.name[0]))))
                    }
                >
                    <ModelConnection
                        names={providers.map((p) => p.name)}
                        expand={expand}
                        setExpanded={setExpand}
                        resetModelOnSwitch
                    />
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
