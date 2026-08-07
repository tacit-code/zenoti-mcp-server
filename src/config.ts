/**
 * Environment configuration. The server starts even when credentials are
 * missing (so MCP clients can list tools and surface a clear error per call
 * instead of crash-looping); every tool call validates config first.
 */

import dotenv from 'dotenv';

dotenv.config({ quiet: true });

export interface ZenotiConfig {
  apiKey: string;
  apiUrl: string;
  /** Default center used when a tool call omits center_id. */
  defaultCenterId?: string;
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): ZenotiConfig | string {
  const apiKey = env.ZENOTI_API_KEY?.trim();
  if (!apiKey) {
    return (
      'ZENOTI_API_KEY is not set. Configure it in your MCP client config ' +
      '(or a .env file next to the server). Get a key from Zenoti Admin → ' +
      'Settings → Apps → create a backend app.'
    );
  }
  return {
    apiKey,
    // ZENOTI_BASE_URL is accepted for back-compat with earlier releases.
    apiUrl: env.ZENOTI_API_URL?.trim() || env.ZENOTI_BASE_URL?.trim() || 'https://api.zenoti.com',
    defaultCenterId: env.ZENOTI_CENTER_ID?.trim() || undefined,
  };
}
