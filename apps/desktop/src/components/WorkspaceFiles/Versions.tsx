import type { ArtifactEntry, ArtifactHistory, ArtifactVersion, ArtifactVersionAction } from '@zhuixun/shared';
import { Alert, App, Button, Flex, Input, Select, theme, Typography } from 'antd';
import { useEffect, useMemo, useState } from 'react';

import { formatFileSize } from '@/chat/file-size';
import Modal from '@/components/Modal';
import { SUCCESS_CODE } from '@/constant/code';
import { approveVersionApi, fetchVersionText, listVersionsApi, updateVersionApi } from '@/services/artifact-versions';
import { resolveWorkspaceFileApi } from '@/services/workspace';
import dayjs from '@/utils/dayjs';

import { queueExcerpt } from './reuse';
import { changes, originalRange, replaceRange, suggestedEdit, type ArtifactSuggestion } from './version-text';

const sources: Record<ArtifactVersion['source'], string> = {
    agent: 'AI 修改',
    register: '登记交付文件',
    baseline: '首次存档',
    external: '检测到文件变化',
    edit: '手动编辑',
    restore: '恢复版本'
};
const errorText = (error: unknown) => (error instanceof Error ? error.message : '版本操作失败');
type Props = { entry: ArtifactEntry; suggestion?: ArtifactSuggestion; onSaved?: () => void; onClose: () => void };
type Edit = { range: { start: number; end: number }; value: string };

export default function Versions({ entry, onClose, suggestion, onSaved }: Props) {
    const { modal, message } = App.useApp();
    const [revision, reload] = useState(0);
    const [loaded, setLoaded] = useState<ArtifactHistory & { fileId: string }>();
    const [error, setError] = useState('');
    const [selected, setSelected] = useState('');
    const [base, setBase] = useState('');
    const [busy, setBusy] = useState(false);
    const [range, setRange] = useState<Edit['range']>();
    const [edit, setEdit] = useState<Edit>();

    useEffect(() => {
        const controller = new AbortController();
        const { signal } = controller;
        let confirmation: { destroy: () => void } | undefined;
        const load = async () => {
            const { conversationId: id, reference } = entry;
            const result = await resolveWorkspaceFileApi(id, reference, signal);
            signal.throwIfAborted();
            const file = result.data;
            if (result.code !== SUCCESS_CODE || !file) throw new Error(result.message || '无法解析文件');
            if (file.tooLarge) throw new Error('超过版本保存上限（' + formatFileSize(file.limit) + '）');
            if (file.approvalRequired) {
                const granted = await new Promise<boolean>((resolve) => {
                    confirmation = modal.confirm({
                        title: '确认读取并保存版本',
                        content: '允许查看 ' + file.name + ' 及历史内容，并将当前文件存入版本记录？',
                        onOk: () => resolve(true),
                        afterClose: () => resolve(false)
                    });
                });
                signal.throwIfAborted();
                if (!granted) throw new Error('已取消授权');
                const approved = await approveVersionApi(id, file.fileId, signal);
                if (approved.code !== SUCCESS_CODE) throw new Error(approved.message || '授权失败');
            }
            const resultHistory = await listVersionsApi(entry, file.fileId, signal);
            signal.throwIfAborted();
            const current = resultHistory.currentText;
            const latest = resultHistory.versions[0];
            if (!latest) throw new Error('未找到当前版本，请重新打开');
            let version = latest.id;
            let original = current ?? '';
            if (suggestion) {
                if (current === undefined) throw new Error('仅支持文本交付文件修改建议');
                // 预览选区绑定文件指纹，历史引用绑定快照 UUID。两种标识都必须来自本次授权的文件。
                const source =
                    suggestion.version === file.version
                        ? latest
                        : resultHistory.versions.find((v) => v.id === suggestion.version);
                if (!source) throw new Error('引用的版本已变化或被清理，请重新引用');
                version = source.id;
                if (version !== latest.id) original = await fetchVersionText(entry, version, file.fileId);
                signal.throwIfAborted();
                setEdit(
                    suggestedEdit(
                        suggestion,
                        suggestion.version === file.version ? file.version : version,
                        original,
                        current
                    )
                );
            }
            setLoaded({ ...resultHistory, fileId: file.fileId });
            setSelected(version);
            setBase(original);
        };
        void load().catch((err) => {
            if (!signal.aborted) setError(errorText(err));
        });
        return () => {
            controller.abort();
            confirmation?.destroy();
        };
    }, [entry, modal, revision, suggestion]);

    const reset = () => {
        setLoaded(undefined);
        setError('');
        setEdit(undefined);
        setRange(undefined);
        reload((n) => n + 1);
    };
    const choose = async (id: string) => {
        if (!loaded) return;
        setBusy(true);
        try {
            const text = loaded.currentText === undefined ? '' : await fetchVersionText(entry, id, loaded.fileId);
            setBase(text);
            setSelected(id);
            setRange(undefined);
            setEdit(undefined);
        } catch (err) {
            message.error(errorText(err));
        } finally {
            setBusy(false);
        }
    };
    const proposed = edit ? replaceRange(base, edit.range, edit.value) : base;
    const diff = useMemo(() => changes(loaded?.currentText ?? '', proposed), [loaded?.currentText, proposed]);
    // 历史恢复后可能出现内容相同的不同版本。二进制没有正文，不能据此禁用恢复。
    const unchanged = loaded?.currentText !== undefined && proposed === loaded.currentText;
    const latest = loaded?.versions[0];
    const isCurrent = selected === latest?.id;
    const confirm = (action: Exclude<ArtifactVersionAction, { action: 'read' | 'list' }>) => {
        if (!loaded) return;
        const clear = action.action === 'clear';
        modal.confirm({
            title: clear ? '清理历史版本？' : '确认覆盖当前文件？',
            content: (
                <div style={{ overflowWrap: 'anywhere' }}>
                    {clear ? (
                        '仅保留当前版本，已引用的旧版本将无法再次读取。'
                    ) : (
                        <>
                            {entry.reference.path}
                            <br />
                            {loaded.currentText !== undefined
                                ? '删除 ' + diff.removed + ' 行，新增 ' + diff.added + ' 行。'
                                : ''}
                            覆盖前会再次核对权限和文件是否变化。
                        </>
                    )}
                </div>
            ),
            okText: clear ? '清理' : '确认覆盖',
            okButtonProps: { danger: true },
            onOk: async () => {
                setBusy(true);
                try {
                    await updateVersionApi(entry, loaded.fileId, action);
                    message.success(clear ? '已清理历史版本' : '已保存，请刷新已打开的预览');
                    if (clear) reset();
                    else {
                        onSaved?.();
                        onClose();
                    }
                } catch (err) {
                    message.error(errorText(err));
                } finally {
                    setBusy(false);
                }
            }
        });
    };
    const quote = () => {
        try {
            queueExcerpt(entry, range ? base.slice(range.start, range.end) : base, selected, range);
            message.success('已引用到当前对话');
            onClose();
        } catch (err) {
            message.error(errorText(err));
        }
    };
    return (
        <Modal
            open
            title={'版本记录 · ' + entry.title}
            width={800}
            footer={null}
            confirmLoading={busy}
            onCancel={onClose}
        >
            {error ? (
                <Alert type="error" title={error} action={<Button onClick={reset}>重试</Button>} />
            ) : !loaded || !latest ? (
                '正在读取版本…'
            ) : (
                <Flex vertical gap="middle">
                    <Flex align="center" gap="small" wrap>
                        <Select
                            aria-label="选择交付文件版本"
                            style={{ flex: 1, minWidth: 230 }}
                            disabled={busy || !!edit}
                            value={selected}
                            options={loaded.versions.map((v, i) => ({
                                value: v.id,
                                label:
                                    (i === 0 ? '当前 · ' : '') +
                                    dayjs(v.createdAt).format('YYYY-MM-DD HH:mm:ss') +
                                    ' · ' +
                                    sources[v.source] +
                                    ' · ' +
                                    formatFileSize(v.size)
                            }))}
                            onChange={(id) => void choose(id)}
                        />
                        <Button disabled={busy || !!edit} onClick={reset}>
                            刷新
                        </Button>
                        <Button
                            danger
                            disabled={busy || !!edit || loaded.versions.length < 2}
                            onClick={() => confirm({ action: 'clear', confirmed: true, latest: latest.id })}
                        >
                            清理历史
                        </Button>
                    </Flex>
                    {suggestion && edit && (
                        <Alert
                            type={isCurrent ? 'info' : 'warning'}
                            title={
                                isCurrent
                                    ? '已核对引用原文。请检查助手的修改建议与下方差异。'
                                    : '此建议基于历史全文，保存将覆盖当前版本的其他变更，请核对全部差异。'
                            }
                        />
                    )}
                    {latest.source === 'external' && (
                        <Alert
                            type="warning"
                            title="文件在已记录的操作之外发生了变化，已保存当前内容。请核对后再覆盖。"
                        />
                    )}
                    {loaded.currentText !== undefined ? (
                        <>
                            <Input.TextArea
                                key={selected}
                                aria-label="版本原文"
                                readOnly
                                rows={8}
                                value={base}
                                style={{ fontFamily: 'monospace' }}
                                onSelect={(e) => {
                                    const el = e.currentTarget;
                                    setRange(
                                        el.selectionStart === el.selectionEnd
                                            ? undefined
                                            : originalRange(base, el.selectionStart, el.selectionEnd)
                                    );
                                }}
                            />
                            {edit ? (
                                <>
                                    <Typography.Text>
                                        编辑第 {edit.range.start + 1} 至 {edit.range.end} 个字符，可粘贴 AI
                                        修改结果。其余内容沿用所选版本。
                                    </Typography.Text>
                                    <Input.TextArea
                                        rows={6}
                                        aria-label="替换内容"
                                        value={edit.value}
                                        disabled={busy}
                                        onChange={(e) => setEdit({ ...edit, value: e.target.value })}
                                    />
                                </>
                            ) : (
                                <Flex gap="small" wrap>
                                    <Button disabled={busy} onClick={quote}>
                                        {range ? '引用选区' : '引用此版本'}
                                    </Button>
                                    <Button
                                        disabled={busy}
                                        onClick={() => setEdit({ range: { start: 0, end: base.length }, value: base })}
                                    >
                                        基于此版本编辑
                                    </Button>
                                    <Button
                                        disabled={busy || !range}
                                        onClick={() =>
                                            range && setEdit({ range, value: base.slice(range.start, range.end) })
                                        }
                                    >
                                        替换选区
                                    </Button>
                                </Flex>
                            )}
                            {(!isCurrent || edit) && <VersionDiff diff={diff} editing={!!edit} />}
                        </>
                    ) : (
                        <Typography.Text>此格式可恢复历史文件，不支持文本编辑。</Typography.Text>
                    )}
                    <Flex justify="end" gap="small" wrap>
                        {edit ? (
                            <>
                                <Button disabled={busy} onClick={() => setEdit(undefined)}>
                                    取消编辑
                                </Button>
                                <Button
                                    type="primary"
                                    loading={busy}
                                    disabled={unchanged}
                                    onClick={() =>
                                        confirm({ action: 'edit', version: selected, text: proposed, confirmed: true })
                                    }
                                >
                                    保存为新版本
                                </Button>
                            </>
                        ) : (
                            !isCurrent && (
                                <Button
                                    type="primary"
                                    loading={busy}
                                    disabled={unchanged}
                                    onClick={() => confirm({ action: 'restore', version: selected, confirmed: true })}
                                >
                                    恢复此版本
                                </Button>
                            )
                        )}
                    </Flex>
                    <Typography.Text type="secondary">
                        已保存 {loaded.versions.length} / {loaded.maxCount} 个版本，每个会话最多{' '}
                        {formatFileSize(loaded.maxBytes)}
                        ，超限时自动清理最旧记录。
                    </Typography.Text>
                </Flex>
            )}
        </Modal>
    );
}

function VersionDiff({ diff, editing }: { diff: ReturnType<typeof changes>; editing: boolean }) {
    const { token } = theme.useToken();
    if (!diff.added && !diff.removed)
        return <Typography.Text type="secondary">与当前文件内容相同，无需覆盖</Typography.Text>;
    return (
        <div>
            <Flex align="center" gap="small" wrap>
                <Typography.Text strong>
                    {editing ? '保存后' : '恢复后'}的变化{diff.block ? '（按块）' : ''}
                </Typography.Text>
                <Typography.Text type="danger">删除 {diff.removed} 行</Typography.Text>
                <Typography.Text type="success">新增 {diff.added} 行</Typography.Text>
            </Flex>
            <pre
                aria-label="与当前文件的差异"
                tabIndex={0}
                style={{
                    whiteSpace: 'pre-wrap',
                    overflowWrap: 'anywhere',
                    maxHeight: 240,
                    overflowY: 'auto',
                    borderRadius: token.borderRadius,
                    border: '1px solid ' + token.colorBorderSecondary,
                    lineHeight: 1.65
                }}
            >
                {diff.lines.map((line, index) => {
                    // 主题将成功、失败的背景统一成了中性色，按语义色着色并保留正负号。
                    const color = line.startsWith('+') ? token.colorSuccess : token.colorError;
                    return (
                        <span
                            key={index}
                            style={{
                                display: 'block',
                                padding: '2px 10px',
                                background: 'color-mix(in srgb, ' + color + ' 12%, transparent)',
                                color: token.colorText,
                                borderInlineStart: '3px solid ' + color
                            }}
                        >
                            {line}
                            {'\n'}
                        </span>
                    );
                })}
            </pre>
            {diff.added + diff.removed > diff.lines.length && (
                <Typography.Text type="secondary">仅展示前 300 行变更</Typography.Text>
            )}
        </div>
    );
}
