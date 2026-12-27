import { fileURLToPath } from 'node:url';

import { ESLint } from 'eslint';
import { describe, expect, it } from 'vitest';

// 使用真实根配置，确保 CI 的 pnpm lint 与这里验证的规则完全相同。
const eslint = new ESLint({ cwd: fileURLToPath(new URL('../../../../', import.meta.url)) });
const configFile = 'apps/backend/src/config/boundary-fixture.ts';
const agentFile = 'apps/backend/src/agent/tools/boundary-fixture.ts';

async function violations(code: string, filePath: string) {
    const [result] = await eslint.lintText(code, { filePath });
    return result.messages.filter(
        (message) => message.ruleId === 'no-restricted-imports' || message.ruleId === 'no-restricted-syntax'
    );
}

describe('architecture boundaries enforced by the root ESLint config', () => {
    it.each([
        "import { service } from '@/modules/chat';",
        "import { service } from '../modules/chat';",
        "export { service } from '@/modules/chat';",
        "import type { Service } from '@/modules/chat';",
        "import { log } from '@/platform/logging';",
        "void import('@/modules/chat');",
        "void import('../modules/chat');"
    ])('rejects upward config dependency: %s', async (code) => {
        expect(await violations(code, configFile)).not.toEqual([]);
    });

    it.each([
        "import { paths } from './paths';",
        "import { paths } from '@/config/paths';",
        "import path from 'node:path';",
        "void import('./paths');"
    ])('allows config leaf dependency: %s', async (code) => {
        expect(await violations(code, configFile)).toEqual([]);
    });

    it.each([
        "import { service } from '@/modules/chat';",
        "import { service } from '../../modules/chat';",
        "export { service } from '@/modules/chat';",
        "void import('@/modules/chat');",
        "void import('../../modules/chat');"
    ])('rejects runtime domain dependency in the harness: %s', async (code) => {
        expect(await violations(code, agentFile)).not.toEqual([]);
    });

    it.each([
        "import type { Service } from '@/modules/chat';",
        "import { type Service } from '@/modules/chat';",
        "export type { Service } from '@/modules/chat';",
        "import { paths } from '@/config/paths';",
        "import { tool } from 'ai';"
    ])('allows type-only domain contracts and lower layers: %s', async (code) => {
        expect(await violations(code, agentFile)).toEqual([]);
    });

    it.each([
        "import { value } from './shell-tools';",
        "import { value } from '@/agent/tools/shell/shell-tools';",
        "void import('./shell-tools');",
        "void import('@/modules/chat');"
    ])('prevents edit/search from depending on shell assembly again: %s', async (code) => {
        expect(await violations(code, 'apps/backend/src/agent/tools/shell/edit-search-tools.ts')).not.toEqual([]);
    });
    it.each([
        "import { parse } from '@/pages/home/model';",
        "import type { Draft } from '../pages/home/model';",
        "export { Widget } from '@/components/Widget';",
        "void import('@/layouts/Sidebar');"
    ])('keeps desktop state and chat models independent of UI internals: %s', async (code) => {
        for (const file of [
            'apps/desktop/src/stores/boundary-fixture.ts',
            'apps/desktop/src/chat/boundary-fixture.ts'
        ]) {
            expect(await violations(code, file)).not.toEqual([]);
        }
    });

    it('allows desktop models and stores to depend on chat protocols', async () => {
        expect(
            await violations(
                "import { parseQuestionInput } from '@/chat/interactions';",
                'apps/desktop/src/stores/boundary-fixture.ts'
            )
        ).toEqual([]);
    });
    it.each([
        'export const value = 1;',
        'export function run() {}',
        'export class View {}',
        'export enum Kind { A }',
        'export declare const value: string;',
        'export declare function run(): void;',
        'export declare class View {}',
        "export type Tools = import('ai').ToolSet;",
        "export type SDK = typeof import('ai');",
        "import { value } from './task';",
        "export { value } from './task';",
        "void import('./task');",
        "import type { ToolSet } from 'ai';"
    ])('rejects runtime code and external dependencies in shared: %s', async (code) => {
        expect(await violations(code, 'packages/shared/src/boundary-fixture.ts')).not.toEqual([]);
    });

    it.each([
        'export interface View { id: string }',
        'export type Id = string;',
        "import type { Task } from './task';",
        "export type { Task } from './task';",
        "export type * from './task';"
    ])('allows dependency-free erased contracts in shared: %s', async (code) => {
        expect(await violations(code, 'packages/shared/src/boundary-fixture.ts')).toEqual([]);
    });
    it.each([
        'c.json({ code: 0, data: value });',
        "c.json({ 'code': 0, data: value });",
        'c.json({ message: "bad", code: 400 }, 400);',
        'c.json({ code: 0, data: value } satisfies ApiResponse<View>);'
    ])('prevents duplicate handwritten HTTP envelopes: %s', async (code) => {
        for (const file of [
            'apps/backend/src/http/routes/settings/boundary-fixture.ts',
            'apps/backend/src/http/middleware/boundary-fixture.ts'
        ]) {
            expect(await violations(code, file)).not.toEqual([]);
        }
    });

    it.each([
        'ok<View>(c, value);',
        'fail(c, 400, "bad");',
        'c.json({ status: "ok", details: { code: 1 } });',
        'c.body(stream);'
    ])('allows standard responses and raw protocol payloads: %s', async (code) => {
        expect(await violations(code, 'apps/backend/src/http/routes/settings/boundary-fixture.ts')).toEqual([]);
    });
    it.each([
        'const handleOk = async () => { await form.validateFields(); };',
        'async function handleSave() { try { await form.validateFields(); } finally {} }',
        'const handleOk = async () => { try { await save(); } catch { await form.validateFields(); } };',
        'const handleOk = async () => { try { await save(); } catch {} finally { await form.validateFields(); } };'
    ])('rejects unhandled form validation in UI handlers: %s', async (code) => {
        expect(await violations(code, 'apps/desktop/src/components/boundary-fixture.tsx')).not.toEqual([]);
    });

    it.each([
        'const handleOk = () => form.submit();',
        'const handleOk = async () => { try { await form.validateFields(); } catch { return; } };',
        'const handleOk = async () => { await form.validateFields().catch(() => null); };'
    ])('allows native submission and handled programmatic validation: %s', async (code) => {
        expect(await violations(code, 'apps/desktop/src/components/boundary-fixture.tsx')).toEqual([]);
    });
    it.each([
        "import { NavigationContext } from '@/layouts/navigation-context';",
        "import type { Navigation } from '../../../layouts/navigation-context';",
        "export { NavigationContext } from '@/layouts/navigation-context';",
        "void import('@/layouts/BasicLayout');",
        "type Navigation = import('@/layouts/navigation-context').Navigation;",
        "type Navigation = typeof import('@/layouts/navigation-context');"
    ])('rejects component dependencies on layout implementations: %s', async (code) => {
        for (const file of [
            'apps/desktop/src/components/boundary-fixture.ts',
            'apps/desktop/src/components/boundary-fixture.tsx'
        ]) {
            expect(await violations(code, file)).not.toEqual([]);
        }
    });
    it.each([
        "import { colors } from '@/theme/tokens';",
        "import { NavigationContext } from '@/components/PageHeader/navigation-context';",
        "type Theme = import('@/theme/themes').ThemeId;"
    ])('allows component contracts and design dependencies: %s', async (code) => {
        expect(await violations(code, 'apps/desktop/src/components/boundary-fixture.tsx')).toEqual([]);
    });
    it.each([
        "import { useSettingsStore } from '@/stores';",
        "import { useMediaQuery } from '../hooks/useMediaQuery';",
        "export type { Settings } from '@/stores/settingsStore';",
        "void import('@/components/PageHeader');",
        "type Page = import('@/pages/home').Page;",
        "import { fetchAppSettingsApi } from '@/services';"
    ])('rejects design-layer dependencies on application state/UI: %s', async (code) => {
        expect(await violations(code, 'apps/desktop/src/theme/boundary-fixture.tsx')).not.toEqual([]);
    });
    it.each([
        "import { getTheme } from './themes';",
        "import { ThemeProvider } from 'antd-style';",
        "import type { ThemeId } from '@/theme/themes';"
    ])('allows design definitions and component-library dependencies: %s', async (code) => {
        expect(await violations(code, 'apps/desktop/src/theme/boundary-fixture.tsx')).toEqual([]);
    });
});
