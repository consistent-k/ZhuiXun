import { useEffect, useRef, useState } from 'react';

// 外层只加载固定的本地容器，正文不拼入 URL，也不与应用共享来源或 preload。
export function WebPreview({ text }: { text: string }) {
    return (
        <iframe
            className="workspace-web"
            title="HTML 预览"
            sandbox="allow-scripts"
            allow="autoplay 'none'; encrypted-media 'none'; picture-in-picture 'none'; web-share 'none'; camera 'none'; microphone 'none'; geolocation 'none'; clipboard-read 'none'; clipboard-write 'none'; display-capture 'none'; payment 'none'; usb 'none'; serial 'none'; fullscreen 'none'"
            referrerPolicy="no-referrer"
            src={location.protocol === 'app:' ? 'app://preview/preview-host.html' : '/preview-host.html'}
            onLoad={(event) => {
                // sandbox 无同源权限，目标 origin 为 null，只向这个已绑定的容器窗口发送正文。
                event.currentTarget.contentWindow?.postMessage(text, '*');
            }}
        />
    );
}

/** 使用图片解码上下文，不将 SVG 标签或事件处理器挂入应用 DOM。 */
export function SvgPreview({ text, name }: { text: string; name: string }) {
    const image = useRef<HTMLImageElement>(null);
    // 同一组件刷新正文时，解码错误只属于出错的那次加载。
    const [failed, setFailed] = useState<string>();
    if (failed !== undefined && failed !== text) setFailed(undefined);
    useEffect(() => {
        const src = URL.createObjectURL(new Blob([text], { type: 'image/svg+xml' }));
        if (image.current) image.current.src = src;
        return () => URL.revokeObjectURL(src);
    }, [text]);
    if (failed === text) return <p role="status">无法显示 SVG，请切换到源码检查文件。</p>;
    return <img ref={image} className="workspace-svg" alt={name} onError={() => setFailed(text)} />;
}

// 后端依据真实目标确定类型，别名不一定能告知用户将打开网页预览。
export function PreviewType({ name, extension }: { name: string; extension: string }) {
    const type = extension === '.svg' ? 'SVG' : extension === '.html' || extension === '.htm' ? 'HTML' : undefined;
    if (!type || (type === 'SVG' ? /\.svg$/i : /\.html?$/i).test(name)) return null;
    return (
        <span className="workspace-real-type" title="实际文件类型">
            {type}
        </span>
    );
}
