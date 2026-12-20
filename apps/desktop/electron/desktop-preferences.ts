import fs from 'node:fs';
import path from 'node:path';

import { app, globalShortcut } from 'electron';

const accelerator = 'CommandOrControl+Shift+Space';

/** 唤起键仅在用户选择后注册。登录启动状态每次从系统读取，不自行维护副本。 */
export function desktopPreferences(show: () => void) {
    const file = path.join(app.getPath('userData'), 'quick-open.enabled');
    const loginSupported = app.isPackaged && (process.platform === 'darwin' || process.platform === 'win32');
    let enabled = fs.existsSync(file);
    let registered = false;
    function register() {
        try {
            return globalShortcut.register(accelerator, show);
        } catch {
            return false;
        }
    }
    function release() {
        if (registered) globalShortcut.unregister(accelerator);
        registered = false;
    }
    if (enabled) registered = register();
    function read() {
        return { enabled, registered, loginSupported, login: loginSupported && app.getLoginItemSettings().openAtLogin };
    }
    function change(key: unknown, value: unknown) {
        if (typeof value !== 'boolean') throw Error('设置值无效');
        if (key === 'login' && loginSupported) {
            app.setLoginItemSettings({ openAtLogin: value });
        } else if (key === 'quickOpen') {
            if (value) {
                if (!registered && !register()) throw Error('快捷键不可用');
                registered = true;
                try {
                    if (!enabled) fs.writeFileSync(file, '1', { flag: 'wx', mode: 0o600 });
                } catch (error) {
                    release();
                    throw error;
                }
            } else {
                fs.rmSync(file, { force: true });
                release();
            }
            enabled = value;
        } else throw Error('不支持该系统设置');
        return read();
    }
    return { read, change, release };
}
