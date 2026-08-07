/**
 * End-to-end protocol tests: spawns the actual server over stdio via the MCP
 * SDK client, with ZENOTI_API_URL pointed at a local mock. Locks every tool to
 * its documented Zenoti endpoint (method, path, query, body).
 */

import { test, describe, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { AddressInfo } from 'node:net';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js';

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

interface RecordedRequest {
  method: string;
  path: string;
  query: URLSearchParams;
  rawUrl: string;
  body: unknown;
}

let zenotiMock: http.Server;
let requests: RecordedRequest[];
let client: Client;

/** Mock Zenoti: records everything; specific routes return shaped payloads. */
function mockResponse(req: RecordedRequest): unknown {
  if (req.method === 'GET' && req.path === '/v1/guests/g-broken') {
    return {}; // pathological: 200 with no personal_info
  }
  if (req.method === 'GET' && req.path === '/v1/guests/g1') {
    return {
      id: 'g1',
      center_id: 'center-1',
      code: 'G-001',
      personal_info: {
        first_name: 'Old',
        last_name: 'Name',
        email: 'old@example.com',
        mobile_phone: { country_code: 225, number: '5551234567' },
        gender: 2,
      },
      address_info: { city: 'Newport Beach' },
    };
  }
  if (req.method === 'POST' && req.path === '/v1/bookings') {
    return { id: 'B1', error: null };
  }
  return { ok: true, error: null };
}

before(async () => {
  requests = [];
  zenotiMock = http.createServer((req, res) => {
    let raw = '';
    req.on('data', (chunk) => (raw += chunk));
    req.on('end', () => {
      const url = new URL(req.url ?? '/', 'http://localhost');
      const recorded: RecordedRequest = {
        method: req.method ?? '',
        path: url.pathname,
        query: url.searchParams,
        rawUrl: req.url ?? '',
        body: raw ? JSON.parse(raw) : undefined,
      };
      requests.push(recorded);
      if (url.pathname === '/v1/appointments/ag-empty/check_in') {
        res.writeHead(200);
        res.end(); // success with empty body — some Zenoti writes do this
        return;
      }
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(mockResponse(recorded)));
    });
  });
  await new Promise<void>((resolve) => zenotiMock.listen(0, '127.0.0.1', resolve));
  const { port } = zenotiMock.address() as AddressInfo;

  client = new Client({ name: 'e2e-test', version: '0.0.0' });
  const transport = new StdioClientTransport({
    command: process.execPath,
    args: ['--import', 'tsx', path.join(projectRoot, 'src', 'index.ts')],
    // cwd without a .env file, so only this env applies.
    cwd: path.join(projectRoot, 'test'),
    env: {
      PATH: process.env.PATH ?? '',
      ZENOTI_API_KEY: 'test-key',
      ZENOTI_API_URL: `http://127.0.0.1:${port}`,
      ZENOTI_CENTER_ID: 'center-1',
    },
  });
  await client.connect(transport);
});

after(async () => {
  await client.close();
  await new Promise<void>((resolve, reject) =>
    zenotiMock.close((err) => (err ? reject(err) : resolve()))
  );
});

beforeEach(() => {
  requests.length = 0;
});

async function call(name: string, args: Record<string, unknown> = {}): Promise<CallToolResult> {
  return (await client.callTool({ name, arguments: args })) as CallToolResult;
}

function assertOk(result: CallToolResult): void {
  assert.notEqual(result.isError, true, `tool errored: ${JSON.stringify(result.content)}`);
}

describe('tool listing', () => {
  test('exposes the full tool set with Claude-compatible schemas', async () => {
    const { tools } = await client.listTools();
    const names = tools.map((tool) => tool.name).sort();
    assert.deepEqual(names, [
      'zenoti-appointments-cancel',
      'zenoti-appointments-checkin',
      'zenoti-appointments-get',
      'zenoti-appointments-list',
      'zenoti-appointments-noshow',
      'zenoti-appointments-progress',
      'zenoti-appointments-reschedule',
      'zenoti-appointments-undo-checkin',
      'zenoti-availability-slots',
      'zenoti-booking-confirm',
      'zenoti-booking-reserve',
      'zenoti-centers-list',
      'zenoti-employee-schedules',
      'zenoti-feedback-submit',
      'zenoti-forms-get',
      'zenoti-forms-list',
      'zenoti-guest-forms-list',
      'zenoti-guests-appointments',
      'zenoti-guests-create',
      'zenoti-guests-get',
      'zenoti-guests-memberships',
      'zenoti-guests-notes-add',
      'zenoti-guests-notes-list',
      'zenoti-guests-packages',
      'zenoti-guests-search',
      'zenoti-guests-update',
      'zenoti-invoices-close',
      'zenoti-invoices-confirm-visit',
      'zenoti-invoices-email',
      'zenoti-invoices-get',
      'zenoti-invoices-pay-card',
      'zenoti-invoices-pay-custom',
      'zenoti-reports-collections',
      'zenoti-reports-sales',
      'zenoti-services-get',
      'zenoti-services-list',
      'zenoti-therapists-list',
    ]);
    for (const tool of tools) {
      const schema = JSON.stringify(tool.inputSchema);
      // Claude API rejects tool schemas containing these combinators.
      for (const banned of ['anyOf', 'oneOf', 'allOf']) {
        assert.equal(
          schema.includes(`"${banned}"`),
          false,
          `${tool.name} schema contains ${banned}`
        );
      }
      assert.match(tool.name, /^[a-zA-Z0-9_-]{1,64}$/);
      assert.ok(tool.description && tool.description.length > 20, `${tool.name} lacks description`);
    }
  });
});

describe('catalog routing', () => {
  test('centers list', async () => {
    assertOk(await call('zenoti-centers-list'));
    assert.equal(requests[0].method, 'GET');
    assert.equal(requests[0].path, '/v1/centers');
  });

  test('services list uses documented casing and default center', async () => {
    assertOk(await call('zenoti-services-list'));
    assert.equal(requests[0].method, 'GET');
    assert.equal(requests[0].path, '/v1/Centers/center-1/services');
    assert.equal(requests[0].query.get('page'), '1');
    assert.equal(requests[0].query.get('size'), '100');
  });

  test('service details', async () => {
    assertOk(await call('zenoti-services-get', { service_id: 's1' }));
    assert.equal(requests[0].path, '/v1/Centers/center-1/services/s1');
  });

  test('therapists: center-wide and per-service variants', async () => {
    assertOk(await call('zenoti-therapists-list'));
    assert.equal(requests[0].path, '/v1/centers/center-1/therapists');
    assertOk(await call('zenoti-therapists-list', { service_id: 's1' }));
    assert.equal(requests[1].path, '/v1/centers/center-1/services/s1/therapists');
  });
});

describe('guest routing', () => {
  test('create nests personal_info and maps gender to numeric code', async () => {
    assertOk(
      await call('zenoti-guests-create', {
        first_name: 'Jane',
        last_name: 'Doe',
        email: 'jane@example.com',
        mobile_number: '5559876543',
        gender: 'female',
      })
    );
    assert.equal(requests[0].method, 'POST');
    assert.equal(requests[0].path, '/v1/guests');
    assert.deepEqual(requests[0].body, {
      center_id: 'center-1',
      personal_info: {
        first_name: 'Jane',
        last_name: 'Doe',
        email: 'jane@example.com',
        mobile_phone: { country_code: 1, number: '5559876543' },
        gender: 2,
      },
    });
  });

  test('create rejects mobile_country_code without mobile_number (no API call)', async () => {
    const result = await call('zenoti-guests-create', {
      first_name: 'A',
      last_name: 'B',
      mobile_country_code: 44,
    });
    assert.equal(result.isError, true);
    assert.equal(requests.length, 0);
  });

  test('update can change only the country code, preserving the existing number', async () => {
    assertOk(await call('zenoti-guests-update', { guest_id: 'g1', mobile_country_code: 44 }));
    const putBody = requests[1].body as Record<string, any>;
    assert.deepEqual(putBody.personal_info.mobile_phone, {
      country_code: 44,
      number: '5551234567',
    });
  });

  test('search requires at least one criterion (no API call made)', async () => {
    const result = await call('zenoti-guests-search');
    assert.equal(result.isError, true);
    assert.equal(requests.length, 0);
  });

  test('search sends criteria with pagination', async () => {
    assertOk(await call('zenoti-guests-search', { email: 'jane@example.com' }));
    assert.equal(requests[0].path, '/v1/guests/search');
    assert.equal(requests[0].query.get('center_id'), 'center-1');
    assert.equal(requests[0].query.get('email'), 'jane@example.com');
    assert.equal(requests[0].query.get('page'), '1');
    assert.equal(requests[0].query.get('size'), '10');
  });

  test('get guest', async () => {
    assertOk(await call('zenoti-guests-get', { guest_id: 'g1' }));
    assert.equal(requests[0].path, '/v1/guests/g1');
  });

  test('update does read-merge-write preserving unrelated fields', async () => {
    assertOk(await call('zenoti-guests-update', { guest_id: 'g1', first_name: 'New' }));
    assert.equal(requests.length, 2);
    assert.equal(requests[0].method, 'GET');
    assert.equal(requests[0].path, '/v1/guests/g1');
    assert.equal(requests[1].method, 'PUT');
    assert.equal(requests[1].path, '/v1/guests/g1');
    const putBody = requests[1].body as Record<string, any>;
    assert.equal(putBody.personal_info.first_name, 'New');
    // Untouched fields survive the merge:
    assert.equal(putBody.personal_info.last_name, 'Name');
    assert.equal(putBody.personal_info.email, 'old@example.com');
    assert.deepEqual(putBody.personal_info.mobile_phone, {
      country_code: 225,
      number: '5551234567',
    });
    assert.equal(putBody.code, 'G-001');
    assert.deepEqual(putBody.address_info, { city: 'Newport Beach' });
  });

  test('update refuses to write when fetched profile has no personal_info', async () => {
    const result = await call('zenoti-guests-update', { guest_id: 'g-broken', first_name: 'X' });
    assert.equal(result.isError, true);
    const text = (result.content as Array<{ text: string }>)[0].text;
    assert.match(text, /Refusing to update/);
    // Only the GET happened — no destructive PUT:
    assert.equal(requests.length, 1);
    assert.equal(requests[0].method, 'GET');
  });

  test('guest appointment history', async () => {
    assertOk(await call('zenoti-guests-appointments', { guest_id: 'g1', size: 25 }));
    assert.equal(requests[0].path, '/v1/guests/g1/appointments');
    assert.equal(requests[0].query.get('size'), '25');
  });
});

describe('appointment routing', () => {
  test('list defaults end_date to start_date and includes center', async () => {
    assertOk(await call('zenoti-appointments-list', { start_date: '2026-08-07' }));
    assert.equal(requests[0].path, '/v1/appointments');
    assert.equal(requests[0].query.get('center_id'), 'center-1');
    assert.equal(requests[0].query.get('start_date'), '2026-08-07');
    assert.equal(requests[0].query.get('end_date'), '2026-08-07');
  });

  test('details', async () => {
    assertOk(await call('zenoti-appointments-get', { appointment_id: 'a1' }));
    assert.equal(requests[0].path, '/v1/appointments/a1');
  });

  test('empty-body write success yields a readable result, not invalid content', async () => {
    const result = await call('zenoti-appointments-checkin', { appointment_group_id: 'ag-empty' });
    assertOk(result);
    const text = (result.content as Array<{ text: string }>)[0].text;
    assert.equal(typeof text, 'string');
    assert.match(text, /empty response/i);
  });

  test('check-in / undo / no-show use group id and underscore paths', async () => {
    assertOk(await call('zenoti-appointments-checkin', { appointment_group_id: 'ag1' }));
    assert.equal(requests[0].method, 'PUT');
    assert.equal(requests[0].path, '/v1/appointments/ag1/check_in');

    assertOk(await call('zenoti-appointments-undo-checkin', { appointment_group_id: 'ag1' }));
    assert.equal(requests[1].path, '/v1/appointments/ag1/undo_check_in');

    assertOk(await call('zenoti-appointments-noshow', { appointment_group_id: 'ag1' }));
    assert.equal(requests[2].path, '/v1/appointments/ag1/no_show');
  });

  test('progress maps names to numeric codes with override', async () => {
    assertOk(await call('zenoti-appointments-progress', { appointment_id: 'a1', progress: 'start' }));
    assert.equal(requests[0].method, 'PUT');
    assert.equal(requests[0].path, '/v1/appointments/a1/progress');
    assert.deepEqual(requests[0].body, { progress: 1, appointment_progress: 1 });

    assertOk(
      await call('zenoti-appointments-progress', { appointment_id: 'a1', progress_code: 7 })
    );
    assert.deepEqual(requests[1].body, { progress: 7, appointment_progress: 7 });

    const missing = await call('zenoti-appointments-progress', { appointment_id: 'a1' });
    assert.equal(missing.isError, true);
  });

  test('cancel goes through the invoice', async () => {
    assertOk(await call('zenoti-appointments-cancel', { invoice_id: 'i1' }));
    assert.equal(requests[0].method, 'PUT');
    assert.equal(requests[0].path, '/v1/invoices/i1/cancel');
  });

  test('reschedule posts a booking tied to the invoice', async () => {
    assertOk(
      await call('zenoti-appointments-reschedule', {
        date: '2026-08-10',
        guest_id: 'g1',
        invoice_id: 'i1',
        invoice_item_id: 'ii1',
        service_id: 's1',
        therapist_id: 't1',
      })
    );
    assert.equal(requests[0].method, 'POST');
    assert.equal(requests[0].path, '/v1/bookings');
    assert.deepEqual(requests[0].body, {
      center_id: 'center-1',
      date: '2026-08-10',
      is_only_catalog_employees: false,
      guests: [
        {
          id: 'g1',
          invoice_id: 'i1',
          items: [
            { item: { id: 's1' }, invoice_item_id: 'ii1', therapist: { id: 't1' } },
          ],
        },
      ],
    });
  });
});

describe('booking flow routing', () => {
  test('availability creates a draft then fetches slots', async () => {
    const result = await call('zenoti-availability-slots', {
      date: '2026-08-10',
      service_id: 's1',
      guest_id: 'g1',
    });
    assertOk(result);
    assert.equal(requests.length, 2);
    assert.equal(requests[0].method, 'POST');
    assert.equal(requests[0].path, '/v1/bookings');
    assert.deepEqual(requests[0].body, {
      center_id: 'center-1',
      date: '2026-08-10',
      is_only_catalog_employees: false,
      guests: [{ id: 'g1', items: [{ item: { id: 's1' } }] }],
    });
    assert.equal(requests[1].method, 'GET');
    assert.equal(requests[1].path, '/v1/bookings/B1/slots');
    const text = (result.content as Array<{ text: string }>)[0].text;
    assert.match(text, /"booking_id": "B1"/);
  });

  test('availability with existing booking_id skips creation', async () => {
    assertOk(await call('zenoti-availability-slots', { booking_id: 'B9' }));
    assert.equal(requests.length, 1);
    assert.equal(requests[0].path, '/v1/bookings/B9/slots');
  });

  test('availability without required params errors before any API call', async () => {
    const result = await call('zenoti-availability-slots', { date: '2026-08-10' });
    assert.equal(result.isError, true);
    assert.equal(requests.length, 0);
  });

  test('reserve and confirm', async () => {
    assertOk(
      await call('zenoti-booking-reserve', { booking_id: 'B1', slot_time: '2026-08-10T14:30:00' })
    );
    assert.equal(requests[0].method, 'POST');
    assert.equal(requests[0].path, '/v1/bookings/B1/slots/reserve');
    assert.deepEqual(requests[0].body, {
      slot_time: '2026-08-10T14:30:00',
      create_invoice: false,
    });

    assertOk(await call('zenoti-booking-confirm', { booking_id: 'B1' }));
    assert.equal(requests[1].method, 'POST');
    assert.equal(requests[1].path, '/v1/bookings/B1/slots/confirm');
    assert.equal(requests[1].body, undefined);
  });

  test('path segments are URL-encoded (injection guard)', async () => {
    assertOk(await call('zenoti-availability-slots', { booking_id: 'B1/../x?y=1' }));
    assert.equal(requests[0].path, '/v1/bookings/B1%2F..%2Fx%3Fy%3D1/slots');
  });
});

describe('invoice routing', () => {
  test('get repeats expand keys (not comma-joined)', async () => {
    assertOk(await call('zenoti-invoices-get', { invoice_id: 'i1' }));
    assert.equal(requests[0].path, '/v1/invoices/i1');
    assert.deepEqual(requests[0].query.getAll('expand'), ['InvoiceItems', 'Transactions']);
  });

  test('close', async () => {
    assertOk(await call('zenoti-invoices-close', { invoice_id: 'i1' }));
    assert.equal(requests[0].method, 'POST');
    assert.equal(requests[0].path, '/v1/invoices/i1/close');
  });

  test('confirm-visit toggles undo_confirm', async () => {
    assertOk(await call('zenoti-invoices-confirm-visit', { invoice_id: 'i1' }));
    assert.equal(requests[0].method, 'PUT');
    assert.equal(requests[0].path, '/v1/invoices/i1/confirm');
    assert.equal(requests[0].query.get('undo_confirm'), 'false');

    assertOk(await call('zenoti-invoices-confirm-visit', { invoice_id: 'i1', undo: true }));
    assert.equal(requests[1].query.get('undo_confirm'), 'true');
  });
});

describe('forms and feedback routing', () => {
  test('appointment forms', async () => {
    assertOk(await call('zenoti-forms-list', { appointment_id: 'a1' }));
    assert.equal(requests[0].path, '/v1/appointments/a1/forms');
  });

  test('forms data uses the capital-I tag_Id param', async () => {
    assertOk(await call('zenoti-forms-get', { appointment_id: 'a1', tag_id: 'tag9' }));
    assert.equal(requests[0].path, '/v1/appointments/a1/forms_data');
    assert.equal(requests[0].query.get('tag_Id'), 'tag9');
    assert.equal(requests[0].query.has('tag_id'), false);
  });

  test('guest forms use documented capitalized path', async () => {
    assertOk(await call('zenoti-guest-forms-list', { guest_id: 'g1' }));
    assert.equal(requests[0].path, '/v1/Guests/g1/Forms');
  });

  test('feedback posts to the group feedbacks endpoint', async () => {
    assertOk(
      await call('zenoti-feedback-submit', {
        appointment_group_id: 'ag1',
        rating: 5,
        payload: { nps_score: 10 },
      })
    );
    assert.equal(requests[0].method, 'POST');
    assert.equal(requests[0].path, '/v1/appointments/ag1/feedbacks');
    assert.deepEqual(requests[0].body, { rating: 5, nps_score: 10 });
  });
});

describe('payments, notes, memberships, reports routing', () => {
  test('custom payment', async () => {
    assertOk(
      await call('zenoti-invoices-pay-custom', {
        invoice_id: 'i1',
        amount: 150,
        payload: { custom_payment_id: 'cp1' },
      })
    );
    assert.equal(requests[0].method, 'POST');
    assert.equal(requests[0].path, '/v1/invoices/i1/payment/custom');
    assert.deepEqual(requests[0].body, { amount: 150, custom_payment_id: 'cp1' });
  });

  test('card payment sends documented defaults', async () => {
    assertOk(await call('zenoti-invoices-pay-card', { invoice_id: 'i1' }));
    assert.equal(requests[0].method, 'POST');
    assert.equal(requests[0].path, '/v1/invoices/i1/online_payments');
    assert.deepEqual(requests[0].body, { tip_amount: 0, source: 1 });
  });

  test('invoice email', async () => {
    assertOk(await call('zenoti-invoices-email', { invoice_id: 'i1' }));
    assert.equal(requests[0].method, 'PUT');
    assert.equal(requests[0].path, '/v1/invoices/i1/email');
  });

  test('invoice get with dues expand', async () => {
    assertOk(await call('zenoti-invoices-get', { invoice_id: 'i1', include_dues: true }));
    assert.deepEqual(requests[0].query.getAll('expand'), [
      'InvoiceItems',
      'Transactions',
      'dues_and_fees',
    ]);
  });

  test('guest notes list and add', async () => {
    assertOk(
      await call('zenoti-guests-notes-list', { guest_id: 'g1', only_profile_alerts: true })
    );
    assert.equal(requests[0].path, '/v1/guests/g1/notes');
    assert.equal(requests[0].query.get('view_only_profile_alerts'), 'true');

    assertOk(await call('zenoti-guests-notes-add', { guest_id: 'g1', text: 'Allergy: lidocaine' }));
    assert.equal(requests[1].method, 'POST');
    assert.equal(requests[1].path, '/v1/guests/g1/notes');
    assert.deepEqual(requests[1].body, { text: 'Allergy: lidocaine' });
  });

  test('guest memberships and packages', async () => {
    assertOk(await call('zenoti-guests-memberships', { guest_id: 'g1' }));
    assert.equal(requests[0].path, '/v1/guests/g1/memberships');
    assert.equal(requests[0].query.get('center_id'), 'center-1');

    assertOk(await call('zenoti-guests-packages', { guest_id: 'g1', show_redeemable: true, page: 2, size: 20 }));
    assert.equal(requests[1].path, '/v1/guests/g1/Packages');
    assert.equal(requests[1].query.get('show_redeemable'), 'true');
    assert.equal(requests[1].query.get('page_num'), '2');
    assert.equal(requests[1].query.get('page_size'), '20');
  });

  test('employee schedules', async () => {
    assertOk(await call('zenoti-employee-schedules', { start_date: '2026-08-07' }));
    assert.equal(requests[0].path, '/v1/centers/center-1/employee_schedules');
    assert.equal(requests[0].query.get('start_date'), '2026-08-07');
    assert.equal(requests[0].query.get('end_date'), '2026-08-07');
  });

  test('reports reject ranges beyond the documented 7-day cap (no API call)', async () => {
    const result = await call('zenoti-reports-sales', {
      start_date: '2026-08-01',
      end_date: '2026-08-31',
    });
    assert.equal(result.isError, true);
    const text = (result.content as Array<{ text: string }>)[0].text;
    assert.match(text, /7 days/);
    assert.equal(requests.length, 0);
  });

  test('sales and collections reports', async () => {
    assertOk(await call('zenoti-reports-sales', { start_date: '2026-08-01', end_date: '2026-08-07' }));
    assert.equal(requests[0].path, '/v1/sales/salesreport');
    assert.equal(requests[0].query.get('center_id'), 'center-1');
    assert.equal(requests[0].query.get('end_date'), '2026-08-07');

    assertOk(
      await call('zenoti-reports-collections', { start_date: '2026-08-07', include_transactions: true })
    );
    assert.equal(requests[1].path, '/v1/Centers/center-1/collections_report');
    assert.equal(requests[1].query.get('include_transactions'), 'true');
  });
});
