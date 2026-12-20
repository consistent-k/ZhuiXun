import { useEffect } from 'react';
import { RouterProvider } from 'react-router';

import UpdateNotifier from '@/components/UpdateNotifier';
import { useReducedMotion } from '@/hooks/useReducedMotion';
import router from '@/routes';
import { useAppConfigStore, usePersonaStore, useSettingsStore } from '@/stores';
import { chatRegistry } from '@/stores/chatRegistry';
import { hasUnsavedChatWork, useChatStore } from '@/stores/chatStore';
import { useSessionRuntimeStore } from '@/stores/sessionRuntimeStore';
import BaseThemeProvider from '@/theme';

const App = () => {
    const themeId = useSettingsStore((s) => s.theme);
    const reducedMotion = useReducedMotion();
    useEffect(() => {
        const protect = (event: BeforeUnloadEvent) => {
            const { goals, runningJobs } = useSessionRuntimeStore.getState();
            const { conversations, currentConversationId } = useChatStore.getState();
            const activeGoal = Object.values(goals).some(
                (goal) =>
                    (goal.status === 'armed' || goal.status === 'running') &&
                    (goal.sessionId === currentConversationId || conversations.some((row) => row.id === goal.sessionId))
            );
            if (
                !hasUnsavedChatWork() &&
                !chatRegistry.getStreamingIds().size &&
                !Object.keys(runningJobs).length &&
                !activeGoal
            )
                return;
            event.preventDefault();
            event.returnValue = '';
        };
        window.addEventListener('beforeunload', protect);
        return () => window.removeEventListener('beforeunload', protect);
    }, []);
    // 启动时拉取一次应用级偏好（默认对话模式等），供 chat 请求读取
    useEffect(() => {
        void useAppConfigStore.getState().hydrate();
        void usePersonaStore.getState().hydrate();
    }, []);

    return (
        <BaseThemeProvider themeId={themeId} reducedMotion={reducedMotion}>
            <UpdateNotifier />
            <RouterProvider router={router} />
        </BaseThemeProvider>
    );
};

export default App;
