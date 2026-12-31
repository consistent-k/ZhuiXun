import { Form } from 'antd';
import { useState } from 'react';

import Modal from '@/components/Modal';
import { ModelConnection } from '@/components/ModelConnection';
import { headerValues, type HeaderRow } from '@/components/ModelConnection/headers';
import { presetName } from '@/components/ModelConnection/presets';
import type { ProviderConfig, ProviderView } from '@/services';
import { providerEndpoints } from '@/utils/provider-endpoint';

type Connection = Omit<ProviderConfig, 'models' | 'modelMeta'>;
export function ProviderForm({
    names,
    provider,
    busy,
    close,
    save
}: {
    names: string[];
    provider?: ProviderView;
    busy: boolean;
    close: () => void;
    save: (data: Connection) => void;
}) {
    const [form] = Form.useForm<Connection & { headerRows?: HeaderRow[] }>();
    const [expanded, setExpanded] = useState(false);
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
                disabled={busy}
                initialValues={
                    provider ?? { name: presetName('OpenAI', names), kind: 'openai', baseURL: providerEndpoints.openai }
                }
                onFinishFailed={({ errorFields }) =>
                    setExpanded(errorFields.some((e) => ['baseURL', 'name', 'kind'].includes(String(e.name[0]))))
                }
                onFinish={({ name, baseURL, kind, apiKey, headerRows }) =>
                    save({
                        name,
                        kind,
                        headers: headerValues(headerRows),
                        baseURL: baseURL.trim(),
                        apiKey: apiKey?.trim() || undefined
                    })
                }
            >
                <ModelConnection provider={provider} names={names} expand={expanded} setExpanded={setExpanded} />
            </Form>
        </Modal>
    );
}
