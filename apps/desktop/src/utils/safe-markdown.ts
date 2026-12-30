import type { XMarkdownProps } from '@ant-design/x-markdown';

function webAddress(raw: string, base?: string) {
    try {
        if (!raw.trim()) return;
        const address = new URL(raw, base || undefined);
        if (/^https?:$/.test(address.protocol) && !address.username && !address.password)
            return address.href.replaceAll('&', '&amp;').replaceAll('"', '&quot;');
    } catch {
        // 相对资源和非网页协议不会自动交给浏览器。
    }
    return undefined;
}

// 在 Markdown 生成 HTML 时就去掉远程图片，避免解析器在 React 挂载前请求资源。
function renderer(base?: string) {
    return {
        html: () => '',
        image(token) {
            const address = webAddress(token.href, base);
            if (!address) return '〔图片未加载〕';
            return (
                '<a href="' +
                address +
                '" target="_blank" rel="noreferrer noopener">查看外部图片（' +
                new URL(address).hostname +
                '）</a>'
            );
        },
        link(token) {
            const address = webAddress(token.href, base);
            if (!address) return this.parser.parseInline(token.tokens);
            if (base === undefined) return false;
            const title = token.title
                ? ' title="' +
                  token.title
                      .replaceAll('&', '&amp;')
                      .replaceAll('"', '&quot;')
                      .replaceAll('<', '&lt;')
                      .replaceAll('>', '&gt;') +
                  '"'
                : '';
            return `<a href="${address}"${title} target="_blank" rel="noopener noreferrer">${this.parser.parseInline(token.tokens)}</a>`;
        }
    } satisfies NonNullable<XMarkdownProps['config']>['renderer'];
}

export const safeRenderer = renderer();
// 网页正文没有本地文件语义。旧记录即便缺少来源地址，也只能保留有效的绝对网页链接。
export function webMarkdown(base: string): XMarkdownProps['config'] {
    // 无效 base 会使 new URL 连绝对地址也无法解析。来源凭据不能传给站内链接。
    const url = URL.parse(base);
    if (!url || !/^https?:$/.test(url.protocol)) return { renderer: renderer('') };
    url.username = url.password = '';
    return { renderer: renderer(url.href) };
}

export const safeMarkdown: XMarkdownProps['config'] = { renderer: safeRenderer };
