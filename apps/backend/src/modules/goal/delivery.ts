import { createHash } from 'node:crypto';

import type { DeliveryCheck, GoalView, WorkspaceSummary } from '@zhuixun/shared';

import { inspectFile } from '@/modules/workspace';

/** 对齐自驱检查：最近一次有登记的批次为本次交付；仅核对文件身份与范围，不读取内容。 */
export async function checkDelivery(goal: GoalView, work: WorkspaceSummary[]): Promise<DeliveryCheck> {
    const round = goal.rounds?.at(-1);
    const delivery = [...work].reverse().find((turn) => turn.artifacts.length);
    const files = delivery?.artifacts ?? [];
    // revision 由决定接口单独核对。签收本身会增加 revision，不能因此误报文件变化。
    const hash = createHash('sha256').update(JSON.stringify([goal.executionId, files]));
    let issue = round?.issue;
    if (goal.resolution !== 'completed') issue ??= goal.note ?? '执行未完成';
    if (goal.requireReview && !round?.reviewed) issue ??= '未记录通过的独立复核，请重新交付';
    if (goal.requireArtifact && !files.length) issue ??= '未找到正式交付文件';
    for (const file of files) {
        const info = await inspectFile(goal.sessionId, file).catch(() => null);
        hash.update(JSON.stringify(info?.version ?? null));
        if (!info?.stat.size) issue ??= '交付文件为空、已失效或不可访问，请重新交付';
    }
    return { evidence: hash.digest('hex'), files: files.map((file) => file.name), issue };
}
