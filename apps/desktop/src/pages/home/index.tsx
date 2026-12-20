import { App } from 'antd';
import { useCallback, useEffect, useLayoutEffect, useMemo, useState } from 'react';
import { useParams } from 'react-router';

import { LoadFailure, LoadingState } from '@/components/ContentState';
import PageHeader, { PageTitle } from '@/components/PageHeader';
import { useChatStore, usePersonaStore, useProjectStore } from '@/stores';
import { useComposerDraftStore } from '@/stores/composerDraftStore';

import { ChatArea } from './components/ChatArea';
import { ChatSession } from './components/ChatSession';
import { ChatWorkspace } from './components/WorkspacePanel';
import useStyles from './styles';

function HistoryStatus({ id }: { id: string }) {
    const [failed, setFailed] = useState(false);
    useEffect(() => {
        if (failed) return;
        const controller = new AbortController();
        void useChatStore
            .getState()
            .loadMessages(id, controller.signal)
            .then((messages) => {
                if (!controller.signal.aborted && messages === null) setFailed(true);
            });
        return () => {
            controller.abort();
        };
    }, [id, failed]);

    return failed ? (
        <LoadFailure title="无法加载历史消息" hint="请检查服务连接后重试。" retry={() => setFailed(false)} />
    ) : (
        <LoadingState title="正在加载历史消息" />
    );
}

const HomePage = () => {
    const { styles, cx } = useStyles();

    const { message } = App.useApp();
    const { conversations, currentConversationId, draftPersonaById, setConversationPersona, setDraftPersona } =
        useChatStore();
    const listLoaded = useChatStore((s) => s.listLoaded);
    const messagesById = useChatStore((s) => s.messagesById);
    const moveConversation = useChatStore((s) => s.moveConversation);
    const projects = useProjectStore((s) => s.projects);
    const currentProjectId = useProjectStore((s) => s.currentProjectId);
    const personaItems = usePersonaStore((s) => s.items);
    const defaultPersonaId = usePersonaStore((s) => s.defaultId);

    const { conversationId } = useParams();

    // 地址切换后立即更新选中项。历史未就绪前不挂载 ChatSession，
    // 避免在新地址下操作上一个会话，或用空历史创建常驻 Chat 实例。
    const target = conversations.find((item) => item.id === conversationId);
    const rewinding = useChatStore((state) => !!conversationId && state.rewindingIds.has(conversationId));
    const removing = useChatStore(
        (state) => !!state.removal && (!state.removal.id || state.removal.id === conversationId)
    );
    const needsHistory = target && !messagesById[target.id];
    useLayoutEffect(() => {
        if (!listLoaded) return;
        const chat = useChatStore.getState();
        // 切换到其他会话会改变当前项目。恢复未落库草稿时不能把其他项目的上下文带入首轮。
        if (conversationId && !chat.conversations.some((row) => row.id === conversationId)) {
            const draft = useComposerDraftStore.getState().drafts[conversationId];
            if (draft && draft.projectId !== undefined) {
                const store = useProjectStore.getState();
                store.setCurrentProject(store.projects.find((item) => item.id === draft.projectId)?.id ?? null);
            }
        }
        chat.setCurrentConversation(conversationId ?? null);
    }, [conversationId, listLoaded]);

    // 归属条数据：已落库会话取其 projectId；未落库草稿取运行时态 currentProjectId。
    // 渠道会话按渠道分桶、不归项目，隐藏归属条避免误导。
    const currentConv = conversations.find((c) => c.id === currentConversationId);
    const isChannelConv = currentConv?.origin?.kind === 'channel';
    const headerProjectId = currentConv ? (currentConv.projectId ?? null) : currentProjectId;
    const knownPersonaId =
        currentConv?.personaId && personaItems.some((item) => item.id === currentConv.personaId)
            ? currentConv.personaId
            : undefined;
    const headerPersonaId = currentConv
        ? knownPersonaId
        : currentConversationId
          ? draftPersonaById[currentConversationId]
          : undefined;

    // 改归属：草稿只改默认落点（运行时态）；已落库会话触发移动并提示落点
    const handleChangeProject = useCallback(
        async (projectId: string | null) => {
            if (currentConv) {
                if (!(await moveConversation(currentConv.id, projectId))) return;
                const name = projectId ? projects.find((p) => p.id === projectId)?.name : '未分组';
                message.success(`已移动到「${name ?? '项目'}」`);
            } else {
                useProjectStore.getState().setCurrentProject(projectId);
                if (currentConversationId) {
                    useComposerDraftStore
                        .getState()
                        .update(currentConversationId, (draft) => ({ ...draft, projectId }));
                }
            }
        },
        [currentConv, currentConversationId, moveConversation, projects, message]
    );

    const handleChangePersona = useCallback(
        async (personaId: string | null) => {
            const name = personaId ? personaItems.find((item) => item.id === personaId)?.name : undefined;
            if (currentConv) {
                if (!(await setConversationPersona(currentConv.id, personaId))) return;
            } else if (currentConversationId) {
                setDraftPersona(currentConversationId, personaId);
            }
            message.success(personaId ? `已切换为「${name ?? '自定义风格'}」，从下一条消息起生效` : '已跟随默认风格');
        },
        [currentConv, currentConversationId, personaItems, setConversationPersona, setDraftPersona, message]
    );

    // 下拉选项数组按引用缓存：ChatArea 的 Select 只要 options 引用不变就不会重建
    const projectOptions = useMemo(() => projects.map((p) => ({ id: p.id, name: p.name })), [projects]);
    const personaOptions = useMemo(
        () => personaItems.map((item) => ({ id: item.id, name: item.name, kind: item.kind })),
        [personaItems]
    );

    // 窄窗默认收起侧栏，首屏必须保留导航和直接重试入口。
    const listStatus = useChatStore((s) => s.listStatus);
    if (!listLoaded || rewinding || needsHistory || (conversationId ?? null) !== currentConversationId) {
        return (
            <div className={cx('home-page', 'home-page-pending', styles.toString())}>
                <PageHeader>
                    <PageTitle>{target?.title ?? '对话'}</PageTitle>
                </PageHeader>
                <div className="home-page-list-status">
                    {rewinding ? (
                        <LoadingState title="正在回滚会话" />
                    ) : needsHistory ? (
                        <HistoryStatus key={target.id} id={target.id} />
                    ) : !listLoaded && listStatus === 'error' ? (
                        <LoadFailure
                            title="无法加载会话列表"
                            hint="请检查服务连接后重试。"
                            retry={() => void useChatStore.getState().refreshList()}
                        />
                    ) : (
                        <LoadingState title="正在加载会话" />
                    )}
                </div>
            </div>
        );
    }

    return (
        <div className={cx('home-page', styles.toString())} inert={removing} aria-busy={removing}>
            <ChatSession>
                <ChatWorkspace>
                    <ChatArea
                        conversationKey={currentConversationId ?? 'draft'}
                        title={currentConv?.title ?? '新对话'}
                        showProjectSelect={!isChannelConv}
                        projectOptions={projectOptions}
                        projectId={headerProjectId}
                        onChangeProject={handleChangeProject}
                        personaOptions={personaOptions}
                        defaultPersonaId={defaultPersonaId}
                        personaId={headerPersonaId}
                        showPersonaSelect={!isChannelConv}
                        onChangePersona={handleChangePersona}
                    />
                </ChatWorkspace>
            </ChatSession>
        </div>
    );
};

export default HomePage;
