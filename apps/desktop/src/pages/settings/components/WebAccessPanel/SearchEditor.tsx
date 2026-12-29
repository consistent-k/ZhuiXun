import type { SearchKind, SearchMapping, SearchSettingsInput, SearchProviderView } from '@zhuixun/shared';
import { Form, Input, Select, Switch, Row, Col, Typography } from 'antd';
import { useState } from 'react';

import Modal from '@/components/Modal';

import { labels, nextSearchName } from './draft';

const fields = {
    queryField: '查询字段',
    resultsPath: '结果数组路径',
    title: '标题字段',
    url: '网址字段',
    snippet: '摘要字段'
} as const;
const defaults: SearchMapping = {
    method: 'POST',
    auth: 'bearer',
    queryField: 'query',
    resultsPath: 'results',
    title: 'title',
    url: 'url',
    snippet: 'content'
};
type Draft = SearchSettingsInput['providers'][number];
export function SearchEditor({
    provider,
    names,
    busy,
    close,
    save
}: {
    provider?: SearchProviderView;
    names: string[];
    busy: boolean;
    close: () => void;
    save: (value: Draft) => Promise<void>;
}) {
    const [form] = Form.useForm<Draft>();
    const [kind, setKind] = useState<SearchKind>(provider?.kind ?? 'tavily');
    const custom = kind === 'custom';
    const address = custom || kind === 'searxng';
    const auth = Form.useWatch(['mapping', 'auth'], form) ?? provider?.mapping?.auth ?? defaults.auth;
    const endpoint = Form.useWatch('endpoint', form) ?? provider?.endpoint ?? '';
    const keep =
        provider?.configured &&
        provider.kind === kind &&
        (!address || provider.endpoint === endpoint.trim()) &&
        (!custom || provider.mapping?.auth === auth);
    const keyRequired = kind !== 'searxng' && (!custom || auth !== 'none');
    const required = { required: true, whitespace: true, message: '请填写此项' };
    return (
        <Modal
            open
            title={provider ? '编辑搜索服务' : '添加搜索服务'}
            width={520}
            confirmLoading={busy}
            onCancel={() => {
                if (!busy) close();
            }}
            onOk={() => form.submit()}
        >
            <Form
                form={form}
                layout="vertical"
                disabled={busy}
                initialValues={{
                    kind,
                    name: provider?.name ?? nextSearchName(kind, names),
                    enabled: provider?.enabled ?? true,
                    endpoint: provider?.endpoint ?? '',
                    mapping: provider?.mapping ?? defaults
                }}
                onFinish={(v) =>
                    save({
                        id: provider?.id ?? crypto.randomUUID(),
                        enabled: v.enabled,
                        kind,
                        name: custom ? v.name.trim() : (provider?.name ?? nextSearchName(kind, names)),
                        endpoint: address ? v.endpoint.trim() : (provider?.endpoint ?? ''),
                        mapping: custom ? v.mapping : undefined,
                        apiKey: keyRequired ? v.apiKey?.trim() || undefined : undefined
                    })
                }
            >
                <Form.Item name="kind" label="服务商">
                    <Select
                        disabled={busy || !!provider}
                        options={Object.entries(labels).map(([value, label]) => ({ value, label }))}
                        onChange={(next: SearchKind) => {
                            // 切换服务商不能沿用上一家的密钥或地址。
                            form.resetFields(['apiKey', 'endpoint', 'mapping']);
                            form.setFieldsValue({
                                name: nextSearchName(next, names),
                                endpoint: '',
                                apiKey: '',
                                mapping: { ...defaults }
                            });
                            setKind(next);
                        }}
                    />
                </Form.Item>
                {custom && (
                    <Form.Item
                        name="name"
                        label="服务名称"
                        rules={[
                            required,
                            {
                                validator: (_, value: string) =>
                                    names.includes(value?.trim())
                                        ? Promise.reject(Error('名称已存在，请更换名称'))
                                        : Promise.resolve()
                            }
                        ]}
                    >
                        <Input maxLength={60} />
                    </Form.Item>
                )}
                {address && (
                    <Form.Item
                        label="接口地址"
                        name="endpoint"
                        rules={[
                            required,
                            { pattern: /^https:\/\/[^\s?#]+$/, message: '请输入不含查询参数的 HTTPS 地址' }
                        ]}
                    >
                        <Input
                            placeholder="https://search.example.org/search"
                            onChange={() => form.setFieldValue('apiKey', '')}
                        />
                    </Form.Item>
                )}
                {custom && (
                    <Row gutter={12}>
                        <Col span={12}>
                            <Form.Item name={['mapping', 'method']} label="请求方式">
                                <Select options={['GET', 'POST'].map((value) => ({ value }))} />
                            </Form.Item>
                        </Col>
                        <Col span={12}>
                            <Form.Item name={['mapping', 'auth']} label="认证方式">
                                <Select
                                    options={[
                                        { value: 'none', label: '无需认证' },
                                        { value: 'bearer', label: 'Bearer' },
                                        { value: 'x-api-key', label: 'X-API-Key' }
                                    ]}
                                    onChange={() => form.setFieldValue('apiKey', '')}
                                />
                            </Form.Item>
                        </Col>
                    </Row>
                )}
                {provider?.configured && !keep && (
                    <Typography.Text type="warning">接口或认证方式已更改，保存将移除原密钥。</Typography.Text>
                )}
                {keyRequired && (
                    <Form.Item label="API Key" name="apiKey" rules={keep ? [] : [required]}>
                        <Input.Password
                            autoComplete="new-password"
                            placeholder={keep ? '留空保留已保存的密钥' : '输入服务商提供的密钥'}
                        />
                    </Form.Item>
                )}
                {custom && (
                    <Row gutter={12}>
                        {(Object.keys(fields) as Array<keyof typeof fields>).map((k) => (
                            <Col key={k} span={k === 'snippet' ? 24 : 12}>
                                <Form.Item name={['mapping', k]} label={fields[k]} rules={[required]}>
                                    <Input />
                                </Form.Item>
                            </Col>
                        ))}
                    </Row>
                )}
                <Form.Item name="enabled" valuePropName="checked" label="启用此服务">
                    <Switch />
                </Form.Item>
            </Form>
        </Modal>
    );
}
