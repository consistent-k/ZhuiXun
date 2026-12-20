import { describe, expect, it } from 'vitest';

import { motion } from '@/theme/motion';
import { getTheme, themeList } from '@/theme/themes';

function luminance(hex: string) {
    const [r, g, b] = [1, 3, 5].map((offset) => {
        const value = parseInt(hex.slice(offset, offset + 2), 16) / 255;
        return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
    });
    return r * 0.2126 + g * 0.7152 + b * 0.0722;
}

function contrast(a: string, b: string) {
    const x = luminance(a),
        y = luminance(b);
    return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
}

it('仅提供深色和追寻，旧主题和非法键回退到追寻', () => {
    expect(themeList.map((item) => item.id)).toEqual(['zhuixun', 'dark']);
    for (const key of [undefined, 'retired', 'constructor', '__proto__']) expect(getTheme(key).id).toBe('zhuixun');
});

it('追寻默认画布和浮层使用纯白，选中项有独立底色', () => {
    const { palette, config } = getTheme('zhuixun');
    expect(palette.canvas).toBe('#ffffff');
    expect(config.token?.colorBgElevated).toBe('#ffffff');
    expect(palette['surface-card']).not.toBe(palette.canvas);
});

describe.each(themeList)('$name 文字对比度', ({ palette, config }) => {
    it('键盘焦点和交互动效使用全局参数', () => {
        expect(config.token).toMatchObject({
            lineWidthFocus: 2,
            colorPrimaryBorder: palette.primary,
            motionDurationFast: `${motion.fast / 1000}s`,
            motionDurationMid: `${motion.normal / 1000}s`,
            motionDurationSlow: `${motion.slow / 1000}s`,
            motionEaseInOut: motion.easing
        });
    });

    it('主按钮、危险按钮和开启的开关文字清晰', () => {
        const button = config.components!.Button!;
        for (const bg of [button.colorPrimary, button.colorPrimaryHover, button.colorPrimaryActive]) {
            expect(contrast(button.primaryColor!, bg!)).toBeGreaterThanOrEqual(4.5);
        }
        expect(contrast(button.dangerColor!, config.token!.colorError!)).toBeGreaterThanOrEqual(4.5);
        const toggle = config.components!.Switch!;
        expect(contrast(toggle.colorTextLightSolid!, toggle.colorPrimary!)).toBeGreaterThanOrEqual(4.5);
    });

    it('下拉选中背景与浮层及悬停态可区分', () => {
        const select = config.components!.Select!;
        expect(select.optionSelectedBg).not.toBe(palette['surface-elevated']);
        expect(select.optionSelectedBg).not.toBe(select.optionActiveBg);
        expect(contrast(select.optionSelectedColor!, select.optionSelectedBg!)).toBeGreaterThanOrEqual(4.5);
    });

    it('组件库链接各状态使用当前主题色', () => {
        expect(config.token?.colorLink).toBe(palette.primary);
        expect(config.token?.colorLinkHover).toBe(palette['primary-active']);
        expect(config.token?.colorLinkActive).toBe(palette['primary-active']);
    });
    for (const bg of ['canvas', 'surface-soft', 'surface-card', 'surface-elevated'] as const) {
        it(bg, () => {
            for (const fg of [
                'ink',
                'body-strong',
                'body',
                'muted',
                'muted-soft',
                'primary',
                'primary-active',
                'success',
                'warning',
                'error',
                'accent-teal',
                'accent-amber'
            ] as const) {
                expect(contrast(palette[fg], palette[bg]), fg).toBeGreaterThanOrEqual(4.5);
            }
        });
    }
    it('状态标签的前景与背景保持可读', () => {
        for (const status of ['Success', 'Warning', 'Error', 'Info'] as const) {
            const fg = config.token?.[`color${status}`];
            const bg = config.token?.[`color${status}Bg`];
            expect(contrast(fg!, bg!), status).toBeGreaterThanOrEqual(4.5);
        }
    });
    it('主按钮与终端', () => {
        expect(contrast(palette['on-primary'], palette.primary)).toBeGreaterThanOrEqual(4.5);
        expect(contrast(palette['on-dark'], palette['surface-dark'])).toBeGreaterThanOrEqual(4.5);
    });
});
