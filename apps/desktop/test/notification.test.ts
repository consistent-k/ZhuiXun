import { expect, it, vi } from 'vitest';

import { deliverNotice, viewingAutomations } from '@/layouts/BasicLayout/notification';

it('等待系统回执期间焦点恢复，失败时立即补发一次', async () => {
    let focused = false;
    const show = vi.fn(),
        queue = vi.fn();
    const pending = deliverNotice(
        async () => false,
        () => focused,
        show,
        queue
    );
    focused = true;
    await pending;
    expect(show).toHaveBeenCalledTimes(1);
    expect(queue).not.toHaveBeenCalled();
});
it('后台 IPC 失败才排队，系统成功不重复送达', async () => {
    const show = vi.fn(),
        queue = vi.fn();
    await deliverNotice(
        async () => {
            throw Error('ipc');
        },
        () => false,
        show,
        queue
    );
    await deliverNotice(
        async () => true,
        () => true,
        show,
        queue
    );
    expect(queue).toHaveBeenCalledTimes(1);
    expect(show).not.toHaveBeenCalled();
});

it('只有前台任务中心才省略普通自动化通知', () => {
    expect(viewingAutomations('/automations', false)).toBe(false);
    expect(viewingAutomations('/automations', true)).toBe(true);
    expect(viewingAutomations('/chat/1', true)).toBe(false);
});
