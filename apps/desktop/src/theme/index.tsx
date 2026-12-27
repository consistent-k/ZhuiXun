import { XProvider } from '@ant-design/x';
import xZhCN from '@ant-design/x/locale/zh_CN';
import { App } from 'antd';
import antdZhCN from 'antd/locale/zh_CN';
import { ThemeProvider } from 'antd-style';
import {
    ChevronDown,
    ChevronRight,
    CircleCheck,
    CircleX,
    Ellipsis,
    Eye,
    EyeOff,
    Info,
    LoaderCircle,
    TriangleAlert,
    X
} from 'lucide-react';
import { useEffect, useLayoutEffect, type PropsWithChildren } from 'react';

import { staticApi } from '@/utils/antdStatic';

import { applyThemeVars } from './cssVars';
import { getTheme, type ThemeId } from './themes';

const statusIcons = {
    closeIcon: <X />,
    infoIcon: <Info />,
    successIcon: <CircleCheck />,
    warningIcon: <TriangleAlert />,
    errorIcon: <CircleX />
};
const chineseLocale = { ...antdZhCN, ...xZhCN };

/**
 * 挂在 <App/> 上下文内，把 message / modal 实例暴露给模块级 staticApi，
 * 供非组件模块（如 request 拦截器）调用。渲染 null。
 */
const AntdStaticBridge = () => {
    const app = App.useApp();
    useEffect(() => {
        staticApi.message = app.message;
        staticApi.modal = app.modal;
    }, [app]);
    return null;
};

/**
 * 全局主题 Provider：消费组合根注入的主题/动效偏好，驱动两条换肤链路——
 * antd token（ThemeProvider）与 CSS 变量层（applyThemeVars，经布局副作用在绘制前写入）。
 */
const BaseThemeProvider = ({
    children,
    themeId,
    reducedMotion
}: PropsWithChildren<{ themeId: ThemeId; reducedMotion: boolean }>) => {
    const theme = getTheme(themeId);

    // 布局副作用：在首帧绘制前写入 CSS 变量，避免主题切换/首屏的闪色
    useLayoutEffect(() => {
        applyThemeVars(theme);
    }, [theme]);

    return (
        <ThemeProvider
            prefixCls="zhuixun"
            theme={{ ...theme.config, token: { ...theme.config.token, motion: !reducedMotion } }}
        >
            <XProvider
                locale={chineseLocale}
                wave={{ disabled: true }}
                tabs={{ more: { icon: <Ellipsis /> } }}
                alert={statusIcons}
                modal={statusIcons}
                drawer={{ closeIcon: <X /> }}
                notification={{ closeIcon: <X /> }}
                button={{ loadingIcon: <LoaderCircle /> }}
                spin={{ indicator: <LoaderCircle /> }}
                select={{ suffix: <ChevronDown />, loadingIcon: <LoaderCircle />, removeIcon: <X /> }}
                inputPassword={{ iconRender: (visible) => (visible ? <Eye /> : <EyeOff />) }}
                collapse={{ expandIcon: ({ isActive }) => (isActive ? <ChevronDown /> : <ChevronRight />) }}
            >
                <App
                    component={false}
                    // 右上角的更新通知要避开 Windows/Linux 原生窗口按钮。
                    notification={{ top: 68 }}
                    message={{
                        top: 68,
                        duration: 3,
                        maxCount: 1
                    }}
                >
                    <AntdStaticBridge />
                    {children}
                </App>
            </XProvider>
        </ThemeProvider>
    );
};

export default BaseThemeProvider;
