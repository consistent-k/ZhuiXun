import { Parser } from 'htmlparser2';
import { createElement, Fragment, useMemo, type ReactNode } from 'react';

const elements = new Set(
    'article section div span p strong b i em small pre code h1 h2 h3 h4 h5 h6 ul ol li dl dt dd blockquote table thead tbody tfoot tr td th caption hr br sub sup del mark'.split(
        ' '
    )
);
const hidden = new Set(
    'head title style script noscript iframe object embed audio video svg math template canvas'.split(' ')
);

/** 解析器不接触浏览器 DOM。只保留排版元素，完全丢弃原始属性、样式、URL、脚本及自定义组件。 */
function staticHtml(text: string): ReactNode[] {
    const root: ReactNode[] = [];
    const stack = [{ children: root, skip: false }];
    let count = 0;
    const parser = new Parser({
        onopentag(name) {
            if (stack.length > 64 || ++count > 15000) throw new Error('内容过于复杂');
            stack.push({ children: [], skip: stack.at(-1)!.skip || hidden.has(name) });
        },
        ontext(value) {
            const frame = stack.at(-1)!;
            if (frame.skip) return;
            if (++count > 50000) throw new Error('内容过于复杂');
            frame.children.push(value);
        },
        onclosetag(name) {
            const frame = stack.pop()!;
            if (frame.skip) return;
            const parent = stack.at(-1)!.children;
            const tag = elements.has(name) ? name : Fragment;
            const props = { key: parent.length };
            parent.push(
                name === 'br' || name === 'hr' ? createElement(name, props) : createElement(tag, props, frame.children)
            );
        }
    });
    parser.end(text);
    return root;
}

export default function StaticHtml({ text }: { text: string }) {
    const nodes = useMemo(() => {
        try {
            return staticHtml(text);
        } catch {
            return null;
        }
    }, [text]);
    return (
        <article className="workspace-document">
            <small>静态阅读 · 已停用脚本、样式和外部资源</small>
            {nodes ?? <p>文档过于复杂，请切换到源码。</p>}
        </article>
    );
}
