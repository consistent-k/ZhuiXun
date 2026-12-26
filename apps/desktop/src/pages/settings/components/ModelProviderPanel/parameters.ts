export const windows = [
    { value: 'auto', label: '自动' },
    ...[8, 16, 32, 64, 128, 200, 256, 512].map((k) => ({ value: k * 1000, label: k + 'K' })),
    { value: 1000000, label: '1M' },
    { value: 2000000, label: '2M' }
];
export const modes = { auto: '不限制', text: '仅文本', image: '文本和图片' };
export function windowLabel(n?: number) {
    return windows.find((o) => o.value === n)?.label ?? (n ? String(n) : '自动');
}
