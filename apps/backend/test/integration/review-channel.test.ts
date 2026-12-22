import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { expect, it, vi, afterEach } from 'vitest';

import { TelegramChannel } from '../../../../packages/channel-telegram/src/index';
import { WeixinChannel } from '../../../../packages/channel-weixin/src/index';
import { processMessage } from '../../../../packages/channels-core/src/process-message';
import { safeDisplay } from '../../../cli/src/safe-display';
afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
});
it('终端展示清除 OSC 和控制字符', () => {
    const text = safeDisplay({ output: '\x1b]52;c;dGVzdA==\x07ok\x1b]8;;https://example.invalid\x07link\x1b]8;;\x07' });
    expect(text.output).toContain('ok');
    expect(text.output).not.toContain('\x1b');
    expect(text.output).not.toContain('\x07');
});
it('同一会话的下一条消息等上一条入库', async () => {
    const order: string[] = [];
    const runtime = {
        createLogger: () => ({ info: vi.fn() }),
        channelSessionId: () => 's',
        appendUserMessage: async (_: string, __: unknown, text: string) => {
            order.push(text);
        },
        appendAssistantMessage: async () => {
            order.push('reply');
        },
        loadHistory: async () => [],
        recordStream: vi.fn(),
        emitEvent: vi.fn()
    };
    const send = (text: string) =>
        processMessage(
            {
                text,
                channelName: 'test',
                channelId: 'test',
                userId: 'u',
                abortSignal: new AbortController().signal,
                transport: { startTyping: () => () => {}, sendText: vi.fn(), sendNotification: vi.fn() }
            },
            {
                runtime,
                runAgent: async () => ({
                    toUIMessageStream: async function* () {
                        yield { type: 'text-delta', delta: 'ok' };
                    }
                })
            } as never
        );
    await Promise.all([send('a'), send('b')]);
    expect(order).toEqual(['a', 'reply', 'b', 'reply']);
});
it('Telegram 仅绑定者私聊可触发，微信拒绝不受信任地址', async () => {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), 'channel-review-'));
    vi.stubEnv('CHANNELS_USER_DIR', root);
    const processMessage = vi.fn(async () => {});
    const ctx = {
        runtime: { createLogger: () => ({ info: vi.fn(), warn: vi.fn(), error: vi.fn() }) },
        processMessage,
        sleep: vi.fn()
    } as never;
    const ctrl = new AbortController();
    const fetch = vi.fn(async () => {
        ctrl.abort();
        return Response.json({
            ok: true,
            result: [1, 2, 3].map((i) => ({
                update_id: i,
                message: {
                    from: { id: i === 1 ? 2 : 1, is_bot: false },
                    chat: { type: i === 2 ? 'group' : 'private', id: i === 1 ? 2 : 1 },
                    text: 'test'
                }
            }))
        });
    });
    vi.stubGlobal('fetch', fetch);
    try {
        await fs.writeFile(path.join(root, 'telegram.json'), JSON.stringify({ token: 'fixture', ownerId: '1' }));
        await new TelegramChannel(ctx).start({ abortSignal: ctrl.signal });
        expect(processMessage).toHaveBeenCalledOnce();
        for (const baseUrl of ['https://127.0.0.1', 'http://weixin.qq.com', 'https://evil.invalid']) {
            await fs.writeFile(
                path.join(root, 'weixin.json'),
                JSON.stringify({ token: 'fixture', baseUrl, userId: 'u' })
            );
            await expect(new WeixinChannel(ctx).start({ abortSignal: ctrl.signal })).rejects.toThrow('不可信');
        }
        expect(fetch).toHaveBeenCalledOnce();
    } finally {
        await fs.rm(root, { recursive: true, force: true });
    }
});
it('CLI 保存非 JSON 错误状态', async () => {
    const { Api } = await import('../../../cli/src/client');
    vi.stubGlobal(
        'fetch',
        vi.fn(async () => new Response('upstream failed', { status: 502 }))
    );
    await expect(new Api('http://localhost').request('/mock')).rejects.toThrow('502');
});
