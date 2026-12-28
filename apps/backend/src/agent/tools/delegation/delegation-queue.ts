/** 会话共享并发槽，每个逻辑轮次独立限额，审批续跑不重置。 */
export const RUN_LIMIT = 16;
export const CONCURRENCY = 4;
export class DelegationQueue {
    private active = 0;
    private turn = { accepted: 0 };
    newTurn() {
        this.turn = { accepted: 0 };
    }
    private waiting = new Set<() => void>();

    async acquire(signal?: AbortSignal, admit?: () => Promise<boolean>): Promise<boolean> {
        signal?.throwIfAborted();
        const turn = this.turn;
        if (turn.accepted >= RUN_LIMIT) return false;
        // 先预留名额再登记委派，避免超额请求替换旧提案。登记被拒时归还名额。
        turn.accepted++;
        if (admit) {
            let admitted = false;
            try {
                admitted = await admit();
            } finally {
                if (!admitted) turn.accepted--;
            }
            if (!admitted) return false;
            signal?.throwIfAborted();
        }
        if (this.active < CONCURRENCY) {
            this.active++;
            return true;
        }
        return new Promise<boolean>((resolve, reject) => {
            const grant = () => {
                signal?.removeEventListener('abort', cancel);
                resolve(true);
            };
            const cancel = () => {
                this.waiting.delete(grant);
                reject(signal?.reason);
            };
            this.waiting.add(grant);
            signal?.addEventListener('abort', cancel, { once: true });
        });
    }

    release() {
        // 直接移交空出的槽位，避免新请求抢在等待者之前执行。
        const next = this.waiting.values().next().value;
        if (!next) {
            this.active--;
            return;
        }
        this.waiting.delete(next);
        next();
    }
}
