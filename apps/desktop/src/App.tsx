import { useEffect } from 'react';
import { RouterProvider } from 'react-router';

import UpdateNotifier from '@/components/UpdateNotifier';
import { useReducedMotion } from '@/hooks/useReducedMotion';
import router from '@/routes';
import { useAppConfigStore, usePersonaStore, useSettingsStore } from '@/stores';
import BaseThemeProvider from '@/theme';

const App = () => {
    const themeId = useSettingsStore((s) => s.theme);
    const reducedMotion = useReducedMotion();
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
