import { useRequest } from 'ahooks';
import { Button, Input, type InputRef, Popover, Segmented } from 'antd';
import { Check, Layers, ChevronDown, LoaderCircle, Search, Settings2 } from 'lucide-react';
import { useRef, useState, useLayoutEffect } from 'react';
import { useNavigate } from 'react-router';

import { BrandIcon } from '@/components/ModelConnection/BrandIcon';
import { modelLabel } from '@/components/ModelConnection/modelBrand';
import { SUCCESS_CODE } from '@/constant/code';
import { fetchModelConfigApi } from '@/services/settings';
import { useChatStore } from '@/stores';
import { modelOptions, useModelStore } from '@/stores/modelStore';
import { reasoningSelection, saveReasoning, labels } from '@/stores/reasoningStore';

import { usePickerStyles } from './pickerStyles';

export function ModelPicker({ disabled }: { disabled?: boolean }) {
    const id = useChatStore((s) => s.currentConversationId);
    const { config, byId, choose, sync } = useModelStore();
    const navigate = useNavigate();
    const { styles } = usePickerStyles();
    const { loading, error, refresh } = useRequest(
        async () => {
            const baseline = useModelStore.getState().config;
            const result = await fetchModelConfigApi();
            if (result.code !== SUCCESS_CODE || !result.data) throw new Error('模型配置加载失败');
            return { baseline, data: result.data };
        },
        {
            refreshOnWindowFocus: true,
            onSuccess: ({ baseline, data }) => {
                // 切回窗口时的旧读取不能覆盖期间刚保存的强度或模型设置。
                if (useModelStore.getState().config === baseline) sync(data);
            }
        }
    );
    const options = modelOptions(config);
    const conv = useChatStore((s) => s.conversations.find((row) => row.id === id));
    const [saving, setSaving] = useState(false);
    const [open, setOpen] = useState(false);
    const trigger = useRef<HTMLButtonElement>(null);
    const search = useRef<InputRef>(null);
    const restore = useRef(false);
    // 只在选择或键盘取消时归还焦点，避免抢走外部点击目标的焦点。
    useLayoutEffect(() => {
        if (open) search.current?.focus();
        else if (restore.current) {
            restore.current = false;
            trigger.current?.focus();
        }
    }, [open]);
    const close = () => {
        restore.current = true;
        setOpen(false);
    };
    const [query, setQuery] = useState('');
    const ref = conv ? conv.modelRef : id ? byId[id] : undefined;
    const { current, model, options: levels, effort } = reasoningSelection(config, ref);
    const manage = () => navigate('/settings', { state: { tab: 'model' } });
    if (error)
        return (
            <Button type="text" size="small" onClick={refresh}>
                重试加载模型
            </Button>
        );
    if (!loading && !options.length)
        return (
            <Button type="text" size="small" onClick={manage}>
                配置模型
            </Button>
        );
    const locked = !id || disabled || !config || saving;
    const select = async (value: string) => {
        if (!id || locked) return;
        if (conv) {
            setSaving(true);
            try {
                if (!(await useChatStore.getState().setConversationModel(id, value || null))) return;
            } finally {
                setSaving(false);
            }
        } else choose(id, value);
        close();
    };
    const term = query.trim().toLowerCase();
    const filtered = options.filter(
        (o) =>
            o.label.toLowerCase().includes(term) ||
            modelLabel(o.value.slice(o.value.indexOf('/') + 1))
                .toLowerCase()
                .includes(term)
    );
    const steps = ['default' as const, ...levels];
    const providers = config?.providers ?? [];
    const active = providers.find((p) => current.startsWith(p.name + '/'));
    const ordered = active ? [active, ...providers.filter((p) => p !== active)] : providers;
    const defaultId = config?.activeModel?.split('/').slice(1).join('/');
    const title =
        (ref ? '当前会话 · ' : '跟随默认 · ') +
        (current || '未设置') +
        (levels.length ? ' · 推理强度 ' + labels[effort ?? 'default'] : '');
    const content = (
        <div
            className={styles.toString()}
            onKeyDown={(event) => {
                event.stopPropagation();
                if (event.key === 'Escape' && !event.nativeEvent.isComposing) close();
            }}
        >
            <Input
                ref={search}
                autoFocus
                prefix={<Search size={15} />}
                placeholder="搜索模型或服务商"
                aria-label="搜索模型"
                variant="borderless"
                className="model-search"
                allowClear
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                onPressEnter={(e) => {
                    if (!e.nativeEvent.isComposing && query.trim() && filtered.length === 1 && !filtered[0].disabled)
                        void select(filtered[0].value);
                }}
            />
            <div className="model-list">
                {!query.trim() && (
                    <button
                        type="button"
                        aria-pressed={!ref}
                        disabled={locked || !options.some((o) => o.value === config?.activeModel && !o.disabled)}
                        onClick={() => void select('')}
                    >
                        <Layers size={17} />
                        <span className="model-title">
                            跟随默认
                            <small title={config?.activeModel}>{defaultId ? modelLabel(defaultId) : '未设置'}</small>
                        </span>
                        {!ref && <Check />}
                    </button>
                )}
                {ordered.map((p) => {
                    const group = filtered.filter((o) => o.value.startsWith(p.name + '/'));
                    // 同组内精简后重名时保留原 ID，避免选错模型。
                    const seen = new Set<string>();
                    const duplicates = new Set<string>();
                    for (const id of p.models) {
                        const name = modelLabel(id).toLowerCase();
                        if (seen.has(name)) duplicates.add(name);
                        seen.add(name);
                    }
                    return group.length ? (
                        <section key={p.name} aria-label={p.name}>
                            <div className="provider-name">
                                <span>{p.name}</span>
                            </div>
                            {group.map((o) => {
                                const id = o.value.slice(p.name.length + 1);
                                const label = modelLabel(id);
                                const key = label.toLowerCase();
                                return (
                                    <button
                                        type="button"
                                        key={o.value}
                                        title={o.label}
                                        aria-pressed={ref === o.value}
                                        disabled={locked || o.disabled}
                                        onClick={() => void select(o.value)}
                                    >
                                        <BrandIcon model={id} />
                                        <span className="model-title">
                                            {duplicates.has(key) ? id : label}
                                            {o.disabled ? '（未配置密钥）' : ''}
                                        </span>
                                        {ref === o.value && <Check />}
                                    </button>
                                );
                            })}
                        </section>
                    ) : null;
                })}
                {!filtered.length && <div className="model-empty">未找到匹配的模型</div>}
            </div>
            {!!levels.length && (
                <div className="model-effort">
                    <div className="effort-title">推理强度</div>
                    <Segmented<(typeof steps)[number]>
                        block
                        aria-label="推理强度"
                        disabled={locked}
                        value={effort ?? 'default'}
                        options={steps.map((value) => ({ label: labels[value], value }))}
                        onChange={async (value) => {
                            if (locked) return;
                            setSaving(true);
                            try {
                                await saveReasoning(current, value === 'default' ? undefined : value);
                            } catch {
                                refresh();
                            } finally {
                                setSaving(false);
                            }
                        }}
                    />
                </div>
            )}
            <button type="button" disabled={saving} className="model-manage" onClick={manage}>
                <Settings2 />
                管理模型
            </button>
        </div>
    );
    return (
        <Popover
            trigger="click"
            placement="topRight"
            // 右对齐弹层默认只翻转，窄窗口两侧都放不下时需允许横向平移。
            align={{ overflow: { shiftX: true, adjustY: true } }}
            styles={{ container: { padding: 8, borderRadius: 16 } }}
            arrow={false}
            open={open && !disabled}
            onOpenChange={(next) => {
                setOpen(next);
                setQuery('');
            }}
            content={content}
            destroyOnHidden
        >
            <button
                type="button"
                ref={trigger}
                className="input-box-model"
                aria-label="当前会话模型"
                aria-expanded={open}
                title={title}
                disabled={locked}
            >
                {model && <BrandIcon model={model} size={16} />}
                <span className="model-name">{modelLabel(model) || '选择模型'}</span>
                {levels.length > 0 && <span className="effort-label">· {labels[effort ?? 'default']}</span>}
                {loading || saving ? <LoaderCircle size={14} /> : <ChevronDown size={14} />}
            </button>
        </Popover>
    );
}
