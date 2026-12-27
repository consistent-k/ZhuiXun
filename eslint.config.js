import js from '@eslint/js';
import compat from 'eslint-plugin-compat';
import importPlugin from 'eslint-plugin-import-x';
import prettier from 'eslint-plugin-prettier';
import reactHooks from 'eslint-plugin-react-hooks';
import reactRefresh from 'eslint-plugin-react-refresh';
import unusedImports from 'eslint-plugin-unused-imports';
import { defineConfig, globalIgnores } from 'eslint/config';
import globals from 'globals';
import tseslint from 'typescript-eslint';

// 前后端共用的规则,避免在两个 block 里重复维护
const sharedRules = {
    'prettier/prettier': 'warn',
    // timer/graceTimer 等变量在闭包里先被读取、后赋值,这类模式保留 let
    'prefer-const': ['error', { ignoreReadBeforeAssign: true }],
    '@typescript-eslint/no-unused-vars': [
        'warn',
        {
            argsIgnorePattern: '^_',
            varsIgnorePattern: '^_',
            caughtErrorsIgnorePattern: '^_'
        }
    ],
    '@typescript-eslint/no-explicit-any': 'warn',
    '@typescript-eslint/ban-ts-comment': 'off',
    '@typescript-eslint/consistent-type-imports': ['warn', { prefer: 'type-imports' }],
    'unused-imports/no-unused-imports': 'warn',
    'import-x/order': [
        'warn',
        {
            groups: ['builtin', 'external', 'internal', 'parent', 'sibling', 'index'],
            pathGroups: [{ pattern: '@/**', group: 'internal' }],
            pathGroupsExcludedImportTypes: [],
            'newlines-between': 'always',
            alphabetize: { order: 'asc', caseInsensitive: true }
        }
    ]
};

const agentImportBoundaries = {
    regex: '(^|/)modules(/|$)',
    allowTypeImports: true,
    message: 'agent 不得运行时依赖 modules；请由领域装配点传入能力。'
};

const formValidationRestriction = {
    selector:
        ':matches(VariableDeclarator[id.name=/^handle/], FunctionDeclaration[id.name=/^handle/]) AwaitExpression:not(TryStatement[handler] > .block AwaitExpression) > CallExpression[callee.object.name="form"][callee.property.name="validateFields"]',
    message: '表单提交使用 form.submit/onFinish；程序化 validateFields 必须处理校验拒绝。'
};

export default defineConfig([
    globalIgnores(['**/dist', '**/dist-electron', '**/build', '**/release', '**/coverage', '**/node_modules']),
    // 前端:React 19 渲染进程,运行在 Electron(Chromium) 的 webview 环境
    {
        files: ['apps/desktop/**/*.{ts,tsx}'],
        extends: [
            js.configs.recommended,
            tseslint.configs.recommended,
            reactHooks.configs.flat.recommended,
            reactRefresh.configs.vite
        ],
        languageOptions: {
            globals: globals.browser
        },
        plugins: {
            prettier,
            'unused-imports': unusedImports,
            'import-x': importPlugin,
            compat
        },
        rules: {
            ...sharedRules,
            'compat/compat': 'warn'
        },
        settings: {
            // 渲染进程跑在 Electron(Chromium) 的 webview，不面对浏览器市场：
            // 固定 Electron 版本为 compat targets，避免 browserslist 默认 `defaults`（含 op_mini
            // 等不支持 fetch/Promise 的老浏览器）对 Chromium 环境误报。
            // 版本须写「主版本.0」：electron-to-chromium 数据键带 patch（如 '45.0'），裸 45 会报 Unknown version。
            targets: ['electron 45.0']
        }
    },
    // 后端:Node.js + Hono,运行在 Node 环境(无 React / 浏览器兼容检查)。含后端内部渠道包 packages/*（Node 侧）。
    {
        files: ['apps/backend/**/*.ts', 'apps/cli/**/*.{ts,tsx}', 'packages/**/*.ts'],
        extends: [js.configs.recommended, tseslint.configs.recommended],
        languageOptions: {
            globals: globals.node
        },
        plugins: {
            prettier,
            'unused-imports': unusedImports,
            'import-x': importPlugin
        },
        rules: sharedRules
    },
    // 配置是叶子层：只依赖本目录和外部包，不能反向访问业务/运行时模块。
    {
        files: ['apps/backend/src/config/**/*.ts'],
        rules: {
            'no-restricted-syntax': [
                'error',
                {
                    selector: String.raw`ImportExpression[source.value=/^@\u002f(?!config(?:\u002f|$))|^\.\.\u002f/]`,
                    message: 'config 是叶子层，动态导入也不能访问上层。'
                }
            ],
            'no-restricted-imports': [
                'error',
                {
                    patterns: [
                        {
                            regex: '^@/(?!config(?:/|$))|^\\.\\./',
                            message: 'config 是叶子层，只能依赖本目录或外部包。'
                        }
                    ]
                }
            ]
        }
    },
    // Harness 只提供能力；领域装配留在 modules。type-only 端口不产生运行时依赖。
    {
        files: ['apps/backend/src/agent/**/*.ts'],
        rules: {
            'no-restricted-syntax': [
                'error',
                {
                    selector: String.raw`ImportExpression[source.value=/(^|\u002f)modules(\u002f|$)/]`,
                    message: 'agent 不得通过动态导入依赖 modules。'
                }
            ],
            'no-restricted-imports': [
                'error',
                {
                    patterns: [agentImportBoundaries]
                }
            ]
        }
    },
    // 防止 Edit 再次反向依赖工具组合点；共享护栏位于 write-protection。
    {
        files: ['apps/backend/src/agent/tools/shell/edit-search-tools.ts'],
        rules: {
            'no-restricted-syntax': [
                'error',
                {
                    selector: String.raw`ImportExpression[source.value=/(^|\u002f)(modules(\u002f|$)|shell-tools(?:\.ts)?$)/]`,
                    message: '编辑检索工具不能动态导入领域模块或 shell 组合点。'
                }
            ],
            'no-restricted-imports': [
                'error',
                {
                    patterns: [
                        agentImportBoundaries,
                        {
                            regex: '(^|/)shell-tools(?:\\.ts)?$',
                            message: '编辑检索工具不能依赖 shell 组合点；共享规则使用 write-protection。'
                        }
                    ]
                }
            ]
        }
    },
    // 会话状态与聊天业务规则不依赖页面、布局或组件的内部实现（含类型）。
    {
        files: ['apps/desktop/src/stores/**/*.ts', 'apps/desktop/src/chat/**/*.ts'],
        rules: {
            'no-restricted-imports': [
                'error',
                {
                    patterns: [
                        {
                            regex: '(^|/)(pages|layouts|components)(/|$)',
                            message: '聊天业务与状态层不能依赖 UI 目录；共享规则应由业务模型拥有。'
                        }
                    ]
                }
            ],
            'no-restricted-syntax': [
                'error',
                {
                    selector: String.raw`ImportExpression[source.value=/(^|\u002f)(pages|layouts|components)(\u002f|$)/]`,
                    message: '聊天业务与状态层不能动态导入 UI 实现。'
                }
            ]
        }
    },
    // shared 只承载 HTTP 类型契约，不能混入运行时值或依赖外部实现。
    {
        files: ['packages/shared/src/**/*.ts'],
        rules: {
            'no-restricted-syntax': [
                'error',
                {
                    selector:
                        'Program > :not(ImportDeclaration[importKind="type"]):not(ExportNamedDeclaration[exportKind="type"]):not(ExportAllDeclaration[exportKind="type"]):not(TSInterfaceDeclaration):not(TSTypeAliasDeclaration)',
                    message: 'shared 是纯类型契约包，只允许接口、类型别名和显式 type 导入/导出。'
                },
                {
                    selector:
                        'ExportNamedDeclaration[declaration!=null][declaration.type!="TSInterfaceDeclaration"][declaration.type!="TSTypeAliasDeclaration"]',
                    message: 'shared 不能声明值接口，即使声明带有 declare。'
                },
                {
                    selector: 'TSImportType',
                    message: 'shared 使用显式 import type 引用包内契约，不使用内联模块类型查询。'
                }
            ],
            'no-restricted-imports': [
                'error',
                {
                    patterns: [
                        {
                            regex: '^(?!\\.)',
                            message: 'shared 零外部依赖；契约只能引用包内的相对类型。'
                        }
                    ]
                }
            ]
        }
    },
    // 已迁移的 JSON 信封统一经 respond；裸 health / SSE / 二进制不属于该形状。
    {
        files: ['apps/backend/src/http/**/*.ts'],
        rules: {
            'no-restricted-syntax': [
                'error',
                {
                    selector:
                        'CallExpression[callee.object.name="c"][callee.property.name="json"] > ObjectExpression > Property:matches([key.name="code"], [key.value="code"])',
                    message: '标准响应信封使用 http/respond 的 ok/fail，避免手写实现重新并存。'
                },
                {
                    selector:
                        'CallExpression[callee.object.name="c"][callee.property.name="json"] > TSSatisfiesExpression > ObjectExpression > Property:matches([key.name="code"], [key.value="code"])',
                    message: '标准响应信封使用 http/respond 的 ok/fail，DTO 约束可使用 ok<T>。'
                }
            ]
        }
    },
    // 原生 Form.submit/onFinish 负责校验；程序化 handler 若直接 await 校验必须处理拒绝。
    {
        files: ['apps/desktop/src/**/*.tsx'],
        rules: {
            'no-restricted-syntax': ['error', formValidationRestriction]
        }
    },
    // 通用组件拥有消费端口；布局依赖组件，组件不能反向依赖具体布局。
    {
        files: ['apps/desktop/src/components/**/*.{ts,tsx}'],
        rules: {
            'no-restricted-imports': [
                'error',
                {
                    patterns: [
                        { regex: '(^|/)layouts(/|$)', message: '组件不依赖布局实现；由布局注入组件公开的能力契约。' }
                    ]
                }
            ],
            'no-restricted-syntax': [
                'error',
                formValidationRestriction,
                {
                    selector: String.raw`ImportExpression[source.value=/(^|\u002f)layouts(\u002f|$)/]`,
                    message: '组件不能动态导入布局实现。'
                },
                {
                    selector: String.raw`TSImportType[source.value=/(^|\u002f)layouts(\u002f|$)/]`,
                    message: '组件的类型契约也不能反向引用布局。'
                }
            ]
        }
    },
    // 设计层只消费显式输入，不订阅应用状态或依赖具体页面；由 App 组合根装配。
    {
        files: ['apps/desktop/src/theme/**/*.{ts,tsx}'],
        rules: {
            'no-restricted-imports': [
                'error',
                {
                    patterns: [
                        {
                            regex: '(^|/)(stores|hooks|services|pages|layouts|components)(/|$)',
                            message: '主题层不依赖应用状态/UI；由组合根注入偏好。'
                        }
                    ]
                }
            ],
            'no-restricted-syntax': [
                'error',
                formValidationRestriction,
                {
                    selector: String.raw`ImportExpression[source.value=/(^|\u002f)(stores|hooks|services|pages|layouts|components)(\u002f|$)/]`,
                    message: '主题层不能动态导入应用状态/UI。'
                },
                {
                    selector: String.raw`TSImportType[source.value=/(^|\u002f)(stores|hooks|services|pages|layouts|components)(\u002f|$)/]`,
                    message: '主题类型契约不能依赖应用状态/UI。'
                }
            ]
        }
    },
    // Electron 壳(主进程/preload):运行在 Node 环境,需 Node 全局(process 等)。
    // 置于前端 block 之后,为这些文件叠加 Node 全局并关掉浏览器兼容检查(compat 面向老浏览器,
    // 对 Node 侧的 URL/fetch 等是误报)。
    {
        files: ['apps/desktop/electron/**/*.ts'],
        languageOptions: {
            globals: globals.node
        },
        rules: {
            'compat/compat': 'off'
        }
    }
]);
