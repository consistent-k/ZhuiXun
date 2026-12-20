const requests = new Map<string, symbol>();
/** 仅保留在途解析。Symbol 保证关闭后重开同一会话也不会复用旧标识。 */
export function beginFileOpen(id: string) {
    const revision = Symbol();
    requests.set(id, revision);
    return revision;
}
export function isCurrentFileOpen(id: string, revision: symbol) {
    return requests.get(id) === revision;
}
export function endFileOpen(id: string, revision?: symbol) {
    if (revision === undefined || isCurrentFileOpen(id, revision)) requests.delete(id);
}
