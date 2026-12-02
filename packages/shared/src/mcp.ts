export type MCPTransport = 'stdio' | 'sse' | 'streamableHttp';
export type MCPAuthType = 'none' | 'oauth';
export type MCPServerStatusType = 'connected' | 'failed' | 'disconnected' | 'reconnecting';

/** OAuth 公开展示字段；clientSecret 不随列表返回。 */
export interface MCPServerOAuthView {
    scope?: string;
    clientId?: string;
}

/** 客户端写入凭证；编辑留空时沿用后端已存值。 */
export interface MCPServerOAuthInput extends MCPServerOAuthView {
    clientSecret?: string;
}

/** POST/PUT 自定义 MCP 服务；不包含运行状态或内置连接器身份。 */
export interface MCPServerUpsertInput {
    name: string;
    transport: MCPTransport;
    command?: string;
    args?: string[];
    env?: Record<string, string>;
    url?: string;
    disabled?: boolean;
    headers?: Record<string, string>;
    /** 缺省按 none 处理，保持现有 HTTP 请求默认值。 */
    authType?: MCPAuthType;
    oauth?: MCPServerOAuthInput;
}

/** GET /api/mcp/servers；字段由 HTTP 层按自定义/内置连接器分别投影。 */
export interface MCPServerItem {
    name: string;
    connectorId?: string;
    transport: MCPTransport;
    command?: string;
    args?: string[];
    /** 自定义服务沿用既有 env 回填；内置连接器不返回此字段。 */
    env?: Record<string, string>;
    url?: string;
    /** 只保留 header 名称，值脱敏为空串。 */
    headers?: Record<string, string>;
    disabled: boolean;
    authType: MCPAuthType;
    oauth?: MCPServerOAuthView;
    authenticated: boolean;
    status: MCPServerStatusType;
    error?: string;
    toolCount: number;
}

/** 工具 schema 原样传递，消费方需窄化后才能读取内容。 */
export interface MCPToolItem {
    name: string;
    description?: string;
    inputSchema?: unknown;
}
