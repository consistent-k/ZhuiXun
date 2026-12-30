import { useEffect, useRef, useState } from 'react';

// 外层只加载固定的本地容器，正文不拼入 URL，也不与应用共享来源或 preload。
export function WebPreview({ text }: { text: string }) {
    return (
        <iframe
            className="workspace-web"
            title="HTML 预览"
            sandbox="allow-scripts"
            allow="camera 'none'; microphone 'none'; geolocation 'none'; clipboard-read 'none'; clipboard-write 'none'; display-capture 'none'; payment 'none'; usb 'none'; serial 'none'; fullscreen 'none'"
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
    const [failed, setFailed] = useState(false);
    useEffect(() => {
        const src = URL.createObjectURL(new Blob([text], { type: 'image/svg+xml' }));
        if (image.current) image.current.src = src;
        return () => URL.revokeObjectURL(src);
    }, [text]);
    if (failed) return <p role="status">无法显示 SVG，请切换到源码检查文件。</p>;
    return <img ref={image} className="workspace-svg" alt={name} onError={() => setFailed(true)} />;
}
