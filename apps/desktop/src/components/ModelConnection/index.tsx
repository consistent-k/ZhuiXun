import type { ProviderKind, ProviderView } from '@zhuixun/shared';
import { Collapse, Flex, Form, Input, Select, Typography } from 'antd';
import { useState } from 'react';

import { endpointRules, localEndpoint, providerEndpoints } from '@/utils/provider-endpoint';

import { HeaderFields } from './HeaderFields';
import { groups, presetName, presets, workspaceURL } from './presets';

const kinds: Record<ProviderKind, string> = {
    openai: 'OpenAI',
    anthropic: 'Anthropic',
    google: 'Google Gemini',
    'openai-compatible': 'OpenAI 兼容'
};
export function ModelConnection({
    provider,
    names,
    expand,
    setExpanded,
    resetModelOnSwitch
}: {
    provider?: ProviderView;
    names: string[];
    expand: boolean;
    setExpanded: (open: boolean) => void;
    resetModelOnSwitch?: boolean;
}) {
    const form = Form.useFormInstance();
    const [id, setId] = useState('OpenAI');
    const preset = presets.find((p) => p.name === id)!;
    const kind: ProviderKind = Form.useWatch('kind', form) ?? provider?.kind ?? preset.kind;
    const url: string = Form.useWatch('baseURL', form) ?? provider?.baseURL ?? preset.baseURL;
    const local = localEndpoint(kind, url);
    const insecure = /^http:\/\//i.test(url.trim()) && !localEndpoint('openai-compatible', url);
    const keep = provider?.configured && provider.kind === kind && provider.baseURL === url.trim();

    const manual = !!provider || !id;
    const workspaceId = Form.useWatch('workspace', form) ?? '';
    const workspace = !provider && id === 'Bailian';
    const expected = workspace ? workspaceURL(workspaceId) : preset.baseURL;
    const fields = (
        <>
            <Form.Item
                name="name"
                label="提供方名称"
                rules={[
                    { required: true, message: '请输入名称' },
                    { pattern: /^[a-zA-Z0-9_-]+$/, message: '仅支持英文、数字、下划线和连字符' },
                    {
                        validator: (_, name) =>
                            name !== provider?.name && names.includes(name)
                                ? Promise.reject(Error('该名称已使用'))
                                : Promise.resolve()
                    }
                ]}
            >
                <Input />
            </Form.Item>
            <Form.Item name="kind" label="接入协议">
                <Select
                    options={Object.entries(kinds).map(([value, label]) => ({ value, label }))}
                    onChange={(k: ProviderKind) =>
                        form.setFieldsValue({ baseURL: providerEndpoints[k], headerRows: [], apiKey: '' })
                    }
                />
            </Form.Item>
            <Form.Item name="baseURL" label="API 地址" rules={endpointRules}>
                <Input
                    placeholder="https://example.com/v1"
                    onChange={() => form.setFieldsValue({ apiKey: '', headerRows: [] })}
                />
            </Form.Item>
        </>
    );
    return (
        <>
            {!provider && (
                <Form.Item
                    label="提供方预设"
                    extra={
                        id && (
                            <Flex gap={12} wrap>
                                {preset.portal && (
                                    <Typography.Link target="_blank" rel="noreferrer" href={preset.portal}>
                                        获取密钥
                                    </Typography.Link>
                                )}
                                <Typography.Link target="_blank" rel="noreferrer" href={preset.docs}>
                                    官方文档
                                </Typography.Link>
                                {preset.group === '编程套餐' && (
                                    <Typography.Text type="secondary">
                                        仅用于套餐允许的交互场景，使用套餐专属密钥。
                                    </Typography.Text>
                                )}
                            </Flex>
                        )
                    }
                >
                    <Select
                        aria-label="提供方预设"
                        value={id}
                        showSearch={{
                            filterOption: (q, o) =>
                                [o?.label, o && 'value' in o ? o.value : ''].some((v) =>
                                    String(v ?? '')
                                        .toLowerCase()
                                        .includes(q.toLowerCase())
                                )
                        }}
                        options={groups}
                        onChange={(value: string) => {
                            const next = presets.find((p) => p.name === value)!;
                            // 切换供应商时清空密钥及关联输入，防止把原有凭据发送到其他地址。
                            form.setFieldsValue({
                                name: presetName(value, names),
                                kind: next.kind,
                                baseURL: next.baseURL,
                                headerRows: [],
                                apiKey: '',
                                workspace: ''
                            });
                            setId(value);
                            setExpanded(false);
                            if (resetModelOnSwitch) form.setFieldValue('model', '');
                        }}
                    />
                </Form.Item>
            )}
            {workspace && (
                <Form.Item
                    label="北京地域工作空间 ID"
                    name="workspace"
                    rules={[
                        {
                            validator: (_, v) =>
                                workspaceURL(v ?? '')
                                    ? Promise.resolve()
                                    : Promise.reject(Error('请填写有效的工作空间 ID'))
                        }
                    ]}
                >
                    <Input
                        placeholder="输入 ID 自动填写 API 地址"
                        onChange={(e) =>
                            form.setFieldsValue({ baseURL: workspaceURL(e.target.value), headerRows: [], apiKey: '' })
                        }
                    />
                </Form.Item>
            )}
            {manual && fields}
            <Form.Item
                name="apiKey"
                label={
                    !provider && id === 'Spark'
                        ? 'APIPassword'
                        : !provider && id === 'ModelScope'
                          ? '访问令牌'
                          : 'API Key'
                }
                rules={keep || local ? [] : [{ required: true, whitespace: true, message: '请输入密钥' }]}
                extra={
                    <>
                        {insecure && (
                            <Typography.Text type="warning">
                                远程 HTTP 连接会明文发送密钥和会话内容，请优先使用 HTTPS。
                            </Typography.Text>
                        )}
                        {provider?.configured && !keep ? (
                            <Typography.Text type="warning">
                                地址或协议已更改，保存将移除原密钥和自定义请求头。如需使用请重新填写。
                            </Typography.Text>
                        ) : !manual && url && (url.trim() !== expected || kind !== preset.kind) ? (
                            <Typography.Text type="warning">
                                当前请求地址为 {url}，协议为 {kind}
                            </Typography.Text>
                        ) : local ? (
                            '本机服务未开启鉴权时可留空。'
                        ) : undefined}
                    </>
                }
            >
                <Input.Password
                    autoComplete="new-password"
                    placeholder={keep ? '留空保留已保存的密钥' : local ? '可选' : '输入服务商提供的密钥'}
                />
            </Form.Item>
            <HeaderFields
                saved={provider?.kind === kind && provider.baseURL === url.trim() ? provider.headerNames : undefined}
            />
            {!manual && (
                <Collapse
                    ghost
                    activeKey={expand ? ['connection'] : []}
                    onChange={(keys) => setExpanded(!!keys.length)}
                    items={[{ key: 'connection', label: '高级连接设置', children: fields, forceRender: true }]}
                />
            )}
        </>
    );
}
