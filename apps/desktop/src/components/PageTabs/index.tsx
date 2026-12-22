import { Tabs, type TabsProps } from 'antd';
import type { ReactNode } from 'react';

import PageHeader from '@/components/PageHeader';
import { colors } from '@/theme/tokens';
import createStyles from '@/utils/createStyles';

const useStyles = createStyles(({ css }) =>
    css({
        '&.page-tabs': {
            flex: 1,
            minHeight: 0,
            minWidth: 0,
            containerType: 'inline-size',
            '& > .page-tabs-header': {
                containerType: 'inline-size',
                flexWrap: 'nowrap',
                '& > button': { flexShrink: 0 },
                // 系统三键占据右上角 140px，极窄窗口将导航整体下移，避免按钮进入系统点击区。
                '@media (max-width: 440px)': {
                    '&.platform-win': { paddingRight: 16, '& > button, & > .zhuixun-tabs-nav': { marginTop: 36 } }
                },
                '& > .zhuixun-tabs-nav': {
                    WebkitAppRegion: 'no-drag',
                    margin: 0,
                    flex: '0 1 auto',
                    minWidth: 0,
                    '&::before, & .zhuixun-tabs-ink-bar': { display: 'none' },
                    '& .zhuixun-tabs-tab': {
                        justifyContent: 'center',
                        minWidth: 84,
                        height: 34,
                        padding: '0 10px',
                        borderRadius: 10,
                        fontSize: 14,
                        fontWeight: 500,
                        color: colors.muted,
                        transition:
                            'background-color var(--motion-fast) var(--motion-ease),color var(--motion-fast) var(--motion-ease)',
                        '&:hover': { color: colors.ink, background: colors['surface-soft'] },
                        '&:has(:focus-visible)': { outline: '2px solid ' + colors.primary, outlineOffset: -2 }
                    },
                    '& .zhuixun-tabs-tab-active, & .zhuixun-tabs-tab-active:hover': {
                        background: colors['surface-card'],
                        '& .zhuixun-tabs-tab-btn': { color: colors.ink, fontWeight: 600, textShadow: 'none' }
                    },
                    // 以扣除系统窗口按钮后的可用宽度决定密度，保留原生标签的溢出菜单。
                    '@container (max-width: 420px)': {
                        '& .zhuixun-tabs-tab': { minWidth: 64, paddingInline: 6, fontSize: 13 }
                    },
                    '@container (max-width: 285px)': {
                        '& .zhuixun-tabs-tab': { minWidth: 58, paddingInline: 3 }
                    }
                },
                '@container (max-width: 420px)': { '& > button': { width: 32, height: 32 } }
            },
            // 只有当前面板占据剩余空间。抽屉相对面板定位，避开窗口拖拽区。
            '& > .zhuixun-tabs-body-holder': { minHeight: 0, overflow: 'hidden' },
            '& .page-tabs-body, & .page-tabs-panel': { height: '100%' },
            '& .page-tabs-panel:not([aria-hidden="true"])': {
                position: 'relative',
                display: 'flex',
                flexDirection: 'column',
                minHeight: 0,
                overflow: 'hidden'
            }
        }
    })
);

type PageTabsProps = Required<Pick<TabsProps, 'activeKey' | 'onChange' | 'items'>> & {
    label: string;
    action?: ReactNode;
};

/** 页面级导航共享同一标题栏。内容区内的筛选仍由各面板管理。 */
export default function PageTabs({ label, action, ...tabs }: PageTabsProps) {
    const { styles, cx } = useStyles();
    return (
        <Tabs
            {...tabs}
            role="region"
            aria-label={label}
            className={cx('page-tabs', styles.toString())}
            classNames={{ body: 'page-tabs-body', content: 'page-tabs-panel' }}
            tabBarGutter={4}
            destroyOnHidden
            renderTabBar={(props, TabBar) => (
                <PageHeader className="page-tabs-header" gap={8}>
                    <TabBar {...props} />
                    {action}
                </PageHeader>
            )}
        />
    );
}
