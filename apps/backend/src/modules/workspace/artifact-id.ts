import { createHash } from 'node:crypto';

/** 按交付轮次区分同一路径。ID 仅定位登记记录，不能用于读取文件。 */
export function artifactId(conversationId: string, turnId: string, path: string) {
    return (
        conversationId +
        '.' +
        createHash('sha256')
            .update(JSON.stringify([turnId, path]))
            .digest('hex')
    );
}
