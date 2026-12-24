import { parseOffice } from './office';

self.onmessage = ({ data }: { data: { bytes: Uint8Array; type: 'docx' | 'xlsx' } }) => {
    try {
        self.postMessage(parseOffice(data.bytes, data.type));
    } catch (reason) {
        self.postMessage({
            error:
                reason instanceof Error && reason.message.startsWith('文档')
                    ? reason.message
                    : '解析失败，请检查文件是否加密或损坏。'
        });
    }
};
