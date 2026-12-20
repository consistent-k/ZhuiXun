/** 预览宽度使用 CSS 像素，画布按设备密度栅格化。限制异常长页面的位图内存与单边尺寸。 */
export function pdfSize(width: number, height: number, available: number, density: number, zoom = 1) {
    if (![width, height, available, density, zoom].every((value) => Number.isFinite(value) && value > 0)) {
        throw new Error('PDF 页面尺寸无效');
    }
    const display = Math.min(available, width * 2) * zoom;
    const scale = Math.min(
        (display * density) / width,
        16384 / Math.max(width, height),
        Math.sqrt(8_000_000 / (width * height))
    );
    return { display, scale };
}
