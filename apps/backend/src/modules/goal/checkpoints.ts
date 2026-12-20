import fs from 'node:fs/promises';
import path from 'node:path';

import type { GoalView } from '@zhuixun/shared';
import { z } from 'zod';

import { writeFileAtomic } from '@/config/atomic-json';
import { paths } from '@/config/paths';
import { createLogger } from '@/platform/logging/index';

const log = createLogger('GoalCheckpoints');
const snapshot = z.object({
    sessionId: z.string().min(1),
    goal: z.string().trim().min(1),
    roundsStarted: z.number().int().nonnegative(),
    maxRounds: z.number().int().positive(),
    lastRoundAt: z.number().nonnegative().optional()
});

/** 只保存目标和预算，绝不恢复旧执行许可、工具调用或运行状态。 */
export class GoalCheckpoints {
    private file = path.join(paths.sessionsDir(), '.goal-checkpoints.json');
    private pending = Promise.resolve();
    async load(limit: number) {
        try {
            const raw: unknown = JSON.parse(await fs.readFile(this.file, 'utf8'));
            return z
                .array(snapshot)
                .parse(raw)
                .filter((item) => item.maxRounds <= limit && item.roundsStarted <= item.maxRounds);
        } catch (error) {
            if ((error as NodeJS.ErrnoException).code !== 'ENOENT') log.warn('目标恢复记录不可用，跳过恢复');
            return [];
        }
    }
    save(records: GoalView[]) {
        const data = records
            .filter((r) => r.status === 'running' || r.status === 'armed' || r.canResume)
            .map((r) => snapshot.parse(r));
        this.pending = this.pending
            .then(async () => {
                if (!data.length) {
                    await fs.rm(this.file, { force: true });
                    return;
                }
                await writeFileAtomic(this.file, JSON.stringify(data), { mode: 0o600 });
            })
            .catch(() => log.warn('无法保存自驱进度，本次状态可能无法恢复'));
    }
    flush() {
        return this.pending;
    }
}
