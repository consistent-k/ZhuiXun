// @vitest-environment happy-dom
import type * as Antd from 'antd';
import { act, createElement, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { vi, expect, it } from 'vitest';

import { ChannelBindModal } from '@/pages/settings/components/ChannelPanel/ChannelBindModal';

const poll = vi.hoisted(() => vi.fn());
vi.mock('@/services', () => ({
    startChannelQrApi: async () => ({ code: 0, data: { sessionKey: 'id', qrcodeUrl: 'qr', message: 'scan' } }),
    pollChannelQrApi: poll
}));
vi.mock('@/components/Modal', () => ({ default: ({ children }: { children: ReactNode }) => children }));
vi.mock('antd', async (original) => ({
    ...(await original<typeof Antd>()),
    QRCode: () => createElement('span', {}, '二维码内容')
}));
it.each([true, false])('扫码文案不改变轮询，依赖 connected 和 terminal 结束，成功=%s', async (connected) => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    vi.useFakeTimers();
    const host = document.createElement('div');
    const root = createRoot(host);
    const onSuccess = vi.fn();
    poll.mockReset()
        .mockResolvedValueOnce({ code: 0, data: { connected: false, message: '上次失败，等待扫码' } })
        .mockResolvedValueOnce({ code: 0, data: { connected, terminal: !connected, message: 'Done' } });
    try {
        await act(async () =>
            root.render(
                createElement(ChannelBindModal, {
                    channel: { name: 'test', id: 'demo', supportsQr: true } as never,
                    onCancel: vi.fn(),
                    onTokenSubmit: vi.fn(),
                    onSuccess
                })
            )
        );
        expect(host.textContent).toContain('二维码内容');
        expect(host.textContent).toContain('重新获取二维码');
        await act(async () => {
            await vi.advanceTimersByTimeAsync(3000);
        });
        expect(poll).toHaveBeenCalledTimes(2);
        expect(onSuccess).toHaveBeenCalledTimes(connected ? 1 : 0);
        if (!connected) expect(host.textContent).not.toContain('二维码内容');
    } finally {
        act(() => root.unmount());
        vi.useRealTimers();
        vi.unstubAllGlobals();
    }
});
