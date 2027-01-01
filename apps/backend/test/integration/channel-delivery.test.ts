import { getEventListeners } from 'node:events';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import type { ChannelContext } from '@zhuixun/channels-core';
import { afterEach, expect, it, vi } from 'vitest';

import { TelegramChannel } from '../../../../packages/channel-telegram/src/index';
import { WeixinChannel } from '../../../../packages/channel-weixin/src/index';
import { processMessage, sleep } from '../../../../packages/channels-core/src/process-message';

afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
});
async function delivery(
    platform: 'telegram' | 'weixin',
    text: string,
    respond: (body: Record<string, string>) => Response,
    end: 'finish' | 'abort' | 'error' | 'length' | 'eof' = 'finish'
) {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), 'channel-delivery-'));
    vi.stubEnv('CHANNELS_USER_DIR', root);
    const controller = new AbortController();
    const events: string[] = [],
        saved: string[] = [];
    let polls = 0,
        listeners = 0;
    const ctx: ChannelContext = {
        sleep: async () => {
            controller.abort();
        },
        processMessage,
        runtime: {
            channelSessionId: () => 'fixture',
            createLogger: () => ({ info: vi.fn(), warn: vi.fn(), error: vi.fn() }),
            appendUserMessage: async () => {},
            loadHistory: async () => [],
            recordStream: vi.fn(),
            appendAssistantMessage: async (_, s) => {
                saved.push(s);
            },
            emitEvent: (e) => {
                events.push(e.type);
            }
        },
        runAgent: async () => ({
            toUIMessageStream: async function* () {
                yield { type: 'text-delta', id: 'a', delta: text };
                if (end === 'error') yield { type: 'error', errorText: 'internal' };
                else if (end === 'abort') yield { type: 'abort' };
                else if (end !== 'eof') yield { type: 'finish', finishReason: end === 'length' ? 'length' : 'stop' };
            }
        })
    };
    vi.stubGlobal('fetch', async (url: string, opts: RequestInit) => {
        if (url.toLowerCase().endsWith('getupdates')) {
            polls++;
            if (polls === 6) {
                listeners = getEventListeners(controller.signal, 'abort').length;
                controller.abort();
            }
            if (platform === 'telegram')
                return Response.json({
                    ok: true,
                    result:
                        polls === 1
                            ? [
                                  {
                                      update_id: 1,
                                      message: { text: 'hi', from: { id: 1 }, chat: { id: 1, type: 'private' } }
                                  }
                              ]
                            : []
                });
            return Response.json({
                ret: 0,
                msgs: polls === 1 ? [{ from_user_id: '1', item_list: [{ type: 1, text_item: { text: 'hi' } }] }] : []
            });
        }
        if (url.includes('/msg/notify') || url.endsWith('sendChatAction')) return Response.json({ ok: true });
        return respond(JSON.parse(String(opts.body)));
    });
    try {
        await fs.writeFile(
            path.join(root, platform + '.json'),
            JSON.stringify({ token: 'fixture', ownerId: '1', baseUrl: 'https://weixin.qq.com', userId: '1' })
        );
        const channel = platform === 'telegram' ? new TelegramChannel(ctx) : new WeixinChannel(ctx);
        await channel.start({ abortSignal: controller.signal });
        return { events, saved, listeners };
    } finally {
        await fs.rm(root, { recursive: true, force: true });
    }
}

it.each(['abort', 'error', 'length', 'eof'] as const)('流终止 %s 不发送或保存半截回复', async (end) => {
    const send = vi.fn(() => Response.json({ ok: true }));
    const { events, saved } = await delivery('telegram', 'half', send, end);
    expect(saved).toEqual([]);
    expect(events).not.toContain('reply');
    expect(JSON.stringify(send.mock.calls)).not.toContain('half');
    if (end === 'abort') expect(send).not.toHaveBeenCalled();
});
it.each(['telegram', 'weixin'] as const)('%s 明确拒绝后不报告送达或重发', async (platform) => {
    const send = vi.fn(() => Response.json({ ok: false, ret: 1 }));
    expect((await delivery(platform, 'hello', send)).events).toEqual(['inbound', 'error']);
    expect(send).toHaveBeenCalledOnce();
});
it.each(['telegram', 'weixin'] as const)('%s 正常投递后轮询监听数量有界', async (platform) => {
    const result = await delivery(platform, 'hello', () => Response.json({ ok: true, ret: 0 }));
    expect(result.events).toEqual(['inbound', 'reply']);
    expect(result.listeners).toBeLessThanOrEqual(1);
});
it('长消息按原文安全切分，保留转义字符和完整表情', async () => {
    const text = '&'.repeat(819) + 'q**' + 'Z'.repeat(3273) + '😀' + 'Z'.repeat(823) + '**';
    const parts: string[] = [];
    const result = await delivery('telegram', text, (body) => {
        if (body.parse_mode) return Response.json({ ok: false, description: "can't parse entities" });
        parts.push(body.text);
        return Response.json({ ok: true });
    });
    expect(result.events).toContain('reply');
    expect(parts.join('')).toBe(text);
    expect(parts.every((p) => p.length > 0 && p.length <= 4096 && Buffer.from(p).toString() === p)).toBe(true);
});
it('Telegram 纯文本回退也必须成功', async () => {
    const send = vi.fn(() => Response.json({ ok: false, description: "can't parse entities" }));
    expect((await delivery('telegram', '**ok**', send)).events).toEqual(['inbound', 'error']);
    expect(send).toHaveBeenCalledTimes(2);
});
it('退避正常结束和中断均释放监听器', async () => {
    const c = new AbortController();
    await sleep(1, c.signal);
    expect(getEventListeners(c.signal, 'abort')).toHaveLength(0);
    const pending = sleep(500, c.signal);
    c.abort();
    await expect(pending).rejects.toThrow('aborted');
});
