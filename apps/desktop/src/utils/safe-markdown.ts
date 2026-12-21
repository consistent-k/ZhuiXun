import type { XMarkdownProps } from '@ant-design/x-markdown';

function webAddress(raw: string) {
    try {
        const address = new URL(raw);
        if (/^https?:$/.test(address.protocol) && !address.username && !address.password)
            return address.href.replaceAll('&', '&amp;').replaceAll('"', '&quot;');
    } catch {
        // 相对资源和非网页协议不会自动交给浏览器。
    }
    return undefined;
}

// 在 Markdown 生成 HTML 时就去掉远程图片，避免解析器在 React 挂载前请求资源。
export const safeRenderer = {
    html: () => '',
    image(token) {
        const address = webAddress(token.href);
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
        return webAddress(token.href) ? false : this.parser.parseInline(token.tokens);
    }
} satisfies NonNullable<XMarkdownProps['config']>['renderer'];
export const safeMarkdown: XMarkdownProps['config'] = { renderer: safeRenderer };
