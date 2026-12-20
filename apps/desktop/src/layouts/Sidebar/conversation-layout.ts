// 行尺寸同时用于样式和未挂载分段的占位，切换分段时保持滚动高度。
export const rowHeight = 36;
export const rowGap = 2;
export const blockSize = 16;

export function blockHeight(count: number) {
    return count * rowHeight + Math.max(0, count - 1) * rowGap;
}
