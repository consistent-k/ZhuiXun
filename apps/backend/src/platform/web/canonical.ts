const signed = /(?:^|[-_])(sig|signature|token|auth|policy)$/i;
const tracking = /^(utm_.+|gclid|fbclid|spm)$/i;
// 仅用于搜索展示和引用核对。不同协议、主机或内容路径可能指向不同资源，不作为权限或请求缓存键。
export function canonicalWebUrl(raw: string) {
    const url = URL.parse(raw);
    if (!url) return raw;
    url.hash = '';
    // 签名链接的顺序、编码和跟踪字段都可能参与验签。
    if ([...url.searchParams.keys()].some((name) => signed.test(name))) return url.href;
    for (const name of [...url.searchParams.keys()]) if (tracking.test(name)) url.searchParams.delete(name);
    url.searchParams.sort();
    return url.href;
}

// 归一化键只用于比较，实际交给 WebFetch 的参数保留原顺序和编码。
export function searchResultUrl(raw: string) {
    const url = URL.parse(raw);
    if (!url || [...url.searchParams.keys()].some((name) => signed.test(name))) return raw;
    url.search = url.search
        .slice(1)
        .split('&')
        .filter((pair) => !tracking.test(new URLSearchParams(pair).keys().next().value ?? ''))
        .join('&');
    return url.href;
}
