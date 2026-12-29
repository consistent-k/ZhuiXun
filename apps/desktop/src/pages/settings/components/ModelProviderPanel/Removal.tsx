import { Flex, Select } from 'antd';
import { Search } from 'lucide-react';
import { useState } from 'react';

import Modal from '@/components/Modal';
import type { ProviderView } from '@/services';
import type { modelOptions } from '@/stores/modelStore';

export function Removal({
    provider,
    id,
    options,
    active,
    busy,
    close,
    remove
}: {
    provider: ProviderView;
    id?: string;
    options: ReturnType<typeof modelOptions>;
    active?: string;
    busy: boolean;
    close: () => void;
    remove: (ref?: string) => void;
}) {
    const remaining = options
        .filter((o) => !o.disabled)
        .filter((o) => (id ? o.value !== provider.name + '/' + id : !o.value.startsWith(provider.name + '/')));
    const affected = active && !remaining.some((o) => o.value === active);
    const [selected, setNext] = useState<string>();
    const next = remaining.find((o) => o.value === selected)?.value ?? remaining[0]?.value;
    return (
        <Modal
            open
            title={id ? '移除模型' : '删除提供方'}
            okText="确认删除"
            okButtonProps={{ danger: true }}
            confirmLoading={busy}
            onCancel={close}
            onOk={() => remove(affected ? next : undefined)}
        >
            <Flex vertical gap={12}>
                <span style={{ overflowWrap: 'anywhere' }}>
                    {id
                        ? '将从 ' + provider.name + ' 移除 ' + id + ' 及其参数。'
                        : '将删除 ' + provider.name + ' 的密钥及全部 ' + provider.models.length + ' 个模型。'}
                </span>
                {affected &&
                    (remaining.length ? (
                        <>
                            <span>当前默认模型将被移除，请选择新的默认模型。</span>
                            <Select
                                showSearch={{ optionFilterProp: 'label', searchIcon: <Search /> }}
                                value={next}
                                options={remaining}
                                onChange={setNext}
                            />
                        </>
                    ) : (
                        <span>删除后将没有可用模型，需重新添加才能对话。</span>
                    ))}
            </Flex>
        </Modal>
    );
}
