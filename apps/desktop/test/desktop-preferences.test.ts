import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ root: '', register: vi.fn(), unregister: vi.fn(), login: vi.fn() }));
vi.mock('electron', () => ({
    app: { getPath: () => mocks.root, isPackaged: false, setLoginItemSettings: mocks.login },
    globalShortcut: { register: mocks.register, unregister: mocks.unregister }
}));

import { desktopPreferences } from '../electron/desktop-preferences';

it('默认不抢快捷键，冲突时不保存，注册成功才恢复并可解除', () => {
    mocks.root = fs.mkdtempSync(path.join(os.tmpdir(), 'zx-open-'));
    try {
        const show = vi.fn();
        const prefs = desktopPreferences(show);
        expect(prefs.read()).toMatchObject({ enabled: false, registered: false, loginSupported: false });
        expect(mocks.register).not.toHaveBeenCalled();
        expect(() => prefs.change('login', true)).toThrow();
        expect(mocks.login).not.toHaveBeenCalled();
        mocks.register.mockReturnValue(false);
        expect(() => prefs.change('quickOpen', true)).toThrow();
        expect(prefs.read().enabled).toBe(false);
        mocks.register.mockReturnValue(true);
        expect(prefs.change('quickOpen', true).registered).toBe(true);
        expect(mocks.register).toHaveBeenLastCalledWith('CommandOrControl+Shift+Space', show);
        prefs.release();
        expect(mocks.unregister).toHaveBeenCalledTimes(1);
        mocks.register.mockReturnValue(false);
        const retry = desktopPreferences(show);
        expect(retry.read()).toMatchObject({ enabled: true, registered: false });
        retry.change('quickOpen', false);
        expect(desktopPreferences(show).read().enabled).toBe(false);
        expect(() => prefs.change('quickOpen', 'true')).toThrow();
    } finally {
        fs.rmSync(mocks.root, { recursive: true, force: true });
    }
});
