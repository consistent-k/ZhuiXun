import type { CommandPartData, CommandSummary } from '@zhuixun/shared';
import { useLatest, useUnmountedRef } from 'ahooks';
import { App } from 'antd';
import { useCallback, useState } from 'react';
import { useNavigate } from 'react-router';

import { SUCCESS_CODE } from '@/constant/code';
import { compactConversationApi, expandCommandApi, fetchCommandsApi, type UploadedAttachment } from '@/services';
import { useChatStore } from '@/stores';
import { chatRegistry } from '@/stores/chatRegistry';
import { useComposerDraftStore } from '@/stores/composerDraftStore';

import { consumeCommandDraft, resolveCommand } from './resolve-command';

type SendFn = (content: string, attachments?: UploadedAttachment[], command?: CommandPartData) => Promise<void>;

/** 与后端 `parseCommandInvocation` 同口径：`/name` 后接空白或结束；`/path/to/file` 不算命令。 */
const COMMAND_RE = /^\/([a-z0-9][a-z0-9-]{0,31})(?=\s|$)([\s\S]*)$/;

export function parseSlashCommand(text: string): { name: string; args: string } | null {
    const match = COMMAND_RE.exec(text.trimStart());
    return match ? { name: match[1], args: match[2].trim() } : null;
}

function commandLine(c: CommandSummary): string {
    return `/${c.name}${c.argumentHint ? ` ${c.argumentHint}` : ''}${c.description ? ` —— ${c.description}` : ''}`;
}

/**
 * 输入框 slash 命令处理：内置 `/new` `/help` `/compact` 本地执行；用户命令发送前经后端展开，
 * 原文 + `data-command` 展开快照一起发送；未命中命令按普通文本发送（用户可能真的想发 `/path/to/file`）。
 */
export function useSlashCommand(send: SendFn, blocked: boolean) {
    const unavailable = useLatest(blocked);
    const unmounted = useUnmountedRef();
    const [expanding, setExpanding] = useState<Set<string>>(() => new Set());
    const currentId = useChatStore((s) => s.currentConversationId);
    const { message, modal } = App.useApp();
    const navigate = useNavigate();

    const runCompact = useCallback(
        async (instructions: string) => {
            const store = useChatStore.getState();
            const convId = store.currentConversationId;
            // 未落库的草稿会话没有可压缩的历史
            if (!convId || !store.conversations.some((c) => c.id === convId)) {
                message.info('当前对话还没有可压缩的内容');
                return;
            }
            if (store.compactingById[convId]) return;
            const status = chatRegistry.acquire(convId).status;
            if (status === 'streaming' || status === 'submitted') {
                message.warning('正在生成回复，请稍后再压缩');
                return;
            }
            store.setCompacting(convId, true);
            try {
                const res = await compactConversationApi(convId, instructions || undefined);
                if (res?.code !== SUCCESS_CODE || typeof res.data?.changed !== 'boolean') {
                    if (useChatStore.getState().currentConversationId === convId)
                        message.error(res?.code > 0 && res.message ? res.message : '上下文压缩失败，请重试');
                    return false;
                }
                if (!res.data.changed) {
                    if (useChatStore.getState().currentConversationId === convId) message.info('当前上下文无需压缩');
                    return true;
                }
                // 后端已把标记写入最后一条回复的 metadata：重拉消息即可渲染分隔条
                try {
                    await chatRegistry.reloadConversation(convId);
                } catch {
                    if (useChatStore.getState().currentConversationId === convId)
                        message.warning('上下文已压缩，但会话同步失败。');
                    return true;
                }
                if (useChatStore.getState().currentConversationId === convId)
                    message.success('上下文已压缩，下一轮对话将使用摘要');
                return true;
            } finally {
                useChatStore.getState().setCompacting(convId, false);
            }
        },
        [message]
    );

    const showHelp = useCallback(
        async (id: string) => {
            const res = await fetchCommandsApi(true);
            // 旧请求不能在新会话弹出帮助；加载失败也不能伪装成空列表。
            if (unmounted.current || useChatStore.getState().currentConversationId !== id) return false;
            const data = res?.code === SUCCESS_CODE ? res.data : undefined;
            if (!Array.isArray(data?.builtin) || !Array.isArray(data.user)) {
                message.error('命令列表加载失败，请重试');
                return false;
            }
            const lines = [
                ...data.builtin.map(commandLine),
                ...(data.user.length ? data.user.map(commandLine) : ['（暂无自定义命令，可在「设置 → 命令」中新建）'])
            ];
            modal.info({
                title: '可用命令',
                width: 560,
                content: (
                    <ul style={{ paddingLeft: 16, margin: 0 }}>
                        {lines.map((line) => (
                            <li key={line}>{line}</li>
                        ))}
                    </ul>
                )
            });
            return true;
        },
        [modal, message, unmounted]
    );

    const handleSend = useCallback(
        async (text: string, attachments: UploadedAttachment[] = []) => {
            const id = useChatStore.getState().currentConversationId;
            if (!id || unavailable.current || expanding.has(id)) return;
            const { drafts, forget } = useComposerDraftStore.getState();
            const draft = drafts[id];
            const invocation = parseSlashCommand(text);
            if (!invocation || invocation.name === 'new') {
                forget(id);
                if (!invocation) return send(text, attachments);
                return void navigate(`/chat/${crypto.randomUUID()}`);
            }

            setExpanding((ids) => new Set(ids).add(id));
            let res;
            try {
                if (invocation.name === 'help' || invocation.name === 'compact') {
                    const done = invocation.name === 'help' ? await showHelp(id) : await runCompact(invocation.args);
                    if (done) consumeCommandDraft(id, draft);
                    return;
                }
                res = await expandCommandApi(text).catch(() => undefined);
            } finally {
                setExpanding((ids) => {
                    const next = new Set(ids);
                    next.delete(id);
                    return next;
                });
            }
            if (unmounted.current) return;
            const outcome = resolveCommand(
                id,
                useChatStore.getState().currentConversationId,
                draft,
                unavailable.current,
                res?.code === SUCCESS_CODE ? res.data : undefined
            );
            if (outcome.kind === 'switched') return;
            if (outcome.kind === 'changed') {
                message.info('会话或草稿已变化，命令未发送');
                return;
            }
            if (outcome.kind === 'error') {
                message.error('命令展开失败，草稿已保留，请重试');
                return;
            }
            forget(id);
            return send(text, attachments, outcome.command);
        },
        [send, navigate, showHelp, runCompact, unavailable, expanding, unmounted, message]
    );
    return { handleSend, expanding: !!currentId && expanding.has(currentId) };
}
