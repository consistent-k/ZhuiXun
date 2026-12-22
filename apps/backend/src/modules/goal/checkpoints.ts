import fs from 'node:fs/promises';
import path from 'node:path';

import type { GoalView } from '@zhuixun/shared';
import { z } from 'zod';

import { writeFileAtomic } from '@/config/atomic-json';
import { paths } from '@/config/paths';
import { createLogger } from '@/platform/logging/index';

import { progressSchema } from './progress';

const log = createLogger('GoalCheckpoints');
const snapshot = progressSchema.extend({
    note: z.string().optional(),
    sessionId: z.string().min(1),
    goal: z.string().trim().min(1),
    roundsStarted: z.number().int().nonnegative(),
    maxRounds: z.number().int().positive(),
    lastRoundAt: z.number().nonnegative().optional()
});

/** 只保存目标、预算和轮次摘要，绝不恢复旧执行许可、工具调用或运行状态。 */
export class GoalCheckpoints {
    private file = path.join(paths.sessionsDir(), '.goal-checkpoints.json');
    private blocked = false;
    private pending = Promise.resolve(true);
    async load(limit: number) {
        this.blocked = false;
        let loaded = false;
        try {
            const source = await fs.readFile(this.file);
            loaded = true;
            let raw: unknown;
            try {
                raw = JSON.parse(source.toString('utf8'));
            } catch {
                raw = null;
            }
            const records: z.infer<typeof snapshot>[] = [];
            for (const value of Array.isArray(raw) ? raw : []) {
                const parsed = snapshot.safeParse(value);
                if (
                    parsed.success &&
                    parsed.data.maxRounds <= limit &&
                    parsed.data.roundsStarted <= parsed.data.maxRounds
                )
                    records.push(parsed.data);
            }
            if (!Array.isArray(raw) || records.length !== raw.length) {
                // 原字节备份成功后才发布有效记录；权限或磁盘故障仍阻止执行。
                await writeFileAtomic(this.file + '.corrupt-' + Date.now(), source, { createOnly: true });
                await writeFileAtomic(this.file, JSON.stringify(records));
                log.warn('已备份异常目标进度并恢复有效记录', { count: records.length });
            }
            return records;
        } catch (error) {
            if (loaded || (error as NodeJS.ErrnoException).code !== 'ENOENT') {
                this.blocked = true;
                log.warn('目标恢复记录不可用，禁止覆盖原文件');
            }
            return [];
        }
    }
    save(records: GoalView[]) {
        if (this.blocked) {
            this.pending = Promise.resolve(false);
            return;
        }
        const snapshotRecords = structuredClone(records);
        this.pending = this.pending
            .then(async () => {
                const data = snapshotRecords
                    .filter(
                        (r) =>
                            r.status === 'running' ||
                            r.status === 'armed' ||
                            r.canResume ||
                            r.awaitingApproval ||
                            r.resolution
                    )
                    .map((r) => snapshot.parse(r));
                if (!data.length) {
                    await fs.rm(this.file, { force: true });
                    return true;
                }
                await writeFileAtomic(this.file, JSON.stringify(data), { mode: 0o600 });
                return true;
            })
            .catch(() => {
                log.warn('无法保存自驱进度，本次状态可能无法恢复');
                return false;
            });
    }
    flush() {
        return this.pending;
    }
}
