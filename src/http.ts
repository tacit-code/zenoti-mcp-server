/**
 * Zenoti HTTP layer: authenticated fetch with retries, timeouts, and
 * structured error extraction from Zenoti's varied error payload shapes.
 *
 * Retry policy: GETs retry on 429/5xx/network failures/timeouts. Writes retry
 * ONLY on 429 — a rate-limit rejection means the request was never processed,
 * so retrying cannot duplicate side effects; any other write failure is
 * surfaced immediately because the request may have reached the server.
 */

export interface ZenotiHttpConfig {
  apiKey: string;
  /** Base URL, e.g. https://api.zenoti.com — a trailing /v1 is stripped. */
  apiUrl: string;
  timeoutMs?: number;
  /** Base delay between retry attempts. Overridable for fast tests. */
  retryDelayMs?: number;
}

export type QueryParams = Record<
  string,
  string | number | boolean | undefined | Array<string | number>
>;

export interface RequestOptions {
  query?: QueryParams;
  body?: unknown;
}

export class ZenotiApiError extends Error {
  readonly status: number;
  readonly details: unknown;

  constructor(status: number, message: string, details?: unknown) {
    super(message);
    this.name = 'ZenotiApiError';
    this.status = status;
    this.details = details;
  }
}

const MAX_ATTEMPTS = 3;
const MAX_RETRY_AFTER_MS = 30_000;

/**
 * Tagged template that URL-encodes interpolated path segments, so
 * model-supplied IDs can't alter the route (apiPath`/v1/guests/${id}`).
 */
export function apiPath(
  strings: TemplateStringsArray,
  ...values: Array<string | number>
): string {
  return strings.reduce(
    (acc, part, i) =>
      acc + part + (i < values.length ? encodeURIComponent(String(values[i])) : ''),
    ''
  );
}

export class ZenotiHttp {
  private readonly apiKey: string;
  private readonly baseUrl: string;
  private readonly timeoutMs: number;
  private readonly retryDelayMs: number;

  constructor(config: ZenotiHttpConfig) {
    this.apiKey = config.apiKey;
    // Accept both https://api.zenoti.com and https://api.zenoti.com/v1 —
    // request paths always include /v1, so strip it from the base.
    this.baseUrl = config.apiUrl.replace(/\/+$/, '').replace(/\/v1$/, '');
    this.timeoutMs = config.timeoutMs ?? 30_000;
    this.retryDelayMs = config.retryDelayMs ?? 1_000;
  }

  async request<T = unknown>(
    method: 'GET' | 'POST' | 'PUT' | 'DELETE',
    path: string,
    options: RequestOptions = {}
  ): Promise<T> {
    const url = new URL(this.baseUrl + path);
    for (const [key, value] of Object.entries(options.query ?? {})) {
      if (value === undefined) continue;
      if (Array.isArray(value)) {
        // Zenoti expects repeated keys (expand=A&expand=B), not comma-joined.
        for (const item of value) url.searchParams.append(key, String(item));
      } else {
        url.searchParams.set(key, String(value));
      }
    }

    const headers: Record<string, string> = {
      Authorization: `apikey ${this.apiKey}`,
      Accept: 'application/json',
    };
    let body: string | undefined;
    if (options.body !== undefined) {
      headers['Content-Type'] = 'application/json';
      body = JSON.stringify(options.body);
    }

    let lastError: Error | undefined;
    for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
      let response: Response;
      try {
        response = await fetch(url, {
          method,
          headers,
          body,
          signal: AbortSignal.timeout(this.timeoutMs),
        });
      } catch (error) {
        const isTimeout = error instanceof Error && error.name === 'TimeoutError';
        const cause = describeError(error);
        lastError = new Error(
          isTimeout
            ? `Zenoti API request timed out after ${this.timeoutMs}ms (${method} ${path})`
            : `Zenoti API request failed (${method} ${path}): ${cause}`
        );
        // Timeouts and network failures: retry GETs only (a write may have
        // reached the server, so retrying could duplicate its side effects).
        if (method === 'GET' && attempt < MAX_ATTEMPTS) {
          await delay(this.retryDelayMs * attempt);
          continue;
        }
        throw lastError;
      }

      if (response.ok) {
        const parsed = await parseBody(response);
        // Some Zenoti endpoints return HTTP 200 with an embedded error object
        // (the "error" key is null on success). Surface those as failures.
        const embedded = embeddedError(parsed);
        if (embedded !== undefined) {
          throw new ZenotiApiError(
            response.status,
            `Zenoti API returned an error (${method} ${path}): ${extractMessage(parsed, response)}`,
            parsed
          );
        }
        return parsed as T;
      }

      const errorBody = await parseBody(response);
      const apiError = new ZenotiApiError(
        response.status,
        `Zenoti API error ${response.status} (${method} ${path}): ${extractMessage(errorBody, response)}`,
        errorBody
      );
      lastError = apiError;

      const retryable =
        response.status === 429 || (response.status >= 500 && method === 'GET');
      if (!retryable || attempt === MAX_ATTEMPTS) {
        throw apiError;
      }

      const waitMs =
        response.status === 429
          ? (retryAfterMs(response) ?? this.retryDelayMs * attempt * 2)
          : this.retryDelayMs * attempt;
      await delay(Math.min(waitMs, MAX_RETRY_AFTER_MS));
    }

    // Unreachable: every path above returns or throws, but TypeScript can't prove it.
    throw lastError ?? new Error('Zenoti API request failed');
  }
}

function embeddedError(body: unknown): unknown {
  if (body && typeof body === 'object' && !Array.isArray(body)) {
    const errorValue = (body as Record<string, unknown>).error;
    // Only substantive values count as errors — `error: null` is Zenoti's
    // success envelope, and false/0/'' are success flags, not failures.
    if (errorValue && typeof errorValue === 'object') return errorValue;
    if (typeof errorValue === 'string' && errorValue.length > 0) return errorValue;
  }
  return undefined;
}

async function parseBody(response: Response): Promise<unknown> {
  const text = await response.text();
  if (text.length === 0) return undefined;
  const contentType = response.headers.get('content-type') ?? '';
  if (contentType.includes('application/json')) {
    try {
      return JSON.parse(text);
    } catch {
      return text;
    }
  }
  return text;
}

/**
 * Zenoti error payloads appear in several shapes:
 *   { error: { code, message } } | { Error: { Message } } | { Message } | { message }
 */
function extractMessage(body: unknown, response: Response): string {
  if (typeof body === 'string' && body.length > 0) {
    return body.slice(0, 500);
  }
  if (body && typeof body === 'object') {
    const record = body as Record<string, unknown>;
    const nested = record.error ?? record.Error;
    if (nested && typeof nested === 'object') {
      const nestedRecord = nested as Record<string, unknown>;
      const message = nestedRecord.message ?? nestedRecord.Message;
      if (typeof message === 'string') return message;
    }
    const message = record.message ?? record.Message;
    if (typeof message === 'string') return message;
    return JSON.stringify(record).slice(0, 500);
  }
  return response.statusText || 'Unknown error';
}

/**
 * Node wraps network failures as "fetch failed" with the real reason
 * (ECONNREFUSED, DNS, TLS) buried in error.cause — surface the whole chain.
 */
function describeError(error: unknown): string {
  if (!(error instanceof Error)) return String(error);
  let message = error.message;
  let cause: unknown = error.cause;
  for (let depth = 0; depth < 4 && cause !== undefined && cause !== null; depth++) {
    message += `: ${cause instanceof Error ? cause.message : String(cause)}`;
    cause = cause instanceof Error ? cause.cause : undefined;
  }
  return message;
}

function retryAfterMs(response: Response): number | undefined {
  const header = response.headers.get('retry-after');
  if (!header) return undefined;
  const seconds = Number(header);
  if (Number.isFinite(seconds)) return Math.max(0, seconds * 1000);
  const date = Date.parse(header);
  if (!Number.isNaN(date)) return Math.max(0, date - Date.now());
  return undefined;
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
