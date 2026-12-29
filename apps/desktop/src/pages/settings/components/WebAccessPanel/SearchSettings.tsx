import type { SearchSettingsInput, SearchProviderView } from '@zhuixun/shared';
import { useRequest } from 'ahooks';
import { App, Button, Flex, Popconfirm, Select, Switch, Tag, Typography } from 'antd';
import { Plus } from 'lucide-react';
import { useState } from 'react';

import { LoadFailure, LoadingState } from '@/components/ContentState';
import { SUCCESS_CODE } from '@/constant/code';
import { fetchSearchSettingsApi, testSearchApi, updateSearchSettingsApi } from '@/services';

import { withProviders, labels } from './draft';
import { SearchEditor } from './SearchEditor';

export function SearchSettings({ webEnabled, webDirty }: { webEnabled: boolean; webDirty: boolean }) {
    const { message } = App.useApp();
    const [editor, setEditor] = useState<SearchProviderView | 'new'>();
    const [busy, setBusy] = useState('');
    const { data, error, loading, refresh, mutate } = useRequest(async () => {
        const res = await fetchSearchSettingsApi();
        if (res.code !== SUCCESS_CODE || !res.data) throw Error();
        return res.data;
    });
    if (error) return <LoadFailure title="搜索服务加载失败" retry={refresh} loading={loading} />;
    if (!data) return <LoadingState />;
    const { providers, ...settings } = data;
    const choices = providers.filter((p) => p.enabled).map((p) => ({ value: p.id, label: p.name }));
    const rows = providers.map(({ configured: _, ...p }) => p);
    const locked = !!busy;
    async function save(patch: Partial<SearchSettingsInput>) {
        if (locked) return;
        setBusy('saving');
        try {
            const res = await updateSearchSettingsApi({ ...settings, providers: rows, ...patch });
            if (res.code === 409) {
                setEditor(undefined);
                refresh();
                message.warning('搜索配置已变更，已重新加载，请重新编辑');
                return;
            }
            if (res.code === SUCCESS_CODE && res.data) {
                mutate(res.data);
                setEditor(undefined);
                message.success('搜索设置已保存，下一轮对话生效');
            }
        } finally {
            setBusy('');
        }
    }
    async function test(id: string) {
        setBusy('test:' + id);
        try {
            const res = await testSearchApi(id);
            if (res.code === SUCCESS_CODE && res.data) {
                const r = res.data;
                message[r.ok ? 'success' : 'error'](r.detail + ' · ' + r.ms + ' ms');
            }
        } finally {
            setBusy('');
        }
    }
    const add = (
        <Button
            icon={<Plus />}
            type={providers.length ? 'default' : 'primary'}
            disabled={locked || providers.length >= 8}
            onClick={() => setEditor('new')}
        >
            添加搜索服务
        </Button>
    );
    return (
        <>
            <div className="web-access-row">
                <div>
                    <div className="web-access-title">启用网页搜索</div>
                    <div className="web-access-hint">
                        {webDirty
                            ? '请先保存或撤销「网页读取」中的修改，再测试搜索服务。'
                            : !webEnabled
                              ? '请在「网页读取」中允许网页访问并保存，搜索和测试才可用。'
                              : !choices.length
                                ? '添加并启用服务后即可开启搜索。'
                                : '仅向搜索服务发送查询词和筛选条件。'}
                    </div>
                </div>
                <Switch
                    aria-label="启用网页搜索"
                    disabled={locked || !choices.length}
                    checked={settings.enabled}
                    onChange={(enabled) => save({ enabled })}
                />
            </div>
            {!providers.length ? (
                <div className="web-empty">
                    <div className="web-access-title">尚未添加搜索服务</div>
                    <div className="web-access-hint">支持 Tavily、Brave Search、智谱、Exa、SearXNG 和自定义 API。</div>
                    {add}
                </div>
            ) : (
                <>
                    <div className="web-access-row web-services-head">
                        <span>默认服务</span>
                        <Select
                            className="search-default"
                            aria-label="默认服务"
                            options={choices}
                            placeholder="请先启用服务"
                            value={settings.defaultId || undefined}
                            disabled={locked || !choices.length}
                            onChange={(defaultId) => save({ defaultId })}
                        />
                        {add}
                    </div>
                    {providers.map((p, i) => (
                        <div key={p.id} className="web-access-row search-service">
                            <div className="search-name">
                                <Flex align="center" gap={6} wrap>
                                    <Typography.Text strong ellipsis>
                                        {p.name}
                                    </Typography.Text>
                                    {!p.enabled && <Tag>已停用</Tag>}
                                </Flex>
                                <div className="web-access-hint">
                                    {[
                                        p.kind === 'searxng' || p.mapping
                                            ? p.endpoint
                                            : p.name !== labels[p.kind] && labels[p.kind],
                                        p.configured && '密钥已配置'
                                    ]
                                        .filter(Boolean)
                                        .join(' · ')}
                                </div>
                            </div>
                            <Flex wrap gap={4}>
                                {settings.strategy === 'fallback' && i > 0 && (
                                    <Button
                                        disabled={locked}
                                        type="text"
                                        onClick={() => {
                                            const sorted = [...rows];
                                            sorted.splice(i - 1, 0, ...sorted.splice(i, 1));
                                            void save({ providers: sorted });
                                        }}
                                    >
                                        上移
                                    </Button>
                                )}
                                <Button
                                    disabled={locked || webDirty || !webEnabled}
                                    loading={busy === 'test:' + p.id}
                                    type="text"
                                    onClick={() => test(p.id)}
                                >
                                    测试连接
                                </Button>
                                <Button disabled={locked} type="text" onClick={() => setEditor(p)}>
                                    编辑
                                </Button>
                                <Popconfirm
                                    title={'删除「' + p.name + '」及其密钥？'}
                                    okText="删除"
                                    onConfirm={() =>
                                        save(
                                            withProviders(
                                                settings,
                                                rows.filter((r) => r.id !== p.id)
                                            )
                                        )
                                    }
                                >
                                    <Button disabled={locked} type="text" danger>
                                        删除
                                    </Button>
                                </Popconfirm>
                            </Flex>
                        </div>
                    ))}
                    <div className="web-access-hint">测试连接会发起一次查询，可能消耗服务额度。</div>
                    <details className="web-group">
                        <summary>
                            高级设置
                            <span>
                                {
                                    { single: '仅默认服务', fallback: '失败后切换', parallel: '并行搜索' }[
                                        settings.strategy
                                    ]
                                }{' '}
                                · {settings.limit} 条
                            </span>
                        </summary>
                        <div className="web-access-columns">
                            <label className="web-access-field">
                                搜索策略
                                <Select
                                    value={settings.strategy}
                                    disabled={locked}
                                    options={[
                                        { value: 'single', label: '仅默认服务' },
                                        { value: 'fallback', label: '失败后切换' },
                                        { value: 'parallel', label: '并行搜索并合并' }
                                    ]}
                                    onChange={(strategy) => save({ strategy })}
                                />
                            </label>
                            <label className="web-access-field">
                                默认结果数
                                <Select
                                    value={settings.limit}
                                    disabled={locked}
                                    options={Array.from({ length: 10 }, (_, i) => ({ value: i + 1 }))}
                                    onChange={(limit) => save({ limit })}
                                />
                            </label>
                        </div>
                        <div className="web-access-hint">
                            服务不可用或限定域名后无结果时会按顺序切换。并行搜索会同时查询所有启用的服务，同一服务的多个账号也会分别计费。
                        </div>
                    </details>
                </>
            )}
            {editor && (
                <SearchEditor
                    busy={locked}
                    provider={editor === 'new' ? undefined : editor}
                    names={providers.filter((p) => editor === 'new' || p.id !== editor.id).map((p) => p.name)}
                    close={() => setEditor(undefined)}
                    save={(p) =>
                        save(
                            withProviders(
                                settings,
                                editor === 'new' ? [...rows, p] : rows.map((row) => (row.id === p.id ? p : row))
                            )
                        )
                    }
                />
            )}
        </>
    );
}
