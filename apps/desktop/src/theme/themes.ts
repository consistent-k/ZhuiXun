import { theme as antdTheme, type ThemeConfig } from 'antd';

import { motion } from './motion';
import { darkPalette, zhuixunPalette, type Palette } from './palettes';
import { controlHeights, rounded, spacing, typography } from './tokens';

/** 主题标识。新增主题在此扩展联合类型并在 {@link themes} 注册即可。 */
export type ThemeId = 'zhuixun' | 'dark';

/** 主题选择器预览色样 */
export interface ThemePreview {
    /** 强调色 */
    primary: string;
    /** 背景底色 */
    background: string;
    /** 辅助色样 */
    accent: string;
}

/** 一套完整主题定义：元信息 + 调色板 + 结构覆写（最终产出 antd ThemeConfig） */
export interface ThemeDefinition {
    /** 主题标识 */
    id: ThemeId;
    /** 展示名 */
    name: string;
    /** 一句话描述 */
    description: string;
    /** 是否暗色主题 */
    isDark: boolean;
    /** 主题选择器预览色样 */
    preview: ThemePreview;
    /** 语义调色板（真实色值） */
    palette: Palette;
    /** 基础圆角（随主题，Vercel 偏锐利） */
    radius: number;
    /** 由调色板与结构 token 生成的 antd 主题配置 */
    config: ThemeConfig;
}

/**
 * 由调色板 + 共享结构 token 生成 antd ThemeConfig。
 * 结构性 token（字体、间距、控件高度、派生圆角）各主题共享，仅颜色与基础圆角随主题变化。
 * @param palette 当前主题语义调色板
 * @param radius 当前主题基础圆角
 * @returns antd ThemeConfig
 */
export const buildAntdConfig = (palette: Palette, radius: number): ThemeConfig => {
    const control = { fontSize: 14, fontSizeSM: 13, borderRadius: rounded.lg, borderRadiusSM: radius };
    // 深色主题的卡片和浮层同色，选中项需要单独提高亮度。
    const selectedBg =
        palette['surface-card'] === palette['surface-elevated']
            ? palette['surface-cream-strong']
            : palette['surface-card'];
    const popupShadow = `0 0 0 1px ${palette.hairline}, 0 8px 24px rgb(0 0 0 / 10%)`;
    const field = {
        ...control,
        inputFontSize: 14,
        inputFontSizeSM: 13,
        hoverBorderColor: palette['surface-cream-strong'],
        // 普通表单以中性边框提示焦点，校验错误和警告仍沿用各自的状态色。
        colorPrimaryBorder: palette.muted,
        activeBorderColor: palette.muted,
        activeShadow: 'none',
        errorActiveShadow: `0 0 0 3px ${palette.error}14`,
        warningActiveShadow: `0 0 0 3px ${palette.warning}14`
    };
    return {
        token: {
            // 与自定义组件共用时长与曲线，避免弹层和页面各走一套节奏。
            motionDurationFast: `${motion.fast / 1000}s`,
            motionDurationMid: `${motion.normal / 1000}s`,
            motionDurationSlow: `${motion.slow / 1000}s`,
            motionEaseInOut: motion.easing,
            motionEaseOut: motion.easing,
            // Colors
            colorTextLightSolid: palette['on-primary'],
            // 链接色独立于 colorPrimary，深色算法的默认蓝色在卡片上对比度不足。
            colorLink: palette.primary,
            colorLinkHover: palette['primary-active'],
            colorLinkActive: palette['primary-active'],
            colorPrimary: palette.primary,
            colorPrimaryActive: palette['primary-active'],
            colorPrimaryHover: palette['primary-active'],
            colorPrimaryBg: palette.canvas,
            colorPrimaryBgHover: palette['surface-soft'],
            lineWidthFocus: 2,
            colorPrimaryBorder: palette.primary,
            colorPrimaryBorderHover: palette['primary-active'],
            colorText: palette.ink,
            colorTextSecondary: palette.muted,
            colorTextTertiary: palette['muted-soft'],
            colorTextQuaternary: palette['muted-soft'],
            colorBgLayout: palette.canvas,
            colorBgContainer: palette.canvas,
            colorBgElevated: palette['surface-elevated'],
            colorBgSpotlight: palette['surface-dark'],
            colorBgMask: 'rgb(12 15 24 / 38%)',
            colorTextPlaceholder: palette['muted-soft'],
            colorFillTertiary: palette['surface-soft'],
            colorFillSecondary: palette['surface-card'],
            boxShadowSecondary: popupShadow,
            boxShadowTertiary: popupShadow,
            colorBorder: palette.hairline,
            colorBorderSecondary: palette['hairline-soft'],
            // 默认算法按深色语义色派生的浅色标签背景过暗，状态文字与底色统一采用已校验的组合。
            colorSuccessBg: palette['surface-soft'],
            colorWarningBg: palette['surface-soft'],
            colorErrorBg: palette['surface-soft'],
            colorInfoBg: palette['surface-soft'],
            colorInfo: palette.primary,
            colorSuccess: palette.success,
            colorWarning: palette.warning,
            colorError: palette.error,

            // Typography
            fontFamily: typography['body-md'].fontFamily,
            fontSize: typography['body-md'].fontSize,
            fontSizeHeading1: typography['display-xl'].fontSize,
            fontSizeHeading2: typography['display-lg'].fontSize,
            fontSizeHeading3: typography['display-md'].fontSize,
            fontSizeHeading4: typography['display-sm'].fontSize,
            fontSizeHeading5: typography['title-lg'].fontSize,
            lineHeight: typography['body-md'].lineHeight,
            lineHeightHeading1: typography['display-xl'].lineHeight,
            lineHeightHeading2: typography['display-lg'].lineHeight,
            lineHeightHeading3: typography['display-md'].lineHeight,
            lineHeightHeading4: typography['display-sm'].lineHeight,
            lineHeightHeading5: typography['title-lg'].lineHeight,

            // Spacing
            padding: spacing.md,
            paddingXS: spacing.xs,
            paddingSM: spacing.sm,
            paddingMD: spacing.md,
            paddingLG: spacing.lg,
            paddingXL: spacing.xl,
            margin: spacing.md,
            marginXS: spacing.xs,
            marginSM: spacing.sm,
            marginMD: spacing.md,
            marginLG: spacing.lg,
            marginXL: spacing.xl,

            // Border Radius
            borderRadius: radius,
            borderRadiusXS: rounded.xs,
            borderRadiusSM: rounded.sm,
            borderRadiusLG: rounded.lg,

            // Control Height
            ...controlHeights
        },
        components: {
            Button: {
                ...control,
                contentFontSize: 14,
                contentFontSizeSM: 13,
                contentFontSizeLG: 15,
                colorPrimary: palette.ink,
                colorPrimaryHover: palette.body,
                colorPrimaryActive: palette['body-strong'],
                primaryColor: palette.canvas,
                dangerColor: palette.canvas,
                dangerShadow: 'none',
                textHoverBg: palette['surface-soft'],
                iconGap: 6,
                defaultBg: palette.canvas,
                defaultBorderColor: palette.hairline,
                defaultColor: palette.ink,
                defaultHoverBg: palette['surface-soft'],
                defaultHoverBorderColor: palette['surface-cream-strong'],
                defaultHoverColor: palette.ink,
                defaultActiveBg: palette['surface-card'],
                defaultActiveBorderColor: palette.muted,
                defaultActiveColor: palette.ink,
                fontWeight: 500,
                primaryShadow: 'none',
                defaultShadow: 'none'
            },
            Select: {
                ...control,
                optionFontSize: 14,
                optionHeight: 34,
                optionPadding: '6px 10px',
                optionActiveBg: palette['surface-soft'],
                optionSelectedBg: selectedBg,
                optionSelectedColor: palette.ink,
                optionSelectedFontWeight: 600,
                activeBorderColor: field.activeBorderColor,
                hoverBorderColor: field.hoverBorderColor,
                activeOutlineColor: 'transparent'
            },
            Input: field,
            InputNumber: field,
            DatePicker: { ...field, cellHoverBg: palette['surface-soft'] },
            Form: { labelFontSize: 13, labelColor: palette.body, itemMarginBottom: spacing.md },
            Radio: {
                fontSize: 14,
                colorPrimary: palette.ink,
                colorPrimaryHover: palette.body,
                colorWhite: palette.canvas,
                buttonSolidCheckedColor: palette.canvas
            },
            Checkbox: {
                fontSize: 14,
                colorPrimary: palette.ink,
                colorPrimaryHover: palette.body,
                colorWhite: palette.canvas
            },
            Switch: {
                colorPrimary: palette.ink,
                colorPrimaryHover: palette.body,
                colorTextQuaternary: palette['surface-card'],
                colorTextTertiary: palette['surface-cream-strong'],
                colorTextLightSolid: palette.canvas,
                handleBg: palette.canvas,
                handleShadow: 'none',
                fontSizeSM: 12
            },
            Segmented: {
                ...control,
                fontSize: 13,
                trackPadding: 3,
                trackBg: palette['surface-soft'],
                itemColor: palette.muted,
                itemHoverColor: palette.ink,
                itemSelectedColor: palette.ink,
                itemSelectedBg: palette['surface-elevated'],
                itemHoverBg: palette['surface-card'],
                itemActiveBg: palette['surface-card']
            },
            Dropdown: {
                // 菜单项已有活动背景，键盘导航只需细描边区分焦点与选中项。
                colorPrimaryBorder: palette.muted,
                lineWidthFocus: 1,
                fontSize: 14,
                paddingBlock: 6,
                borderRadiusLG: rounded.lg,
                controlItemBgHover: palette['surface-soft'],
                controlItemBgActive: selectedBg,
                controlItemBgActiveHover: selectedBg,
                colorPrimary: palette.ink
            },
            Message: {
                fontSize: 14,
                contentPadding: '10px 14px',
                borderRadiusLG: rounded.lg,
                contentBg: palette['surface-elevated']
            },
            Notification: { fontSize: 14, fontSizeLG: 15, borderRadiusLG: rounded.xl, paddingLG: spacing.md },
            Spin: { colorPrimary: palette.muted, dotSize: 18, dotSizeSM: 14, dotSizeLG: 24 },
            Alert: {
                fontSize: 14,
                containerBorderRadius: rounded.lg,
                defaultPadding: '10px 14px',
                withDescriptionPadding: spacing.md
            },
            Popover: { fontSize: 14, borderRadiusLG: rounded.lg },
            Popconfirm: { fontSize: 14 },
            Drawer: { fontSize: 14, fontSizeLG: 16, paddingLG: 20 },
            Card: {
                colorBgContainer: palette.canvas,
                colorBorderSecondary: palette['hairline-soft'],
                borderRadiusLG: rounded.lg,
                paddingLG: spacing.xl
            },
            List: {
                colorBgContainer: palette.canvas,
                colorBorderSecondary: palette['hairline-soft']
            },
            Menu: {
                // 全局 colorPrimaryBg 被覆写成 canvas，导致 Menu 选中项背景与底色同色、选中态不可见。
                // 这里显式给出菜单项的 hover / 选中态配色，让选中项有明显高亮。
                itemBg: 'transparent',
                itemColor: palette.body,
                itemHoverBg: palette['surface-soft'],
                itemHoverColor: palette.ink,
                itemSelectedBg: selectedBg,
                itemSelectedColor: palette.ink,
                itemActiveBg: palette['surface-card']
            },
            Modal: {
                titleFontSize: 17,
                fontSize: 14,
                contentBg: palette.canvas,
                headerBg: palette.canvas,
                titleColor: palette.ink,
                colorIcon: palette.muted,
                colorIconHover: palette.ink,
                borderRadiusLG: rounded.xl
            },
            Tooltip: {
                fontSize: 13,
                borderRadius: radius,
                colorBgSpotlight: palette.ink,
                colorTextLightSolid: palette.canvas
            },
            Typography: {
                colorText: palette.ink,
                colorTextDescription: palette.body,
                colorTextSecondary: palette.muted,
                colorTextTertiary: palette['muted-soft'],
                fontFamily: typography['body-md'].fontFamily,
                fontWeightStrong: 500,
                fontSizeHeading1: typography['display-xl'].fontSize,
                fontSizeHeading2: typography['display-lg'].fontSize,
                fontSizeHeading3: typography['display-md'].fontSize,
                fontSizeHeading4: typography['display-sm'].fontSize,
                fontSizeHeading5: typography['title-lg'].fontSize,
                lineHeightHeading1: typography['display-xl'].lineHeight,
                lineHeightHeading2: typography['display-lg'].lineHeight,
                lineHeightHeading3: typography['display-md'].lineHeight,
                lineHeightHeading4: typography['display-sm'].lineHeight,
                lineHeightHeading5: typography['title-lg'].lineHeight
            }
        }
    };
};

/** 组装一套主题定义：预览色样取自调色板，config 由调色板 + 圆角生成 */
const defineTheme = (
    meta: Pick<ThemeDefinition, 'id' | 'name' | 'description' | 'isDark' | 'radius'>,
    palette: Palette
): ThemeDefinition => ({
    ...meta,
    palette,
    preview: {
        primary: palette.primary,
        background: palette.canvas,
        accent: palette['surface-card']
    },
    config: {
        ...buildAntdConfig(palette, meta.radius),
        algorithm: meta.isDark ? antdTheme.darkAlgorithm : antdTheme.defaultAlgorithm
    }
});

/** 主题注册表。新增主题在此追加一项即可，业务组件无需改动。 */
export const themes: Record<ThemeId, ThemeDefinition> = {
    zhuixun: defineTheme(
        {
            id: 'zhuixun',
            name: '追寻',
            description: '白色背景（默认）',
            isDark: false,
            radius: 8
        },
        zhuixunPalette
    ),
    dark: defineTheme({ id: 'dark', name: '深色', description: '低亮度背景', isDark: true, radius: 8 }, darkPalette)
};

/** 默认主题标识，用于缺省与非法值兜底 */
export const DEFAULT_THEME_ID: ThemeId = 'zhuixun';

/** 全部主题列表，供主题选择器渲染 */
export const themeList: ThemeDefinition[] = Object.values(themes);

/**
 * 按标识取主题定义，未知标识回退默认主题。
 * @param themeId 主题标识或待校验的持久化值
 * @returns 对应主题定义，缺失时为默认主题
 */
export const getTheme = (themeId: unknown): ThemeDefinition =>
    // 持久化值可能是 constructor/toString 等原型属性；只有注册表自有项才是主题。
    typeof themeId === 'string' && Object.hasOwn(themes, themeId)
        ? themes[themeId as ThemeId]
        : themes[DEFAULT_THEME_ID];
