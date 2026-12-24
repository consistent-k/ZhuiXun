import { createHash, randomUUID } from 'node:crypto';
import { constants, lstatSync, realpathSync, renameSync, type Stats } from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';

import type { ArtifactHistory, ArtifactVersion, ArtifactVersionAction, WorkspaceFileReference } from '@zhuixun/shared';

import { KeyedSerialQueue, writeFileAtomic } from '@/config/atomic-json';
import { getConversationStore } from '@/modules/conversations';
import { getPolicyEngine, inspectProjectEdit } from '@/modules/permission';
import { getProjectStore, primaryRootPath } from '@/modules/projects';
import { createLogger } from '@/platform/logging/index';

import { artifactId } from './artifacts';
import { fingerprint, inspectFile, readTicketContent, resolveFile, ticketFor, WorkspaceError } from './files';
import { mutateWorkspace, readWorkspace, type SavedVersion, versionPath } from './store';

const log = createLogger('ArtifactVersions');
const maxCount = 20;
const maxBytes = 64 * 1024 * 1024;
const operations = new KeyedSerialQueue();
// 列表核对只绑定当前文件票据。新票据即使文件指纹相同，也必须重新核对后才能写入。
const reviewed = new WeakMap<ReturnType<typeof ticketFor>, string>();
const digest = (data: Buffer) => createHash('sha256').update(data).digest('hex');
const changed = () => new WorkspaceError(409, '文件已变化，请重新打开版本记录并核对差异');
const missing = () => new WorkspaceError(404, '未找到成果或版本，可能已被移除');
type Reference = Extract<WorkspaceFileReference, { kind: 'workspace' }>;

function isRegistered(turns: Awaited<ReturnType<typeof readWorkspace>>['turns'], ref: Reference) {
    return turns.some(
        (t) =>
            t.summary.turnId === ref.turnId &&
            t.summary.artifacts.some((a) => a.kind === 'workspace' && a.path === ref.path)
    );
}

/** 同一会话同一规范路径共用时间线。轮次保留在元数据中，随回滚移除。 */
async function snapshot(
    id: string,
    ref: Reference,
    data: Buffer,
    source: ArtifactVersion['source'],
    turnId = ref.turnId
) {
    const hash = digest(data);
    const key = randomUUID();
    let created = false;
    let history: SavedVersion[] = [];
    try {
        await mutateWorkspace(id, async (state) => {
            if (!turnId || !isRegistered(state.turns, ref) || !state.turns.some((t) => t.summary.turnId === turnId))
                throw missing();
            const versions = state.versions ?? [];
            history = versions.filter((v) => v.path === ref.path);
            if (history[0]?.digest === hash) return false;
            const v: SavedVersion = {
                id: key,
                digest: hash,
                turnId,
                path: ref.path,
                source: source === 'external' && !history.length ? 'baseline' : source,
                size: data.length,
                createdAt: Date.now()
            };
            await writeFileAtomic(versionPath(id, key), data, { mode: 0o600, createOnly: true });
            created = true;
            // 先限制单个成果数量，再按会话总容量淘汰最旧记录。即使空文件也限制记录数。
            let bytes = 0,
                count = 0;
            state.versions = [v, ...versions]
                .filter((item) => item.path !== ref.path || ++count <= maxCount)
                .slice(0, 1000);
            const over = state.versions.findIndex((item) => (bytes += item.size) > maxBytes);
            if (over >= 0) state.versions.length = over;
            history = state.versions.filter((item) => item.path === ref.path);
        });
        return history;
    } catch (error) {
        if (created) await fs.rm(versionPath(id, key), { force: true }).catch(() => log.warn('未能清理未提交的快照'));
        throw error;
    }
}

/** 自动记录只读取已登记且无需用户确认的文件。ask 由用户打开历史时显式确认。 */
export async function captureArtifact(id: string, turnId: string, target: string, source: 'agent' | 'register') {
    try {
        const turns = (await readWorkspace(id)).turns;
        const turn = turns.find((t) => t.summary.turnId === turnId);
        if (!turn) return;
        const raw = path.resolve(turn.cwd, target);
        const real = await fs.realpath(raw);
        const owner = [...turns]
            .reverse()
            .find((t) => t.summary.artifacts.some((a) => a.kind === 'workspace' && a.path === real));
        if (!owner) return;
        const ref: Reference = {
            kind: 'workspace',
            path: real,
            name: path.basename(real),
            turnId: owner.summary.turnId
        };
        await operations.run(real, async () => {
            const file = await resolveFile(id, ref);
            if (file.approvalRequired || file.tooLarge) return;
            const { data, info } = await readTicketContent(id, file.fileId, true);
            if (info.real !== ref.path) throw changed();
            await snapshot(id, ref, data, source, turnId);
        });
    } catch {
        // 历史记录失败不应改变已成功的工具调用结果，日志不含路径或正文。
        log.warn('无法自动保存成果版本');
    }
}

async function loadVersion(id: string, v: SavedVersion) {
    const file = await fs.open(
        versionPath(id, v.id),
        constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0)
    );
    try {
        const st = await file.stat();
        if (!st.isFile() || st.nlink !== 1 || st.size !== v.size || st.size > maxBytes) throw changed();
        const data = Buffer.alloc(st.size);
        let pos = 0;
        while (pos < data.length) {
            const { bytesRead } = await file.read(data, pos, data.length - pos, pos);
            if (!bytesRead) throw changed();
            pos += bytesRead;
        }
        if (digest(data) !== v.digest) throw new WorkspaceError(409, '历史快照损坏，无法使用');
        return data;
    } finally {
        await file.close();
    }
}

function asText(data: Buffer) {
    const text = data.toString('utf8');
    if (text.includes('\0') || !Buffer.from(text).equals(data)) throw new WorkspaceError(415, '只支持 UTF-8 文本编辑');
    return text;
}
function expose({ id, createdAt, source, size }: SavedVersion): ArtifactVersion {
    return { id, createdAt, source, size };
}

/** 主工作目录之外一律不允许回写。读写策略、路径身份和用户确认时的版本均须仍有效。 */
async function validateWrite(id: string, ref: Reference) {
    const turn = (await readWorkspace(id)).turns.find((t) => t.summary.turnId === ref.turnId);
    const conversation = await getConversationStore().get(id);
    if (!turn || !conversation) throw missing();
    const project = conversation.projectId ? await getProjectStore().get(conversation.projectId) : conversation;
    const root = turn.temporary ? turn.cwd : project && primaryRootPath({ roots: project.roots ?? [] });
    const forbidden = new WorkspaceError(403, '仅允许编辑主工作目录内的普通非敏感文件');
    if (!root) throw forbidden;
    const realRoot = await fs.realpath(root);
    const relative = path.relative(realRoot, ref.path).split(path.sep).join('/');
    const identity = await inspectProjectEdit(realRoot, relative);
    if (realRoot !== (await fs.realpath(turn.cwd)) || !identity) throw forbidden;
    // 整体写回也能改变被 Edit 规则保护的内容，必须同时遵守两种路径规则。
    const policy = getPolicyEngine();
    const context = { cwd: turn.cwd };
    const write = await policy.evaluate('Write', { path: ref.path }, context);
    const edit = await policy.evaluate('Edit', { file_path: ref.path }, context);
    if (write.decision === 'deny' || edit.decision === 'deny')
        throw new WorkspaceError(403, '写入权限规则禁止修改该文件');
    return identity;
}

// 先将完整新内容写入同目录独占临时文件。磁盘满、同步失败或授权失效时不能截断交付原件。
async function publishVersion(target: string, data: Buffer, expected: string, check: () => Promise<string>) {
    const identity = await check();
    const parent = path.dirname(target);
    const directory = await fs.lstat(parent);
    const original = await fs.lstat(target);
    const uid = process.getuid?.();
    if (!original.isFile() || original.nlink !== 1 || fingerprint(original) !== expected || !directory.isDirectory())
        throw changed();
    if (uid !== undefined && (original.uid !== uid || (original.mode & 0o7000) !== 0))
        throw new WorkspaceError(403, '不能替换其他用户或带特殊权限的文件');
    // rename 仅要求目录可写，另行检查目标本身的写入权限。
    await fs.access(target, constants.W_OK);
    const temp = path.join(parent, '.artifact-' + randomUUID() + '.tmp');
    const handle = await fs.open(temp, 'wx', 0o600);
    let created: Stats | undefined;
    let published = false;
    const same = (a: Stats, b: Stats) => a.dev === b.dev && a.ino === b.ino;
    const verifyParent = () => {
        if (realpathSync(parent) !== parent || !same(lstatSync(parent), directory)) throw changed();
    };
    try {
        created = await handle.stat();
        verifyParent();
        if (created.nlink !== 1 || !same(created, lstatSync(temp))) throw changed();
        await handle.writeFile(data);
        if (uid !== undefined && original.gid !== created.gid) await handle.chown(uid, original.gid);
        await handle.chmod(original.mode & 0o777);
        await handle.sync();
        const complete = await handle.stat();
        if (complete.size !== data.length || complete.nlink !== 1) throw changed();
        await handle.close();
        if ((await check()) !== identity) throw changed();
        // 将最后一次身份检查紧邻提交，中间不让出事件循环。
        verifyParent();
        const staged = lstatSync(temp);
        if (!same(complete, staged) || staged.nlink !== 1 || fingerprint(staged) !== fingerprint(complete))
            throw changed();
        const current = lstatSync(target);
        if (!same(original, current) || current.nlink !== 1 || fingerprint(current) !== expected) throw changed();
        renameSync(temp, target);
        published = true;
    } catch (error) {
        if (error instanceof WorkspaceError) throw error;
        throw new WorkspaceError(500, '无法保存新版本，请检查磁盘空间和文件权限');
    } finally {
        await handle.close().catch(() => undefined);
        if (!published && created) {
            try {
                verifyParent();
                if (same(created, lstatSync(temp))) await fs.unlink(temp);
            } catch {
                log.warn('无法安全移除临时版本');
            }
        }
    }
}

export async function artifactVersions(id: string, key: string, fileId: string, action: ArtifactVersionAction) {
    const ticket = ticketFor(id, fileId);
    const ref = ticket.ref;
    if (ref.kind !== 'workspace' || !ref.turnId || artifactId(id, ref.turnId, ref.path) !== key) throw missing();
    return operations.run(ref.path, async () => {
        const state = await readWorkspace(id);
        if (!isRegistered(state.turns, ref)) throw missing();
        const recheck = async () => {
            const info = await inspectFile(id, ref);
            if (info.real !== ref.path || info.version !== ticket.version) throw changed();
            if (info.approvalRequired && !ticket.historyApproved) throw new WorkspaceError(428, '请先确认读取版本');
            ticketFor(id, fileId);
        };
        await recheck();
        const { data, info } = await readTicketContent(id, fileId, true);
        if (info.real !== ref.path) throw changed();
        const text = info.preview === 'text' || info.preview === 'markdown';
        const versions = (state.versions ?? []).filter((v) => v.path === ref.path);
        if (action.action === 'list') {
            const history = await snapshot(id, ref, data, 'external');
            await recheck();
            const currentText = text ? asText(data) : undefined;
            if (!history[0]) throw missing();
            reviewed.set(ticket, history[0].id);
            return {
                versions: history.map(expose),
                currentText,
                maxCount,
                maxBytes
            } satisfies ArtifactHistory;
        }
        if (action.action !== 'read' && (!versions.length || reviewed.get(ticket) !== versions[0].id)) throw changed();
        if (action.action === 'clear') {
            await recheck();
            await mutateWorkspace(id, (state) => {
                const current = state.versions?.find((v) => v.path === ref.path);
                if (current?.id !== action.latest || current.digest !== digest(data)) throw changed();
                state.versions = state.versions?.filter((v) => v.path !== ref.path || v.id === current.id);
            });
            return { ok: true };
        }
        const v = versions.find((v) => v.id === action.version);
        if (!v) throw missing();
        if (action.action === 'read') {
            if (!text) throw new WorkspaceError(415, '此格式仅支持版本恢复');
            const old = await loadVersion(id, v);
            await recheck();
            return { text: asText(old) };
        }
        // 必须先经过历史面板核对当前正文，避免直接用刚获得的新票据覆盖外部修改。
        if (versions[0]?.digest !== digest(data)) throw changed();
        if (action.action === 'edit' && !text) throw new WorkspaceError(415, '仅支持编辑文本');
        const next = action.action === 'restore' ? await loadVersion(id, v) : Buffer.from(action.text);
        if (next.length > info.limit) throw new WorkspaceError(413, '新版本超过文件大小限制');
        if (text) asText(next);
        const check = async () => {
            const identity = await validateWrite(id, ref);
            await recheck();
            return identity;
        };
        await publishVersion(ref.path, next, ticket.version, check);
        reviewed.delete(ticket);
        try {
            await snapshot(id, ref, next, action.action);
        } catch {
            throw new WorkspaceError(500, '文件已更新，但未能保存新版本，请重新打开核对');
        }
        return { ok: true };
    });
}
