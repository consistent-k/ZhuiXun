import { useRequest } from 'ahooks';
import { Alert, Button, Checkbox, Flex, Input, Spin, Typography } from 'antd';
import { CircleX } from 'lucide-react';
import { useState } from 'react';

import Modal from '@/components/Modal';
import { discoverModelsApi, type ProviderView } from '@/services';

export function AddModels({
    provider,
    busy,
    first,
    close,
    save
}: {
    provider: ProviderView;
    busy: boolean;
    first: boolean;
    close: () => void;
    save: (ids: string[]) => void;
}) {
    const { data, loading, refresh } = useRequest(
        async () => (await discoverModelsApi(provider.name)).data ?? { models: [], error: '获取失败' }
    );
    const [search, setSearch] = useState('');
    const [selected, setSelected] = useState<string[]>([]);
    const [manual, setManual] = useState('');
    const existing = new Set(provider.models);
    const visible = (data?.models ?? []).filter((id) => id.toLowerCase().includes(search.trim().toLowerCase()));
    const available = visible.filter((id) => !existing.has(id));
    const ids = [...new Set([...selected, ...manual.split(/[,，\n]/).map((s) => s.trim())])].filter(
        (id) => id && !existing.has(id)
    );
    return (
        <Modal
            open
            title={'添加模型 · ' + provider.name}
            confirmLoading={busy}
            onCancel={close}
            okText={'添加选中模型 (' + ids.length + ')'}
            okButtonProps={{ disabled: !ids.length }}
            onOk={() => save(ids)}
        >
            <Flex vertical gap={12}>
                <Flex gap={8}>
                    <Input
                        allowClear={{ clearIcon: <CircleX /> }}
                        placeholder="搜索模型 ID"
                        value={search}
                        onChange={(e) => setSearch(e.target.value)}
                    />
                    <Button loading={loading} onClick={refresh}>
                        刷新列表
                    </Button>
                </Flex>
                {loading ? (
                    <Spin />
                ) : (
                    <>
                        {data?.error && <Alert type="warning" title={data.error + '，可手动填写模型 ID'} />}
                        {visible.length ? (
                            <>
                                <Flex align="center" justify="space-between">
                                    <Typography.Text type="secondary">可添加 {available.length} 个</Typography.Text>
                                    <Flex>
                                        <Button
                                            type="link"
                                            onClick={() => setSelected([...new Set([...selected, ...available])])}
                                        >
                                            {search ? '全选搜索结果' : '全选'}
                                        </Button>
                                        <Button type="text" onClick={() => setSelected([])}>
                                            清空选择
                                        </Button>
                                    </Flex>
                                </Flex>
                                <Flex
                                    vertical
                                    gap={8}
                                    style={{ maxHeight: 240, overflow: 'auto', overflowWrap: 'anywhere' }}
                                >
                                    {visible.map((id) => (
                                        <Checkbox
                                            key={id}
                                            disabled={existing.has(id)}
                                            checked={existing.has(id) || selected.includes(id)}
                                            onChange={(e) =>
                                                setSelected(
                                                    e.target.checked
                                                        ? [...selected, id]
                                                        : selected.filter((v) => v !== id)
                                                )
                                            }
                                        >
                                            {id}
                                            {existing.has(id) && ' · 已添加'}
                                        </Checkbox>
                                    ))}
                                </Flex>
                            </>
                        ) : (
                            !data?.error && (
                                <Typography.Text type="secondary">
                                    {search ? '没有匹配的模型' : '未获取到模型，请手动添加'}
                                </Typography.Text>
                            )
                        )}
                    </>
                )}
                <label htmlFor="manual-models">手动添加</label>
                <Input.TextArea
                    id="manual-models"
                    rows={3}
                    placeholder="输入模型 ID，用逗号或换行分隔，自动去重"
                    value={manual}
                    onChange={(e) => setManual(e.target.value)}
                />
                {first && ids.length > 0 && (
                    <Typography.Text type="secondary">将自动设为默认模型 · {ids[0]}</Typography.Text>
                )}
            </Flex>
        </Modal>
    );
}
