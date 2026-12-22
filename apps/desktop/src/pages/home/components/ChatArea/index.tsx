import { FolderOutlined, SearchOutlined, LoadingOutlined, SlidersOutlined } from '@ant-design/icons';
import { Button, Select } from 'antd';
import { useMemo, useState, useEffect } from 'react';

import PageHeader, { PageTitle } from '@/components/PageHeader';
import { shortcut } from '@/components/Shortcut/keys';
import { useBackgroundStreamCount, useSlashCommand } from '@/hooks';
import { useConversationJump } from '@/stores/conversationJump';

import { ApprovalDock } from '../approval/ApprovalDock';
import { useChatActions, useChatRun } from '../chat-context';
import { ChatTranscript } from '../ChatTranscript';
import { GoalBanner } from '../GoalBanner';
import { InputBox } from '../InputBox';
import { ToolLabelContext } from '../tool-label-context';
import { useToolLabels } from '../useToolLabels';

import useStyles from './styles';

/** 归属下拉里「未分组」的固定值（不与真实项目 uuid 冲突） */
const UNGROUPED = '__ungrouped__';
const DEFAULT_PERSONA_VALUE = '__default__';

interface ChatAreaProps {
    disabled?: boolean;
    /** 会话切换时用于重置滚动锁定状态，让新会话总是从底部展示 */
    conversationKey?: string;
    /** 当前会话标题（草稿为「新对话」） */
    title?: string;
    /** 归属条：是否展示（渠道会话隐藏） */
    showProjectSelect?: boolean;
    /** 可选项目列表（归属条下拉） */
    projectOptions?: { id: string; name: string }[];
    /** 当前归属项目 id；null=未分组 */
    projectId?: string | null;
    /** 改归属回调：草稿改默认目标，已落库会话触发移动 */
    onChangeProject?: (projectId: string | null) => void;
    /** 可选风格列表（内置 + 自定义） */
    personaOptions?: { id: string; name: string; kind: 'builtin' | 'custom' }[];
    /** 全局默认风格 id */
    defaultPersonaId?: string;
    /** 当前会话覆盖值；undefined 表示跟随默认 */
    personaId?: string;
    /** 是否展示风格下拉（渠道会话隐藏） */
    showPersonaSelect?: boolean;
    /** 切换风格；null 表示跟随默认 */
    onChangePersona?: (personaId: string | null) => void;
}

/**
 * 会话区外壳：标题栏（含实时任务进度）+ 消息滚动区 + 输入框。
 *
 * 流式相关的状态与动作全部经 `ChatSession` 的 Context 取得，不再作为 props 透传：
 * 这里的运行态只在 status / error 变化时更新，标题栏的 Select、输入框不随 token 重渲染。
 */
export function ChatArea({
    disabled,
    conversationKey,
    title,
    showProjectSelect,
    projectOptions = [],
    projectId,
    onChangeProject,
    personaOptions = [],
    defaultPersonaId = 'default',
    personaId,
    showPersonaSelect,
    onChangePersona
}: ChatAreaProps) {
    const { styles, cx } = useStyles();
    const [findIn, setFindIn] = useState<string | null>(null);
    const jump = useConversationJump((s) => (s.target?.id === conversationKey ? s.target : undefined));
    const searching = !!jump || findIn === (conversationKey ?? 'draft');
    const dismissSearch = () => {
        setFindIn(null);
        useConversationJump.setState({ target: undefined });
    };
    useEffect(() => {
        const handle = (e: KeyboardEvent) => {
            if (
                (e.ctrlKey || e.metaKey) &&
                !e.altKey &&
                !e.shiftKey &&
                e.key.toLowerCase() === 'f' &&
                !e.isComposing &&
                !document.querySelector('[role="dialog"][aria-modal="true"]')
            ) {
                e.preventDefault();
                setFindIn(conversationKey ?? 'draft');
                document.querySelector<HTMLInputElement>('#chat-find')?.select();
            }
        };
        window.addEventListener('keydown', handle);
        return () => window.removeEventListener('keydown', handle);
    }, [conversationKey]);
    const backgroundStreamCount = useBackgroundStreamCount(conversationKey ?? null);
    const { labels: toolLabels } = useToolLabels();
    const { loading, pendingInteractionCount } = useChatRun();
    const actions = useChatActions();
    // 输入框发送入口：待确认操作未处理完时拦住发送，避免旧 run 未结算就开新一轮；
    // 其余情况识别 slash 命令（内置命令本地处理、用户命令先展开），再原样发送。
    const { handleSend, expanding } = useSlashCommand(
        actions.send,
        !!disabled || loading || pendingInteractionCount > 0
    );

    const defaultPersonaName = personaOptions.find((persona) => persona.id === defaultPersonaId)?.name;
    const personaGroups = useMemo(
        () =>
            [
                {
                    label: '内置',
                    options: personaOptions
                        .filter((persona) => persona.kind === 'builtin')
                        .map((persona) => ({ value: persona.id, label: persona.name }))
                },
                {
                    label: '我的风格',
                    options: personaOptions
                        .filter((persona) => persona.kind === 'custom')
                        .map((persona) => ({ value: persona.id, label: persona.name }))
                }
            ].filter((group) => group.options.length > 0),
        [personaOptions]
    );

    return (
        <div className={cx('chat-area', styles.toString())}>
            <PageHeader className="chat-area-header">
                <div className="chat-area-heading">
                    <PageTitle className="chat-area-title">{title ?? '新对话'}</PageTitle>
                    {backgroundStreamCount > 0 && (
                        <span
                            className="home-page-background-streams"
                            role="status"
                            aria-label={`另有 ${backgroundStreamCount} 个会话正在生成回复`}
                        >
                            <LoadingOutlined aria-hidden />
                            后台生成 {backgroundStreamCount}
                        </span>
                    )}
                </div>
                <div className="chat-area-actions">
                    <Button
                        type="text"
                        size="small"
                        className="chat-find-btn"
                        title={`查找对话（${shortcut('find').title}）`}
                        aria-keyshortcuts={shortcut('find').aria}
                        aria-label="查找对话"
                        aria-expanded={searching}
                        icon={<SearchOutlined />}
                        onClick={() => (searching ? dismissSearch() : setFindIn(conversationKey ?? 'draft'))}
                    />
                    {showPersonaSelect && (
                        <div className="chat-area-persona">
                            <SlidersOutlined aria-hidden />
                            <Select
                                aria-label="回复风格"
                                variant="borderless"
                                size="small"
                                value={personaId ?? DEFAULT_PERSONA_VALUE}
                                onChange={(value) => onChangePersona?.(value === DEFAULT_PERSONA_VALUE ? null : value)}
                                popupMatchSelectWidth={false}
                                options={[
                                    {
                                        value: DEFAULT_PERSONA_VALUE,
                                        label: defaultPersonaName ? `跟随默认 · ${defaultPersonaName}` : '跟随默认'
                                    },
                                    ...personaGroups
                                ]}
                            />
                        </div>
                    )}
                    {showProjectSelect && projectOptions.length > 0 && (
                        <div className="chat-area-project">
                            <FolderOutlined aria-hidden />
                            <Select
                                aria-label="归属项目"
                                variant="borderless"
                                size="small"
                                value={projectId ?? UNGROUPED}
                                onChange={(v) => onChangeProject?.(v === UNGROUPED ? null : v)}
                                popupMatchSelectWidth={false}
                                options={[
                                    { value: UNGROUPED, label: '未分组' },
                                    ...projectOptions.map((p) => ({ value: p.id, label: p.name }))
                                ]}
                            />
                        </div>
                    )}
                </div>
            </PageHeader>

            <ToolLabelContext.Provider value={toolLabels}>
                <div className="chat-area-workspace">
                    <ChatTranscript
                        searching={searching}
                        searchTarget={jump}
                        closeSearch={() => {
                            dismissSearch();
                            document.querySelector<HTMLButtonElement>('.chat-find-btn')?.focus();
                        }}
                        key={conversationKey}
                        conversationKey={conversationKey}
                    />
                    <ApprovalDock />
                    <div className="chat-area-composer">
                        <GoalBanner />
                        <InputBox
                            onSend={handleSend}
                            expanding={expanding}
                            onStop={actions.stop}
                            disabled={disabled}
                            loading={loading}
                            blocked={pendingInteractionCount > 0}
                        />
                    </div>
                </div>
            </ToolLabelContext.Provider>
        </div>
    );
}
