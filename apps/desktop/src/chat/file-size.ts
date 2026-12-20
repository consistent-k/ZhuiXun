export function formatFileSize(bytes: number) {
    if (bytes < 1024) return `${bytes} B`;
    if (bytes < 1024 ** 2) return `${Number((bytes / 1024).toFixed(1))} KiB`;
    return `${Number((bytes / 1024 ** 2).toFixed(1))} MiB`;
}
