import type { ApprovalMode } from '@zhuixun/shared';
import { useRequest } from 'ahooks';
import { App, Button, Dropdown, Tag, Typography, Flex } from 'antd';
import { Check, ChevronDown, ShieldCheck, TriangleAlert } from 'lucide-react';
import { useEffect, useState } from 'react';

import { fetchSandboxStatusApi } from '@/services/settings';
import { useChatStore } from '@/stores';
import { restoreApproval } from '@/stores/restoreApproval';
import { desktopApprovalBridge } from '@/utils/request';

import { sandboxWarning } from './sandbox-warning';

const modes: { key: ApprovalMode; label: string; description: string }[] = [
    { key: 'ask', label: '请求批准', description: '在工作区内执行，需要授权时询问你' },
    { key: 'auto-review', label: '帮我批准', description: '在相同范围内自动审查，必要时询问你' },
    { key: 'full-access', label: '完全访问权限', description: '解除沙盒，可访问本机文件并直接联网' }
];

export function ApprovalModePicker({ disabled, dangerMode }: { disabled?: boolean; dangerMode: boolean }) {
    const id = useChatStore((state) => state.currentConversationId);
    const selection = useChatStore((state) => (id ? state.approvalById[id] : undefined));
    const mode = selection?.mode ?? 'ask';
    const [confirming, setConfirming] = useState(false);
    const { message } = App.useApp();
    const bridge = desktopApprovalBridge();
    const restoring = !!id && !!bridge && !selection;
    useEffect(() => {
        if (id && restoring) void restoreApproval(id).catch(() => message.error('会话权限恢复失败，请重新选择'));
    }, [id, restoring, message]);
    const {
        data: status,
        error,
        loading
    } = useRequest(async () => (await fetchSandboxStatusApi()).data, {
        cacheKey: 'sandbox-capability',
        staleTime: 60000
    });
    const warning = sandboxWarning(status, error, loading);
    const unavailable = mode !== 'full-access' && !!warning;
    const active = modes.find((item) => item.key === mode)!;

    async function select(key: string) {
        if (!id || key === mode) return;
        setConfirming(true);
        try {
            if (key === 'ask' || key === 'auto-review') {
                await bridge?.restrict(id, key);
                useChatStore.getState().setApproval(id, { mode: key });
            } else if (key === 'full-access' && bridge) {
                const grant = await bridge.grant(id);
                if (grant) useChatStore.getState().setApproval(id, { mode: key, grant });
            }
        } catch {
            message.error('无法保存会话权限，请重试');
        } finally {
            setConfirming(false);
        }
    }

    if (dangerMode) {
        return (
            <Tag className="danger-warning" title="启动参数已启用危险审批模式" color="error" icon={<TriangleAlert />}>
                危险模式
            </Tag>
        );
    }

    return (
        <Dropdown
            trigger={['click']}
            disabled={disabled || confirming || restoring || !id}
            menu={{
                selectable: true,
                selectedKeys: [mode],
                items: modes.map(({ key, label, description }) => ({
                    key,
                    disabled: key === 'full-access' && !bridge,
                    label: (
                        <Flex align="center" gap={12} justify="space-between" style={{ paddingBlock: 4 }}>
                            <div>
                                <div>{label}</div>
                                <Typography.Text type="secondary" style={{ fontSize: 12 }}>
                                    {key === 'full-access' && !bridge
                                        ? '需要连接桌面应用内置后端'
                                        : key !== 'full-access' && warning
                                          ? warning
                                          : description}
                                </Typography.Text>
                            </div>
                            {key === mode && <Check aria-hidden />}
                        </Flex>
                    )
                })),
                onClick: ({ key }) => void select(key)
            }}
        >
            <Button
                size="small"
                type="text"
                danger={mode === 'full-access'}
                loading={confirming || restoring}
                disabled={disabled || !id}
                title={unavailable ? warning : active.description}
                icon={mode === 'full-access' || unavailable ? <TriangleAlert /> : <ShieldCheck />}
                aria-label={`权限模式：${active.label}`}
                aria-haspopup="menu"
            >
                <span className="approval-label">{active.label}</span> <ChevronDown />
            </Button>
        </Dropdown>
    );
}
