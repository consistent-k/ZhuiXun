import type { WebSettingsPatch, WebSettingsView } from '@/services';

function parseHosts(text: string) {
    return text
        .split('\n')
        .map((line) => line.trim())
        .filter(Boolean);
}

// 只提交修改项，避免换算显示单位或其他窗口更新时无意覆盖未编辑的设置。
export function webPatch(
    saved: WebSettingsView,
    form: WebSettingsView,
    allowedText: string,
    blockedText: string
): WebSettingsPatch {
    const current = { ...form, allowedHosts: parseHosts(allowedText), blockedHosts: parseHosts(blockedText) };
    return Object.fromEntries(
        Object.entries(current).filter(([key, value]) => {
            const previous = saved[key as keyof WebSettingsView];
            return Array.isArray(value) ? JSON.stringify(previous) !== JSON.stringify(value) : previous !== value;
        })
    );
}
