import type { ColorKey } from './tokens';

export const zhuixunPalette: Palette = {
    primary: '#214bc1',
    'primary-active': '#183a9e',
    'primary-disabled': '#dce3f4',

    canvas: '#ffffff',
    'surface-elevated': '#ffffff',
    'surface-soft': '#f7f8fa',
    'surface-card': '#eef0f3',
    'surface-cream-strong': '#ced3dc',
    'surface-dark': '#202b49',
    'surface-dark-elevated': '#2b385a',
    'surface-dark-soft': '#17203a',

    ink: '#202536',
    'body-strong': '#313747',
    body: '#414656',
    muted: '#5d6170',
    'muted-soft': '#616570',
    'on-primary': '#ffffff',
    'on-dark': '#ffffff',
    'on-dark-soft': '#c3cbde',

    hairline: '#e1e4e9',
    'hairline-soft': '#eef0f3',

    success: '#326f4e',
    warning: '#8b580f',
    error: '#aa353b',

    'accent-teal': '#306d61',
    'accent-amber': '#8d570f'
};

/** 一套主题的语义调色板：覆盖全部语义色 key，提供真实色值（hex / rgba） */
export type Palette = Record<ColorKey, string>;

/** 深浅色共用语义色，媒体文件保持真实颜色。 */
export const darkPalette: Palette = {
    primary: '#8caeff',
    'primary-active': '#b3c8ff',
    'primary-disabled': '#303c58',
    canvas: '#17191f',
    'surface-elevated': '#292d38',
    'surface-soft': '#20232c',
    'surface-card': '#292d38',
    'surface-cream-strong': '#444b5e',
    'surface-dark': '#11131a',
    'surface-dark-elevated': '#242833',
    'surface-dark-soft': '#1b1e27',
    ink: '#f1f3fa',
    'body-strong': '#e4e8f3',
    body: '#cdd3e2',
    muted: '#a8b1c6',
    'muted-soft': '#99a3ba',
    'on-primary': '#14203b',
    'on-dark': '#f1f3fa',
    'on-dark-soft': '#a8b1c6',
    hairline: '#414859',
    'hairline-soft': '#343a49',
    success: '#79c69a',
    warning: '#e9ba6c',
    error: '#ff929c',
    'accent-teal': '#7ccabd',
    'accent-amber': '#e9ba6c'
};
