import { afterEach, expect, it, vi } from 'vitest';

import { commandEnv } from '@/platform/sandbox';
afterEach(() => vi.unstubAllEnvs());
it('本机及隔离命令都不继承无关环境变量', () => {
    for (const name of ['TEST_ONLY_KEY', 'SSH_AUTH_SOCK', 'NODE_OPTIONS', 'BASH_ENV']) {
        vi.stubEnv(name, 'fixture');
        expect(commandEnv()).not.toHaveProperty(name);
        expect(commandEnv('/tmp/private')).not.toHaveProperty(name);
    }
    expect(commandEnv('/tmp/private')).toMatchObject({ HOME: '/tmp/private', TMPDIR: '/tmp/private' });
});
