import { useRequest } from 'ahooks';
import { App, Button, Dropdown, Empty, Flex, Select, Tag, Typography } from 'antd';
import { Search, EllipsisVertical, Plus } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';

import { LoadFailure, LoadingState } from '@/components/ContentState';
import { BrandIcon } from '@/components/ModelConnection/BrandIcon';
import { SUCCESS_CODE } from '@/constant/code';
import {
    createProviderApi,
    deleteProviderApi,
    fetchModelConfigApi,
    setActiveModelApi,
    testProviderApi,
    updateProviderApi
} from '@/services';
import { useChatStore } from '@/stores/chatStore';
import { modelOptions, useModelStore } from '@/stores/modelStore';
import { saveModelChange } from '@/stores/reasoningStore';
import { localEndpoint } from '@/utils/provider-endpoint';

import { ProviderForm } from '../ProviderForm';

import { AddModels } from './AddModels';
import { ModelEditor } from './ModelEditor';
import { modes, windowLabel } from './parameters';
import { Removal } from './Removal';
import useStyles from './styles';

type Dialog = { type: 'create' | 'edit' | 'add' } | { type: 'settings'; id: string } | { type: 'remove'; id?: string };
type Probe = { running?: boolean; elapsed?: number; error?: string };
export function ModelProviderPanel() {
    const { message, modal } = App.useApp();
    const { styles, cx } = useStyles();
    const [selected, select] = useState('');
    const [dialog, show] = useState<Dialog>();
    const [saving, setSaving] = useState(false);
    const [results, setResults] = useState<Record<string, Probe>>({});
    const [batch, setBatch] = useState(false);
    const stop = useRef(false);
    useEffect(
        () => () => {
            stop.current = true;
        },
        []
    );
    const { data, loading, error, refresh, refreshAsync } = useRequest(
        async () => {
            const res = await fetchModelConfigApi();
            if (res.code !== SUCCESS_CODE || !res.data) throw new Error('模型配置加载失败');
            return res.data;
        },
        { refreshOnWindowFocus: true }
    );
    if (error) return <LoadFailure title="模型配置加载失败" loading={loading} retry={refresh} />;
    if (!data) return <LoadingState title="正在加载模型配置" />;
    const { providers, activeModel } = data;
    const options = modelOptions(data);
    const p =
        providers.find((v) => v.name === selected) ??
        providers.find((v) => activeModel?.startsWith(v.name + '/')) ??
        providers[0];
    const testing = batch || Object.values(results).some((v) => v.running);
    const locked = saving || testing;
    const close = () => show(undefined);
    async function commit(
        action: Promise<{ code: number }>,
        name = p?.name,
        thenAdd = false,
        rename?: { from: string; to: string }
    ) {
        setSaving(true);
        let saved = false;
        try {
            if ((await action).code !== SUCCESS_CODE) return;
            saved = true;
            close();
            select(name);
            const latest = await refreshAsync();
            useModelStore.getState().sync(latest, rename);
            if (dialog?.type === 'remove' || rename?.from !== rename?.to) await useChatStore.getState().refreshList();
            if (dialog?.type === 'edit' || dialog?.type === 'remove')
                setResults((prev) =>
                    Object.fromEntries(
                        Object.entries(prev).filter(([key]) =>
                            dialog.type === 'remove' && dialog.id
                                ? key !== p.name + '/' + dialog.id
                                : !key.startsWith(p.name + '/')
                        )
                    )
                );
            if (thenAdd) show({ type: 'add' });
            message.success('已保存');
        } catch {
            message.error(saved ? '配置刷新失败，请重新加载' : '配置保存失败，请重试');
        } finally {
            setSaving(false);
        }
    }
    function activate(ref: string) {
        if (ref !== activeModel) void commit(setActiveModelApi(ref), ref.split('/')[0]);
    }
    async function test(id: string) {
        const key = p.name + '/' + id;
        const set = (result: Probe) => setResults((prev) => ({ ...prev, [key]: result }));
        set({ running: true });
        const start = performance.now();
        try {
            const res = await testProviderApi(p.name, { model: id });
            set(
                res.data?.ok
                    ? { elapsed: Math.round(performance.now() - start) }
                    : { error: res.data?.error || '请求失败，请重试' }
            );
        } catch {
            set({ error: '请求失败，请重试' });
        }
    }
    function testAll() {
        modal.confirm({
            title: '测试全部模型？',
            content: '将依次向 ' + p.name + ' 的 ' + p.models.length + ' 个模型发送测试请求，可能产生费用。',
            okText: '开始测试',
            onOk: () => {
                stop.current = false;
                setBatch(true);
                void (async () => {
                    for (const id of p.models) {
                        if (stop.current) break;
                        await test(id);
                    }
                    setBatch(false);
                })();
            }
        });
    }
    const common = { busy: saving, close };
    const add = (
        <Button disabled={locked} icon={<Plus />} onClick={() => show({ type: 'create' })}>
            添加提供方
        </Button>
    );
    return (
        <div className={cx(styles.toString(), 'settings-page-provider-panel')}>
            <div className="settings-page-active-row">
                <span className="settings-page-active-label">默认模型</span>
                <Select
                    aria-label="默认模型"
                    className="settings-page-active-select"
                    placeholder="添加模型后可选择"
                    showSearch={{ optionFilterProp: 'label', searchIcon: <Search /> }}
                    disabled={locked || !options.length}
                    value={activeModel || undefined}
                    options={options}
                    onChange={activate}
                />
                {add}
            </div>
            {!p ? (
                <Empty description="添加提供方并选择模型，即可开始对话" />
            ) : (
                <div className="model-columns">
                    <nav className="provider-list" aria-label="提供方">
                        {providers.map((v) => (
                            <Button
                                key={v.name}
                                className="provider-item"
                                type="text"
                                aria-current={v === p}
                                disabled={saving || batch}
                                onClick={() => select(v.name)}
                            >
                                <BrandIcon provider={v} />
                                <Typography.Text ellipsis className="provider-label">
                                    {v.name}
                                </Typography.Text>
                                <span className="model-caption">{v.models.length}</span>
                            </Button>
                        ))}
                    </nav>
                    <Select
                        className="provider-dropdown"
                        aria-label="提供方"
                        value={p.name}
                        disabled={saving || batch}
                        onChange={select}
                        options={providers.map((v) => ({
                            label: (
                                <Flex gap={9} align="center">
                                    <BrandIcon provider={v} size={16} />
                                    {v.name} ({v.models.length})
                                </Flex>
                            ),
                            value: v.name
                        }))}
                    />
                    <section>
                        <Flex vertical className="model-connection" gap={6}>
                            <Flex justify="space-between" wrap align="center" gap={6}>
                                <Flex align="center" wrap gap={8}>
                                    <BrandIcon provider={p} />
                                    <strong>{p.name}</strong>
                                    <Tag>
                                        {p.configured
                                            ? '密钥已配置'
                                            : localEndpoint(p.kind, p.baseURL)
                                              ? '本机免密'
                                              : '未配置密钥'}
                                    </Tag>
                                </Flex>
                                <Flex>
                                    <Button type="text" disabled={locked} onClick={() => show({ type: 'edit' })}>
                                        编辑连接
                                    </Button>
                                    <Button
                                        type="text"
                                        danger
                                        disabled={locked}
                                        onClick={() => show({ type: 'remove' })}
                                    >
                                        删除
                                    </Button>
                                </Flex>
                            </Flex>
                            <span className="model-caption">
                                {p.kind} · {p.baseURL}
                            </span>
                        </Flex>
                        <Flex justify="space-between" align="center" wrap gap={8} style={{ marginTop: 22 }}>
                            <strong>模型 ({p.models.length})</strong>
                            <Flex gap={6}>
                                {batch ? (
                                    <Button
                                        onClick={() => {
                                            stop.current = true;
                                        }}
                                    >
                                        停止后续测试
                                    </Button>
                                ) : (
                                    <Button
                                        disabled={
                                            locked ||
                                            !p.models.length ||
                                            !(p.configured || localEndpoint(p.kind, p.baseURL))
                                        }
                                        onClick={testAll}
                                    >
                                        全部测试
                                    </Button>
                                )}
                                <Button
                                    type="primary"
                                    disabled={locked}
                                    icon={<Plus />}
                                    onClick={() => show({ type: 'add' })}
                                >
                                    添加模型
                                </Button>
                            </Flex>
                        </Flex>
                        {!p.models.length && (
                            <Empty
                                image={Empty.PRESENTED_IMAGE_SIMPLE}
                                description="获取可用模型列表，或手动输入模型 ID"
                            />
                        )}
                        {p.models.map((id) => {
                            const ref = p.name + '/' + id;
                            const meta = p.modelMeta?.[id];
                            const result = results[ref];
                            return (
                                <Flex
                                    className="model-row"
                                    key={id}
                                    wrap
                                    align="center"
                                    justify="space-between"
                                    gap={8}
                                >
                                    <Flex vertical gap={4} style={{ minWidth: 0 }}>
                                        <Flex align="center" wrap gap={6}>
                                            <BrandIcon model={id} size={16} />
                                            <strong>{id}</strong>
                                            {activeModel === ref && <Tag color="processing">默认</Tag>}
                                        </Flex>
                                        <div className="model-caption">
                                            上下文 {windowLabel(meta?.contextWindow)} ·{' '}
                                            {modes[meta?.attachmentMode ?? 'auto']} ·{' '}
                                            {result?.running ? (
                                                '测试中'
                                            ) : result?.error ? (
                                                <details style={{ display: 'inline-block', verticalAlign: 'top' }}>
                                                    <summary style={{ cursor: 'pointer' }}>
                                                        <Typography.Text type="danger">
                                                            {result.error.split('，')[0]}
                                                        </Typography.Text>
                                                    </summary>
                                                    {result.error}
                                                </details>
                                            ) : result?.elapsed != null ? (
                                                <Typography.Text type="success">
                                                    可用 {result.elapsed} ms
                                                </Typography.Text>
                                            ) : (
                                                '未测试'
                                            )}
                                        </div>
                                    </Flex>
                                    <Flex align="center" wrap>
                                        {activeModel !== ref && (
                                            <Button
                                                size="small"
                                                type="link"
                                                disabled={locked || !(p.configured || localEndpoint(p.kind, p.baseURL))}
                                                onClick={() => activate(ref)}
                                            >
                                                设为默认
                                            </Button>
                                        )}
                                        <Button
                                            size="small"
                                            type="text"
                                            disabled={
                                                batch || saving || !(p.configured || localEndpoint(p.kind, p.baseURL))
                                            }
                                            loading={result?.running}
                                            onClick={() => test(id)}
                                        >
                                            测试
                                        </Button>
                                        <Button
                                            size="small"
                                            type="text"
                                            disabled={locked}
                                            onClick={() => show({ type: 'settings', id })}
                                        >
                                            设置
                                        </Button>
                                        <Dropdown
                                            trigger={['click']}
                                            menu={{
                                                items: [
                                                    { key: 'copy', label: '复制 ID' },
                                                    { key: 'remove', label: '移除', danger: true, disabled: locked }
                                                ],
                                                onClick: ({ key }) => {
                                                    if (key === 'copy')
                                                        void navigator.clipboard.writeText(id).then(
                                                            () => message.success('已复制模型 ID'),
                                                            () => message.error('复制失败')
                                                        );
                                                    else show({ type: 'remove', id });
                                                }
                                            }}
                                        >
                                            <Button
                                                aria-label={id + ' 更多操作'}
                                                type="text"
                                                size="small"
                                                icon={<EllipsisVertical />}
                                            />
                                        </Dropdown>
                                    </Flex>
                                </Flex>
                            );
                        })}
                    </section>
                </div>
            )}
            {(dialog?.type === 'create' || dialog?.type === 'edit') && (
                <ProviderForm
                    names={providers.map((v) => v.name)}
                    {...common}
                    provider={dialog.type === 'edit' ? p : undefined}
                    save={(values) =>
                        dialog.type === 'edit'
                            ? commit(updateProviderApi(p.name, values), values.name, false, {
                                  from: p.name,
                                  to: values.name
                              })
                            : commit(createProviderApi({ ...values, models: [] }), values.name, true)
                    }
                />
            )}
            {dialog?.type === 'add' && (
                <AddModels
                    {...common}
                    provider={p}
                    first={!options.length}
                    save={(ids) => commit(updateProviderApi(p.name, { models: [...p.models, ...ids] }))}
                />
            )}
            {dialog?.type === 'settings' && (
                <ModelEditor
                    {...common}
                    id={dialog.id}
                    meta={p.modelMeta?.[dialog.id]}
                    detected={p.detectedReasoningEfforts?.[dialog.id] ?? p.reasoningEfforts?.[dialog.id] ?? []}
                    save={(meta) => commit(saveModelChange(p.name, dialog.id, { meta }))}
                />
            )}
            {dialog?.type === 'remove' && (
                <Removal
                    {...common}
                    provider={p}
                    id={dialog.id}
                    options={options}
                    active={activeModel}
                    remove={(next) =>
                        commit(
                            dialog.id
                                ? updateProviderApi(p.name, { models: p.models.filter((id) => id !== dialog.id) }, next)
                                : deleteProviderApi(p.name, next)
                        )
                    }
                />
            )}
        </div>
    );
}
