import './prism-worker-config';
import { syntaxRanges } from './syntax';

self.onmessage = ({ data }: { data: { text: string; filename: string } }) => {
    try {
        self.postMessage(syntaxRanges(data.text.replace(/\r\n?/g, '\n'), data.filename));
    } catch {
        // 无法解析时保留原文，避免影响复制、定位与引用。
        self.postMessage([]);
    }
};
