/**
 * Shared plumbing for tool handlers: every tool returns in-band results
 * (isError: true on failure) so the calling model can read the failure and
 * self-correct, rather than receiving an opaque protocol error.
 */

import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js';
import { loadConfig } from './config.js';
import { ZenotiHttp, ZenotiApiError } from './http.js';

export interface ToolContext {
  http: ZenotiHttp;
  defaultCenterId?: string;
}

export function jsonResult(data: unknown): CallToolResult {
  // JSON.stringify(undefined) returns undefined (not a string), which would
  // produce invalid MCP content — Zenoti write endpoints can 200 with no body.
  const text =
    data === undefined
      ? 'Success — Zenoti returned an empty response (HTTP success, no body).'
      : typeof data === 'string'
        ? data
        : JSON.stringify(data, null, 2);
  return {
    content: [{ type: 'text', text }],
  };
}

export function errorResult(message: string): CallToolResult {
  return {
    content: [{ type: 'text', text: message }],
    isError: true,
  };
}

const STATUS_HINTS: Record<number, string> = {
  400: 'Check the parameter values (IDs must be Zenoti GUIDs, dates YYYY-MM-DD).',
  401: 'The API key was rejected. Verify ZENOTI_API_KEY is current — keys expire after 1 year.',
  403: 'The API app lacks permission for this module. Grant it in Zenoti Admin → Settings → Apps.',
  404: 'Resource not found. Verify the ID and that it belongs to this organization/center.',
  429: 'Zenoti rate limit hit and retries were exhausted. Wait a moment and try again.',
};

/**
 * Wraps a tool handler with lazy config validation and error shaping.
 */
export function withContext<Args>(
  handler: (ctx: ToolContext, args: Args) => Promise<CallToolResult>
): (args: Args) => Promise<CallToolResult> {
  return async (args: Args) => {
    const config = loadConfig();
    if (typeof config === 'string') {
      return errorResult(`Configuration error: ${config}`);
    }
    const ctx: ToolContext = {
      http: new ZenotiHttp({ apiKey: config.apiKey, apiUrl: config.apiUrl }),
      defaultCenterId: config.defaultCenterId,
    };
    try {
      return await handler(ctx, args);
    } catch (error) {
      if (error instanceof ZenotiApiError) {
        const hint = STATUS_HINTS[error.status];
        const details =
          error.details !== undefined ? `\nDetails: ${JSON.stringify(error.details)}` : '';
        return errorResult(`${error.message}${hint ? `\nHint: ${hint}` : ''}${details}`);
      }
      const message = error instanceof Error ? error.message : String(error);
      return errorResult(`Tool failed: ${message}`);
    }
  };
}

/**
 * Resolves the center to operate on: explicit argument wins, then the
 * ZENOTI_CENTER_ID default. Throws a readable error when neither is set.
 */
export function resolveCenterId(ctx: ToolContext, explicit?: string): string {
  const centerId = explicit?.trim() || ctx.defaultCenterId;
  if (!centerId) {
    throw new Error(
      'No center_id provided and ZENOTI_CENTER_ID is not configured. ' +
        'Pass center_id explicitly or use zenoti_list_centers to find one.'
    );
  }
  return centerId;
}
