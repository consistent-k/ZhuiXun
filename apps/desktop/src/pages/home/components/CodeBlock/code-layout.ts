// 超长代码按纯文本展示，避免每个流式片段都构建整棵语法高亮节点树。
export function codeLayout(text: string, language: string) {
    let lines = 1;
    for (let i = 0; i < text.length - 1; i++) if (text[i] === '\n') lines++;
    return { lines, plain: !language || text.length > 32000 || lines > 500 };
}
