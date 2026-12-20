import http from 'node:http';
import type { AddressInfo } from 'node:net';

import { convertToModelMessages, generateText, type UIMessage } from 'ai';
import { expect, it } from 'vitest';

import { createModel } from '@/agent/model/provider';
import { normalizeAttachments } from '@/modules/chat/attachments/normalize';
import { saveAttachment } from '@/modules/chat/attachments/store';

import { setEnv } from '../helpers/env';
import { createTempData } from '../helpers/temp-data';

it('sends inline PDF, image and extracted text without local references to the compatible provider', async () => {
    const temp = await createTempData('zx-provider-attachments-');
    const restore = setEnv({ SESSIONS_USER_DIR: temp.sessions });
    let body = '';
    const server = http.createServer((req, res) => {
        req.setEncoding('utf8');
        req.on('data', (chunk) => {
            body += chunk;
        });
        req.on('end', () => {
            res.writeHead(200, { 'content-type': 'application/json' });
            res.end(
                JSON.stringify({
                    id: 'test',
                    model: 'mock',
                    created: 0,
                    object: 'chat.completion',
                    choices: [{ index: 0, message: { role: 'assistant', content: 'ok' }, finish_reason: 'stop' }]
                })
            );
        });
    });
    try {
        await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
        const baseURL = 'http://127.0.0.1:' + (server.address() as AddressInfo).port + '/v1';
        const model = createModel({ kind: 'openai-compatible', baseURL, apiKey: 'contract-only', modelName: 'mock' });
        const sid = 'current';
        const message: UIMessage = { id: 'm', role: 'user', parts: [] };
        for (const [filename, mediaType, content, session] of [
            ['report.pdf', 'application/pdf', '%PDF-1.4', sid],
            ['image.png', 'image/png', 'image-bytes', sid],
            ['notes.txt', 'text/plain', '本地笔记', sid],
            ['old.txt', 'text/plain', 'other-session-content', 'other']
        ]) {
            const { url } = await saveAttachment(session, { filename, mediaType, data: Buffer.from(content) });
            message.parts.push({ type: 'file', filename, mediaType, url });
        }
        const original = structuredClone(message);
        const messages = await convertToModelMessages(await normalizeAttachments([message], sid));
        const result = await generateText({ model, messages, maxRetries: 0 });
        expect(result.text).toBe('ok');
        expect(message).toEqual(original);
        expect(body).not.toContain('/api/chat/files/');
        expect(body).not.toContain('other-session-content');
        expect(body).toContain('已忽略 1');
        expect(body).toContain('本地笔记');
        for (const [mime, data] of [
            ['application/pdf', '%PDF-1.4'],
            ['image/png', 'image-bytes']
        ]) {
            expect(body).toContain('data:' + mime + ';base64,' + Buffer.from(data).toString('base64'));
        }
    } finally {
        restore();
        await new Promise<void>((resolve) => server.close(() => resolve()));
        await temp.cleanup();
    }
});
