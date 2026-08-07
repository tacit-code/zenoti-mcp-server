/**
 * Tests for the Zenoti HTTP layer: auth, URL building, retries, and error shaping.
 * Uses a real local HTTP server so fetch behavior (headers, aborts) is faithful.
 */

import { test, describe, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { ZenotiHttp, ZenotiApiError, apiPath } from '../src/http.js';

interface RecordedRequest {
  method: string;
  url: string;
  headers: http.IncomingHttpHeaders;
  body: string;
}

type Responder = (req: RecordedRequest, res: http.ServerResponse) => void;

let server: http.Server;
let baseUrl: string;
let requests: RecordedRequest[];
let responder: Responder;

beforeEach(async () => {
  requests = [];
  responder = (_req, res) => {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ ok: true }));
  };
  server = http.createServer((req, res) => {
    let body = '';
    req.on('data', (chunk) => (body += chunk));
    req.on('end', () => {
      const recorded: RecordedRequest = {
        method: req.method ?? '',
        url: req.url ?? '',
        headers: req.headers,
        body,
      };
      requests.push(recorded);
      responder(recorded, res);
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as AddressInfo;
  baseUrl = `http://127.0.0.1:${port}`;
});

afterEach(async () => {
  await new Promise<void>((resolve, reject) =>
    server.close((err) => (err ? reject(err) : resolve()))
  );
});

function makeClient(overrides: { apiUrl?: string; timeoutMs?: number; retryDelayMs?: number } = {}): ZenotiHttp {
  return new ZenotiHttp({
    apiKey: 'test-key',
    apiUrl: overrides.apiUrl ?? baseUrl,
    timeoutMs: overrides.timeoutMs ?? 2000,
    retryDelayMs: overrides.retryDelayMs ?? 10,
  });
}

describe('auth and URL building', () => {
  test('sends apikey Authorization header and Accept json', async () => {
    const client = makeClient();
    await client.request('GET', '/v1/centers');
    assert.equal(requests[0].headers['authorization'], 'apikey test-key');
    assert.match(requests[0].headers['accept'] ?? '', /application\/json/);
  });

  test('normalizes base URL with trailing /v1 (no /v1/v1 paths)', async () => {
    const client = makeClient({ apiUrl: `${baseUrl}/v1/` });
    await client.request('GET', '/v1/centers');
    assert.equal(requests[0].url, '/v1/centers');
  });

  test('serializes query params and skips undefined values', async () => {
    const client = makeClient();
    await client.request('GET', '/v1/guests', {
      query: { page: 1, size: 10, email: undefined, q: 'a b' },
    });
    const url = new URL(requests[0].url, baseUrl);
    assert.equal(url.searchParams.get('page'), '1');
    assert.equal(url.searchParams.get('size'), '10');
    assert.equal(url.searchParams.get('q'), 'a b');
    assert.equal(url.searchParams.has('email'), false);
  });

  test('sends JSON body for POST', async () => {
    const client = makeClient();
    await client.request('POST', '/v1/bookings', { body: { center_id: 'c1' } });
    assert.equal(requests[0].method, 'POST');
    assert.equal(requests[0].headers['content-type'], 'application/json');
    assert.deepEqual(JSON.parse(requests[0].body), { center_id: 'c1' });
  });
});

describe('retries', () => {
  test('retries on 429 honoring Retry-After seconds', async () => {
    let calls = 0;
    responder = (_req, res) => {
      calls += 1;
      if (calls === 1) {
        res.writeHead(429, { 'Retry-After': '0' });
        res.end();
      } else {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: true }));
      }
    };
    const client = makeClient();
    const result = await client.request<{ ok: boolean }>('GET', '/v1/centers');
    assert.equal(result.ok, true);
    assert.equal(calls, 2);
  });

  test('retries GET on 500', async () => {
    let calls = 0;
    responder = (_req, res) => {
      calls += 1;
      if (calls === 1) {
        res.writeHead(500);
        res.end('oops');
      } else {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: true }));
      }
    };
    const client = makeClient();
    const result = await client.request<{ ok: boolean }>('GET', '/v1/centers');
    assert.equal(result.ok, true);
    assert.equal(calls, 2);
  });

  test('does NOT retry POST on 500 (avoids duplicate side effects)', async () => {
    let calls = 0;
    responder = (_req, res) => {
      calls += 1;
      res.writeHead(500);
      res.end('oops');
    };
    const client = makeClient();
    await assert.rejects(
      () => client.request('POST', '/v1/bookings', { body: {} }),
      (err: unknown) => err instanceof ZenotiApiError && err.status === 500
    );
    assert.equal(calls, 1);
  });

  test('does NOT retry on 400', async () => {
    let calls = 0;
    responder = (_req, res) => {
      calls += 1;
      res.writeHead(400, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: { code: 422, message: 'bad center id' } }));
    };
    const client = makeClient();
    await assert.rejects(
      () => client.request('GET', '/v1/centers'),
      (err: unknown) =>
        err instanceof ZenotiApiError &&
        err.status === 400 &&
        err.message.includes('bad center id')
    );
    assert.equal(calls, 1);
  });

  test('gives up after max attempts on persistent 429', async () => {
    let calls = 0;
    responder = (_req, res) => {
      calls += 1;
      res.writeHead(429, { 'Retry-After': '0' });
      res.end();
    };
    const client = makeClient();
    await assert.rejects(
      () => client.request('GET', '/v1/centers'),
      (err: unknown) => err instanceof ZenotiApiError && err.status === 429
    );
    assert.equal(calls, 3);
  });
});

describe('apiPath', () => {
  test('URL-encodes interpolated segments so IDs cannot alter the route', () => {
    assert.equal(apiPath`/v1/guests/${'g1/../invoices'}`, '/v1/guests/g1%2F..%2Finvoices');
    assert.equal(apiPath`/v1/guests/${'plain-guid-123'}/appointments`, '/v1/guests/plain-guid-123/appointments');
    assert.equal(apiPath`/v1/x/${'a b?c=1&d'}`, '/v1/x/a%20b%3Fc%3D1%26d');
  });
});

describe('error shaping', () => {
  test('surfaces HTTP 200 responses that embed a Zenoti error object', async () => {
    responder = (_req, res) => {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: { code: 422, message: 'You cannot request more than 100 items.' } }));
    };
    const client = makeClient();
    await assert.rejects(
      () => client.request('GET', '/v1/guests/search'),
      (err: unknown) =>
        err instanceof ZenotiApiError &&
        err.status === 200 &&
        err.message.includes('cannot request more than 100 items')
    );
  });

  test('treats 200 with error:null as success (Zenoti success envelope)', async () => {
    responder = (_req, res) => {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ centers: [], error: null }));
    };
    const client = makeClient();
    const result = await client.request<{ centers: unknown[] }>('GET', '/v1/centers');
    assert.deepEqual(result.centers, []);
  });

  test('treats 200 with error:false / error:0 success flags as success', async () => {
    responder = (_req, res) => {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ success: true, error: false }));
    };
    const client = makeClient();
    const result = await client.request<{ success: boolean }>('GET', '/v1/x');
    assert.equal(result.success, true);

    responder = (_req, res) => {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ done: 1, error: 0 }));
    };
    const result2 = await client.request<{ done: number }>('GET', '/v1/y');
    assert.equal(result2.done, 1);
  });

  test('200 with a string error message is surfaced as failure', async () => {
    responder = (_req, res) => {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'Slot no longer available' }));
    };
    const client = makeClient();
    await assert.rejects(
      () => client.request('GET', '/v1/z'),
      (err: unknown) =>
        err instanceof ZenotiApiError && err.message.includes('Slot no longer available')
    );
  });

  test('retries GET after a timeout, succeeds on second attempt', async () => {
    let calls = 0;
    responder = (_req, res) => {
      calls += 1;
      if (calls === 1) return; // never respond → client times out
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: true }));
    };
    const client = makeClient({ timeoutMs: 400 });
    const result = await client.request<{ ok: boolean }>('GET', '/v1/centers');
    assert.equal(result.ok, true);
    assert.equal(calls, 2);
  });

  test('extracts Zenoti error message shapes', async () => {
    responder = (_req, res) => {
      res.writeHead(404, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ Message: 'Guest not found' }));
    };
    const client = makeClient();
    await assert.rejects(
      () => client.request('GET', '/v1/guests/x'),
      (err: unknown) =>
        err instanceof ZenotiApiError &&
        err.status === 404 &&
        err.message.includes('Guest not found')
    );
  });

  test('handles non-JSON error bodies', async () => {
    responder = (_req, res) => {
      res.writeHead(502, { 'Content-Type': 'text/html' });
      res.end('<html>Bad Gateway</html>');
    };
    const client = makeClient();
    await assert.rejects(
      () => client.request('POST', '/v1/x', { body: {} }),
      (err: unknown) => err instanceof ZenotiApiError && err.status === 502
    );
  });

  test('times out slow responses with a clear error', async () => {
    responder = () => {
      /* never respond */
    };
    const client = makeClient({ timeoutMs: 400 });
    await assert.rejects(
      () => client.request('POST', '/v1/slow', { body: {} }),
      (err: unknown) => err instanceof Error && /timed out/i.test((err as Error).message)
    );
  });

  test('surfaces the underlying network error cause (not just "fetch failed")', async () => {
    // Grab an ephemeral port, then close it so connections are refused.
    const probe = http.createServer();
    await new Promise<void>((resolve) => probe.listen(0, '127.0.0.1', resolve));
    const { port } = probe.address() as AddressInfo;
    await new Promise<void>((resolve, reject) =>
      probe.close((err) => (err ? reject(err) : resolve()))
    );
    const client = new ZenotiHttp({
      apiKey: 'k',
      apiUrl: `http://127.0.0.1:${port}`,
      timeoutMs: 2000,
      retryDelayMs: 1,
    });
    await assert.rejects(
      () => client.request('POST', '/v1/x', { body: {} }),
      (err: unknown) =>
        err instanceof Error &&
        err.message.includes('fetch failed:') &&
        /ECONNREFUSED|connect/i.test(err.message)
    );
  });

  test('parses successful non-JSON responses as text', async () => {
    responder = (_req, res) => {
      res.writeHead(200, { 'Content-Type': 'text/plain' });
      res.end('done');
    };
    const client = makeClient();
    const result = await client.request<string>('GET', '/v1/ping');
    assert.equal(result, 'done');
  });
});
