import type { ComponentProps, XMarkdownProps } from '@ant-design/x-markdown';
import { XMarkdown } from '@ant-design/x-markdown';
import { memo, useMemo } from 'react';

import { safeRenderer, webMarkdown } from '@/utils/safe-markdown';

import { CodeBlock, CodePre } from '../CodeBlock';
import { parseFileReference } from '../WorkspacePanel/file-reference';
import { FileLink } from '../WorkspacePanel/FileReference';

import useStyles from './styles';
import { useMarkdownBlocks } from './useMarkdownBlocks';
import '@ant-design/x-markdown/themes/light.css';

/**
 * 模块级常量：`XMarkdown` 是 memo 的，但 `components` / `streaming` 一旦在渲染期新建对象就会让它
 * 每次重建 `Parser`/`Renderer` 并整段重解析。这里固定引用，配合下面 `MarkdownBlock` 的 memo 才有效。
 */
function MarkdownTable({ children }: ComponentProps) {
    return (
        <div className="markdown-table-scroll" role="region" aria-label="表格，可横向滚动" tabIndex={0}>
            <table>{children}</table>
        </div>
    );
}

// 网页链接不能再经 FileLink 二次解析，否则站内路径会被当成本地文件或会话附件。
const WEB_COMPONENTS = { table: MarkdownTable, pre: CodePre, code: CodeBlock };
const MD_COMPONENTS = { ...WEB_COMPONENTS, a: FileLink };
const CHAT_COMPONENTS = {
    ...MD_COMPONENTS,
    code: (props: ComponentProps) => <CodeBlock {...props} chat />
};

/** 流式期只给「末尾一块」开：未闭合的表格 / 链接 / 强调先缓存在 XMarkdown 内部，成形后一次落地 */
// 把本地链接编码成安全的相对引用；不关闭 DOMPurify，也不放行任意 URI 协议。
const LINK_MARKDOWN: XMarkdownProps['config'] = {
    renderer: {
        ...safeRenderer,
        link(token) {
            const reference = parseFileReference(token.href);
            if (reference?.kind === 'attachment' && token.href.startsWith('/api/chat/files/')) return false;
            if (reference?.kind !== 'workspace') return safeRenderer.link.call(this, token);
            const href = `/__zhuixun_file_reference__?path=${encodeURIComponent(reference.path)}${reference.line ? `&amp;line=${reference.line}` : ''}`;
            return `<a href="${href}">${this.parser.parseInline(token.tokens)}</a>`;
        }
    }
};

const STREAMING_OPTION: XMarkdownProps['streaming'] = { hasNextChunk: true };

interface MarkdownBlockProps {
    raw: string;
    config: XMarkdownProps['config'];
    /** 该块是否仍在增长（只有末尾块为 true） */
    streaming: boolean;
    components: XMarkdownProps['components'];
}

/**
 * 单个 Markdown 块。`raw` 不变即命中 memo，不再重新解析、不再重建 DOM——
 * 这是流式期间「只重算末尾一块」的关键。
 */
const MarkdownBlock = memo(function MarkdownBlock({ raw, streaming, components, config }: MarkdownBlockProps) {
    return (
        <XMarkdown
            className="x-markdown-light"
            content={raw}
            config={config}
            openLinksInNewTab
            components={components}
            streaming={streaming ? STREAMING_OPTION : undefined}
        />
    );
});

interface StreamingMarkdownProps {
    text: string;
    /** 网页正文使用最终 URL 解析相对链接，空串表示历史记录中没有可用地址。 */
    webBase?: string;
    /** 该段文本是否仍在流式增长 */
    streaming?: boolean;
    /** 文件预览不渲染原始 HTML。 */
    safeFile?: boolean;
}

/**
 * 流式 Markdown：按顶层块切分后逐块渲染。
 *
 * 原来整段交给一个 `XMarkdown`，每 50ms 提交都要把整条回复重新 marked → DOMPurify → html-react-parser，
 * 成本随回复长度线性增长（实测单次提交 50–240ms）。分块后已完成的块被 memo 冻结，实际只重算末尾块。
 *
 * 含引用定义的文档保留整篇解析，避免跨段链接丢失。
 */
export const StreamingMarkdown = memo(function StreamingMarkdown({
    text,
    webBase,
    streaming,
    safeFile
}: StreamingMarkdownProps) {
    const { styles, cx } = useStyles();
    const blocks = useMarkdownBlocks(text, streaming);
    const config = useMemo(() => (webBase === undefined ? LINK_MARKDOWN : webMarkdown(webBase)), [webBase]);

    if (blocks.length === 0) return null;

    return (
        <div className={cx('stream-md', styles.toString())}>
            {blocks.map((block, index) => (
                <MarkdownBlock
                    key={block.key}
                    raw={block.raw}
                    config={config}
                    components={webBase !== undefined ? WEB_COMPONENTS : safeFile ? MD_COMPONENTS : CHAT_COMPONENTS}
                    streaming={Boolean(streaming) && index === blocks.length - 1}
                />
            ))}
        </div>
    );
});

export default StreamingMarkdown;
