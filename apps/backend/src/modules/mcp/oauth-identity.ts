import { createHash } from 'node:crypto';

import type { MCPServerConfig } from './manager';

export type OAuthIdentityConfig = Pick<MCPServerConfig, 'name' | 'transport' | 'url' | 'authType' | 'oauth'>;

/** 只取影响授权归属的配置。使用运行态值可识别配置重载后占位符指向的端点变化。 */
export function oauthIdentityFingerprint(config: OAuthIdentityConfig | undefined): string | undefined {
    if (config?.authType !== 'oauth') return undefined;
    return createHash('sha256')
        .update(
            JSON.stringify([
                config.name,
                config.transport,
                config.url,
                config.oauth?.clientId,
                config.oauth?.clientSecret,
                config.oauth?.scope
            ])
        )
        .digest('hex');
}
