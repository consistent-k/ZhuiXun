import { describe, expect, it, vi } from 'vitest';

import { createConfigMirror } from '../src/stores/config-mirror';

function deferred<T>() {
    let resolve!: (value: T) => void;
    let reject!: (reason: Error) => void;
    const promise = new Promise<T>((yes, no) => {
        resolve = yes;
        reject = no;
    });
    return { promise, resolve, reject };
}

describe('configuration mirror ordering', () => {
    it('shares the initial read and never lets it replace a saved value', async () => {
        const read = deferred<{ value: string }>();
        const publish = vi.fn();
        const load = vi.fn(() => read.promise);
        const mirror = createConfigMirror(load, publish);
        const initial = mirror.hydrate();
        expect(mirror.hydrate()).toBe(initial);
        mirror.apply({ value: 'saved' });
        read.resolve({ value: 'old' });
        await initial;
        expect(load).toHaveBeenCalledTimes(1);
        expect(publish.mock.calls).toEqual([[{ value: 'saved' }]]);
        expect(mirror.hydrate()).toBe(initial);
    });

    it('accepts only the latest started read, including a refresh after a save', async () => {
        const older = deferred<{ value: string }>();
        const newer = deferred<{ value: string }>();
        const publish = vi.fn();
        const load = vi.fn().mockReturnValueOnce(older.promise).mockReturnValueOnce(newer.promise);
        const mirror = createConfigMirror<{ value: string }>(load, publish);
        const first = mirror.refresh();
        mirror.apply({ value: 'saved' });
        const second = mirror.refresh();
        newer.resolve({ value: 'current backend' });
        await second;
        older.resolve({ value: 'stale backend' });
        await first;
        expect(publish.mock.calls).toEqual([[{ value: 'saved' }], [{ value: 'current backend' }]]);
    });

    it('retains the mirror on absent or failed responses and permits an explicit retry', async () => {
        const load = vi
            .fn()
            .mockRejectedValueOnce(new Error('offline'))
            .mockResolvedValueOnce(undefined)
            .mockResolvedValueOnce({ value: 'recovered' });
        const publish = vi.fn();
        const mirror = createConfigMirror<{ value: string }>(load, publish);
        const initial = mirror.hydrate();
        await expect(initial).rejects.toThrow('offline');
        expect(mirror.hydrate()).toBe(initial);
        await mirror.refresh();
        expect(publish).not.toHaveBeenCalled();
        await mirror.refresh();
        expect(publish).toHaveBeenCalledWith({ value: 'recovered' });
    });
});

it('does not publish an older read even when the latest response has no data', async () => {
    const older = deferred<{ value: string }>();
    const publish = vi.fn();
    const load = vi.fn().mockReturnValueOnce(older.promise).mockResolvedValueOnce(undefined);
    const mirror = createConfigMirror<{ value: string }>(load, publish);
    const first = mirror.refresh();
    await mirror.refresh();
    older.resolve({ value: 'old' });
    await first;
    expect(publish).not.toHaveBeenCalled();
});
