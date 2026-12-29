import fs from 'node:fs/promises';
import path from 'node:path';

import { Output, generateText } from 'ai';
import { z } from 'zod';

import { createModel } from '@/agent/model/provider';
import { activeModel } from '@/config/model';
import { getMemorySettings } from '@/config/settings-store';
import type { ResolvedModel } from '@/config/types';
import { createLogger } from '@/platform/logging/index';

import { scanManifest } from './manifest';
import { applyMemoryOps, parseMemoryOps } from './ops';
import { EXTRACTION_SYSTEM, DREAM_SYSTEM } from './prompts';
import { globalMemoryRoot, resolveMemoryRoot } from './scope';
import { getMemoryStore } from './store';
import type { MemoryManifestItem } from './types';

// 整体校验信封，操作在 parseMemoryOps 内逐项严格校验，避免坏条目吞掉合法操作。
const memoryOutput = Output.object({ schema: z.object({ operations: z.array(z.unknown()) }).strict() });
const log = createLogger('Memory');

/** 对话转写（供抽取分析）：只取纯文本的 user/assistant 消息。 */
export interface TranscriptMessage {
    role: 'user' | 'assistant';
    content: string;
}

const TRANSCRIPT_CHAR_CAP = 12_000;
const MIN_USER_CHARS = 3;

const DREAM_LOCK_FILE = '.consolidate-lock';
const DREAM_MIN_INTERVAL_MS = 24 * 60 * 60 * 1000;
const DREAM_SCAN_THROTTLE_MS = 10 * 60 * 1000;
const DREAM_MIN_RECORDS = 3;

function manifestEntries(items: readonly MemoryManifestItem[]) {
    return items.slice(0, 200).map(({ name, type, description }) => ({ name, type, description }));
}

function recentTranscript(messages: readonly TranscriptMessage[]) {
    let latest = messages.length - 1;
    while (latest >= 0 && messages[latest].role !== 'user') latest--;
    if (latest < 0) return [];
    const user = messages[latest];
    // 按 Unicode 码点计最低输入量，不猜测短句含义。先为最新用户消息留出预算，防止长回复挤掉它。
    if (Array.from(user.content.trim().slice(0, MIN_USER_CHARS * 2)).length < MIN_USER_CHARS) return [];
    const content = user.content.slice(-TRANSCRIPT_CHAR_CAP);
    let remaining = TRANSCRIPT_CHAR_CAP - content.length;
    const result: TranscriptMessage[] = [];
    function appendRecent(start: number, end: number) {
        for (let i = end - 1; i >= start && remaining > 1; i--) {
            const text = messages[i].content.slice(1 - remaining);
            result.push({ role: messages[i].role, content: text });
            remaining -= text.length + 1;
        }
    }
    appendRecent(latest + 1, messages.length);
    result.push({ role: 'user', content });
    appendRecent(0, latest);
    return result.reverse();
}

/** 仅注入配置读取与模型边界；在途状态归实例所有，默认实例仍供生产入口共用。 */
export function createMemoryMaintenance(
    deps: {
        getSettings?: typeof getMemorySettings;
        getModel?: typeof activeModel;
        modelFactory?: typeof createModel;
    } = {}
) {
    const settingsReader = deps.getSettings ?? getMemorySettings;
    const modelReader = deps.getModel ?? activeModel;
    const modelFactory = deps.modelFactory ?? createModel;

    /** P1：每轮结束后从对话抽取记忆并写入。best-effort，不抛错。 */
    async function runExtraction(input: {
        transcript: readonly TranscriptMessage[];
        projectId?: string;
        sessionId?: string;
        model: ResolvedModel;
        signal?: AbortSignal;
    }): Promise<void> {
        const transcript = recentTranscript(input.transcript);
        if (!transcript.length) return;

        const hasProject = !!input.projectId;
        const revisions = {
            global: getMemoryStore(globalMemoryRoot()).revision(),
            project: hasProject ? getMemoryStore(resolveMemoryRoot('project', input.projectId)).revision() : undefined
        };
        const [globalItems, projectItems] = await Promise.all([
            scanManifest(globalMemoryRoot()),
            hasProject ? scanManifest(resolveMemoryRoot('project', input.projectId)) : Promise.resolve([])
        ]);
        const manifest = {
            global: manifestEntries(globalItems),
            project: hasProject ? manifestEntries(projectItems) : undefined
        };
        try {
            const { output } = await generateText({
                output: memoryOutput,
                model: modelFactory(input.model),
                instructions: EXTRACTION_SYSTEM,
                prompt: JSON.stringify({ manifest, transcript }),
                maxOutputTokens: 1024,
                temperature: 0,
                abortSignal: input.signal
            });
            const ops = parseMemoryOps(output.operations, hasProject).filter(
                (op) => op.action !== 'delete' || manifest[op.scope]?.some((item) => item.name === op.name)
            );
            if (ops.length === 0) return;
            const result = await applyMemoryOps(ops, {
                revisions,
                projectId: input.projectId,
                sessionId: input.sessionId
            });
            if (result.written || result.deleted) {
                log.info('记忆抽取完成', { ...result, projectId: input.projectId });
            }
        } catch (err) {
            log.warn('记忆抽取失败（忽略）', { err });
        }
    }

    // ---------------- P2：dream 整理 ----------------

    let dreamLastScanAtMs = 0;
    let dreamRunning = false;

    function dreamLockPath(): string {
        return path.join(globalMemoryRoot(), DREAM_LOCK_FILE);
    }

    function isLiveProcess(pid: number): boolean {
        if (pid <= 1) return false;
        try {
            process.kill(pid, 0);
            return true;
        } catch {
            return false;
        }
    }

    /** 读上次整理时间（锁文件 mtime）。 */
    async function readLastConsolidatedAt(): Promise<number> {
        try {
            return (await fs.stat(dreamLockPath())).mtimeMs;
        } catch {
            return 0;
        }
    }

    /**
     * 取锁：仅当**别的**存活进程持有新鲜锁（<1h）时放弃；本进程自身的旧锁不拦截本进程
     * （同进程并发由 {@link dreamRunning} 内存标志拦截），否则「立即整理」会被上次遗留的自锁静默拦截 1 小时。
     * 成功返回 true。
     */
    async function acquireDreamLock(): Promise<boolean> {
        const lock = dreamLockPath();
        try {
            const [stat, content] = await Promise.all([fs.stat(lock), fs.readFile(lock, 'utf8')]);
            const pid = Number.parseInt(content.trim(), 10);
            if (
                pid !== process.pid &&
                Number.isFinite(pid) &&
                isLiveProcess(pid) &&
                Date.now() - stat.mtimeMs < 60 * 60 * 1000
            ) {
                return false;
            }
        } catch {
            // 无锁或不可读：按无主处理
        }
        await fs.mkdir(globalMemoryRoot(), { recursive: true });
        await fs.writeFile(lock, String(process.pid), 'utf8');
        return true;
    }

    /** 整理单层：读全部记录 → LLM 合并/去重/纠错 → 应用。 */
    async function consolidateLayer(
        scope: 'global' | 'project',
        projectId: string | undefined,
        model: ResolvedModel
    ): Promise<void> {
        const store = getMemoryStore(resolveMemoryRoot(scope, projectId));
        const revisions = { [scope]: store.revision() };
        const items = await store.list();
        if (items.length < DREAM_MIN_RECORDS) return;
        // 控制单次整理的上下文，不让索引大小决定一次请求的内存和模型用量。
        for (let offset = 0; offset < items.length; offset += 25) {
            const records = await Promise.all(items.slice(offset, offset + 25).map((it) => store.read(it.name)));
            // 模型只能改本批完整展示的记录，不能根据截断片段删除或覆盖原文。
            const complete = records.filter((r): r is NonNullable<typeof r> => !!r && r.content.length <= 4000);
            if (!complete.length) continue;
            const allowed = new Set(complete.map((r) => r.name));
            try {
                const { output } = await generateText({
                    output: memoryOutput,
                    model: modelFactory(model),
                    instructions: DREAM_SYSTEM,
                    prompt: JSON.stringify({
                        scope,
                        date: new Date().toISOString().slice(0, 10),
                        records: complete.map(({ name, type, description, content }) => ({
                            name,
                            type,
                            description,
                            content
                        }))
                    }),
                    maxOutputTokens: 2048,
                    temperature: 0
                });
                const ops = parseMemoryOps(output.operations, scope === 'project', scope)
                    .filter((op) => allowed.has(op.name))
                    .map((op) => ({ ...op, scope }));
                if (ops.length === 0) continue;
                const result = await applyMemoryOps(ops, { projectId, revisions });
                log.info('记忆整理完成', { scope, projectId, ...result });
            } catch (err) {
                log.warn('记忆整理失败（忽略）', { scope, err });
            }
        }
    }

    /**
     * P2：触发 dream 整理。机会式——`force=false` 时经双闸（扫描节流 + 距上次 ≥24h）与进程锁，绝大多数调用廉价跳过；
     * `force=true`（设置页「立即整理」）跳过时间闸但仍走锁。整理全局层，有 projectId 时附带该项目层。
     */
    async function runMemoryDream(input: { projectId?: string; force?: boolean } = {}): Promise<void> {
        if (!settingsReader().enabled) return;
        const model = modelReader();
        if (!model) return;

        if (dreamRunning) return;
        // 回归证明：在异步取锁后才置位会让并发 force 请求同时通过，必须在首个 await 前占用护栏。
        dreamRunning = true;
        try {
            const now = Date.now();
            if (!input.force) {
                if (now - dreamLastScanAtMs < DREAM_SCAN_THROTTLE_MS) return;
                dreamLastScanAtMs = now;
                if (now - (await readLastConsolidatedAt()) < DREAM_MIN_INTERVAL_MS) return;
            }
            if (!(await acquireDreamLock())) return;
            await consolidateLayer('global', undefined, model);
            if (input.projectId) await consolidateLayer('project', input.projectId, model);
            // 刷新锁 mtime 作为「上次整理时间」
            await fs.writeFile(dreamLockPath(), String(process.pid), 'utf8').catch(() => {});
        } finally {
            dreamRunning = false;
        }
    }

    // 每会话抽取在途护栏：避免同一会话多轮并发抽取互相覆盖。
    const extracting = new Set<string>();

    /**
     * 轮结束后的记忆维护入口（P1 抽取 + P2 整理），由 chat onFinish fire-and-forget 调用。
     * 关闭记忆或无激活模型时直接返回；各步 best-effort，不抛错、不阻塞对话。
     */
    async function runMemoryMaintenance(input: {
        transcript: readonly TranscriptMessage[];
        projectId?: string;
        sessionId?: string;
    }): Promise<void> {
        const settings = settingsReader();
        if (!settings.enabled) return;
        const model = modelReader();
        if (!model) return;

        if (settings.autoExtract) {
            const key = input.sessionId ?? 'default';
            if (!extracting.has(key)) {
                extracting.add(key);
                try {
                    await runExtraction({ ...input, model });
                } finally {
                    extracting.delete(key);
                }
            }
        }

        if (settings.autoDream) {
            void runMemoryDream({ projectId: input.projectId });
        }
    }

    return { runMemoryDream, runMemoryMaintenance };
}

export const { runMemoryDream, runMemoryMaintenance } = createMemoryMaintenance();
