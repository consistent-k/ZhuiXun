import { useRequest } from 'ahooks';
import { Button, Select } from 'antd';
import { Search } from 'lucide-react';
import { useState } from 'react';
import { useNavigate } from 'react-router';

import { SUCCESS_CODE } from '@/constant/code';
import { fetchModelConfigApi } from '@/services/settings';
import { useChatStore } from '@/stores';
import { modelOptions, useModelStore } from '@/stores/modelStore';

export function ModelPicker({ disabled }: { disabled?: boolean }) {
    const id = useChatStore((s) => s.currentConversationId);
    const { config, byId, choose, sync } = useModelStore();
    const navigate = useNavigate();
    const { loading, error, refresh } = useRequest(
        async () => {
            const result = await fetchModelConfigApi();
            if (result.code !== SUCCESS_CODE || !result.data) throw new Error('模型配置加载失败');
            sync(result.data);
        },
        { refreshOnWindowFocus: true }
    );
    const options = modelOptions(config);
    const conv = useChatStore((s) => s.conversations.find((row) => row.id === id));
    const [saving, setSaving] = useState(false);
    const ref = conv ? conv.modelRef : id ? byId[id] : undefined;
    const current = ref || config?.activeModel;
    if (error)
        return (
            <Button type="text" onClick={refresh}>
                重试加载模型
            </Button>
        );
    if (!loading && !options.length)
        return (
            <Button type="text" onClick={() => navigate('/settings', { state: { tab: 'model' } })}>
                配置模型
            </Button>
        );
    return (
        <Select
            aria-label="当前会话模型"
            className="input-box-model"
            variant="borderless"
            loading={loading || saving}
            disabled={!id || disabled || !config || saving}
            value={ref ?? ''}
            popupMatchSelectWidth={320}
            showSearch={{ optionFilterProp: 'label', searchIcon: <Search /> }}
            options={[
                {
                    value: '',
                    label: '跟随默认 · ' + (config?.activeModel || '未设置'),
                    disabled: !options.some((o) => o.value === config?.activeModel && !o.disabled)
                },
                ...options
            ]}
            labelRender={() => (
                <span title={(ref ? '仅当前会话 · ' : '跟随默认 · ') + (current || '未设置')}>
                    {current?.slice(current.indexOf('/') + 1) || '选择模型'}
                </span>
            )}
            onChange={(value) => {
                if (!id) return;
                if (!conv) {
                    choose(id, value);
                    return;
                }
                setSaving(true);
                void useChatStore
                    .getState()
                    .setConversationModel(id, value || null)
                    .finally(() => setSaving(false));
            }}
        />
    );
}
