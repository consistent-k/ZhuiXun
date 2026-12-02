import { randomUUID } from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';

import { afterEach, describe, expect, it, vi } from 'vitest';

import { paths } from '@/config/paths';
import { beginWorkspace, readWorkspace, subscribeWorkspace, updateWorkspace } from '@/modules/workspace';

const fileOf = (id: string) => path.join(paths.sessionsDir(), id, 'workspace.json');

afterEach(() => vi.restoreAllMocks());

describe('workspace persistence', () => {
    it('preserves compact snapshots, private permissions and every concurrent update', async () => {
        const id = randomUUID();
        const turnId = randomUUID();
        await beginWorkspace(id, turnId, '/workspace', [], true);
        await Promise.all(
            Array.from({ length: 10 }, (_, index) =>
                updateWorkspace(id, turnId, (turn) => {
                    turn.summary.changedPaths.push(`file-${index}`);
                })
            )
        );
        const state = await readWorkspace(id);
        expect(state.turns[0].summary.changedPaths).toEqual(Array.from({ length: 10 }, (_, i) => `file-${i}`));
        expect(state.turns[0].summary.revision).toBe(11);
        expect(await fs.readFile(fileOf(id), 'utf8')).toBe(JSON.stringify(state));
        if (process.platform !== 'win32') expect((await fs.stat(fileOf(id))).mode & 0o777).toBe(0o600);
        expect(await fs.readdir(path.dirname(fileOf(id)))).toEqual(['workspace.json']);
    });

    it('does not publish or replace the snapshot on failed rename and allows the next update', async () => {
        const id = randomUUID();
        const turnId = randomUUID();
        await beginWorkspace(id, turnId, '/workspace', [], true);
        const before = await fs.readFile(fileOf(id), 'utf8');
        const listener = vi.fn();
        const unsubscribe = subscribeWorkspace(id, listener);
        try {
            const failure = new Error('rename failed');
            vi.spyOn(fs, 'rename').mockRejectedValueOnce(failure);
            await expect(
                updateWorkspace(id, turnId, (turn) => {
                    turn.summary.changedPaths.push('failed');
                })
            ).rejects.toBe(failure);
            expect(listener).not.toHaveBeenCalled();
            expect(await fs.readFile(fileOf(id), 'utf8')).toBe(before);
            expect(await fs.readdir(path.dirname(fileOf(id)))).toEqual(['workspace.json']);
            await updateWorkspace(id, turnId, (turn) => {
                turn.summary.changedPaths.push('saved');
            });
            expect(listener).toHaveBeenCalledTimes(1);
            expect((await readWorkspace(id)).turns[0].summary.changedPaths).toEqual(['saved']);
        } finally {
            unsubscribe();
        }
    });

    it('refuses to overwrite malformed snapshots', async () => {
        const id = randomUUID();
        await fs.mkdir(path.dirname(fileOf(id)), { recursive: true });
        await fs.writeFile(fileOf(id), '{broken');
        await expect(beginWorkspace(id, randomUUID(), '/workspace', [], true)).rejects.toBeInstanceOf(SyntaxError);
        expect(await fs.readFile(fileOf(id), 'utf8')).toBe('{broken');
    });
});
