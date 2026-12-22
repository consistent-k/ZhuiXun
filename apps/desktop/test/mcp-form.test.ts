import { expect, it } from 'vitest';

import { canRetainEnv, validateKeys } from '@/pages/skills/components/McpServerForm/validation';

it('请求头按 HTTP 名称忽略大小写检查重复', () => {
    expect(() => validateKeys([{ key: 'Accept' }, { key: 'accept' }], true)).toThrow('请求头名称不能重复');
});

it('环境变量保留大小写，重复项不能覆盖已填值', () => {
    expect(() => validateKeys([{ key: 'PATH' }, { key: 'Path' }], false)).not.toThrow();
    expect(() => validateKeys([{ key: 'LANG' }, undefined, {}, { key: 'LANG' }], false)).toThrow('环境变量名不能重复');
});

it('仅未更换命令和参数的已有环境变量可留空', () => {
    const server = { transport: 'stdio', command: 'node', args: ['••••••••'], env: { SAFE: '' } };
    expect(canRetainEnv(server, 'SAFE', 'node', server.args)).toBe(true);
    expect(canRetainEnv(server, 'NEW', 'node', server.args)).toBe(false);
    expect(canRetainEnv(server, 'SAFE', 'other', server.args)).toBe(false);
    expect(canRetainEnv(server, 'SAFE', 'node', [])).toBe(false);
});
