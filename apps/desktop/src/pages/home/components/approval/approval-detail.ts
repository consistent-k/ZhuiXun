// 折叠时摘要不代表完整参数，按实际 UTF-8 序列化大小提示。
export function approvalDetailLabel(raw: string) {
    const size = new TextEncoder().encode(raw).length;
    return size > 1200 ? '展开全部（' + size + ' 字节）' : '完整参数';
}
