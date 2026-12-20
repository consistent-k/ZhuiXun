import { CheckCircleFilled } from '@ant-design/icons';

import { useSettings } from '@/hooks';

import useStyles from './styles';

/**
 * 主题选择器：以预览色样卡片网格展示全部已注册主题，点击即切换（纯前端持久化）。
 * 当前主题高亮并显示勾选标记。
 */
export function ThemeSwitcher() {
    const { cx, styles } = useStyles();
    const { theme, setTheme, themeList } = useSettings();

    return (
        <div className={cx('theme-switcher', styles.toString())}>
            {themeList.map((item) => {
                const active = item.id === theme;
                return (
                    <button
                        type="button"
                        key={`theme-card-${item.id}`}
                        className={cx('theme-switcher-card', active && 'is-active')}
                        aria-pressed={active}
                        onClick={() => setTheme(item.id)}
                    >
                        <svg
                            aria-hidden="true"
                            className="theme-switcher-preview"
                            viewBox="0 0 160 64"
                            style={{ background: item.preview.background }}
                        >
                            <rect width="42" height="64" fill={item.palette['surface-soft']} />
                            <rect x="5" y="10" width="32" height="9" rx="3" fill={item.palette['surface-card']} />
                            <path
                                d="M10 14.5h17 M10 26h20 M10 34h15"
                                stroke={item.palette.muted}
                                strokeWidth="2"
                                strokeLinecap="round"
                            />
                            <rect x="108" y="9" width="40" height="10" rx="5" fill={item.palette['surface-card']} />
                            <path
                                d="M56 26h63 M56 33h45"
                                stroke={item.palette.body}
                                strokeWidth="2.5"
                                strokeLinecap="round"
                            />
                            <rect
                                x="54"
                                y="43"
                                width="94"
                                height="15"
                                rx="6"
                                stroke={item.palette.hairline}
                                fill={item.preview.background}
                            />
                            <circle cx="140" cy="50.5" r="5" fill={item.palette.ink} />
                            <path d="M140 53v-5m-2 2 2-2 2 2" stroke={item.palette.canvas} fill="none" />
                        </svg>
                        <div className="theme-switcher-meta">
                            <span className="theme-switcher-name">{item.name}</span>
                            {active && <CheckCircleFilled className="theme-switcher-check" />}
                        </div>
                        <div className="theme-switcher-desc">{item.description}</div>
                    </button>
                );
            })}
        </div>
    );
}

export default ThemeSwitcher;
