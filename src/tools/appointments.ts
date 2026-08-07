/**
 * Appointment lifecycle tools.
 *
 * Zenoti uses THREE different identifiers across the appointment workflow:
 *   - appointment_id        → details, progress, forms
 *   - appointment_group_id  → check-in, undo check-in, no-show, feedback
 *   - invoice_id            → cancel, payments
 * Tool schemas name the exact identifier each endpoint requires.
 */

import { z } from 'zod';
import { apiPath } from '../http.js';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { jsonResult, resolveCenterId, withContext } from '../tool-helpers.js';

const DATE_DESC = 'Date in YYYY-MM-DD format';

/** Maps the documented progress states to the numeric codes Zenoti expects.
 * The mapping is not in Zenoti's public docs (observed: Started=1 in the
 * Appointment.Started webhook); progress_code overrides it if your org differs. */
const PROGRESS_CODES: Record<string, number> = { start: 1, open: 2, complete: 3 };

export function registerAppointmentTools(server: McpServer): void {
  server.registerTool(
    'zenoti-appointments-list',
    {
      title: 'List appointments',
      description:
        'List appointments of a center for a date range. Returns compact rows by default ' +
        '(id, group_id, invoice_id, guest, service, therapist, times, status); set verbose ' +
        'for full API payloads. Results are paginated (size max 100).',
      inputSchema: {
        center_id: z
          .string()
          .optional()
          .describe('Center GUID. Defaults to ZENOTI_CENTER_ID when omitted.'),
        start_date: z.string().describe(DATE_DESC),
        end_date: z.string().optional().describe(`${DATE_DESC}. Defaults to start_date.`),
        page: z.number().int().min(1).optional(),
        size: z.number().int().min(1).max(100).optional(),
        verbose: z.boolean().optional().describe('Return full raw appointment objects.'),
      },
      annotations: { readOnlyHint: true, openWorldHint: true },
    },
    withContext(async (ctx, args) => {
      const data = await ctx.http.request<Record<string, unknown>>('GET', '/v1/appointments', {
        query: {
          center_id: resolveCenterId(ctx, args.center_id),
          start_date: args.start_date,
          end_date: args.end_date ?? args.start_date,
          page: args.page,
          size: args.size,
        },
      });
      if (args.verbose) return jsonResult(data);
      const appointments = data?.appointments;
      if (!Array.isArray(appointments)) return jsonResult(data);
      // Zenoti's docs don't confirm this endpoint's filter params; if rows for
      // other centers come back, the filter was ignored — say so.
      const requestedCenter = resolveCenterId(ctx, args.center_id);
      const foreignRows = appointments.filter((apt) => {
        const rowCenter = (apt as Record<string, unknown>)?.center_id;
        return typeof rowCenter === 'string' && rowCenter !== requestedCenter;
      }).length;
      return jsonResult({
        ...(foreignRows > 0
          ? {
              warning: `${foreignRows} row(s) belong to a different center — the center_id filter may not have been applied; treat results as org-wide.`,
            }
          : {}),
        ...data,
        appointments: appointments.map(compactAppointment),
      });
    })
  );

  server.registerTool(
    'zenoti-appointments-get',
    {
      title: 'Get appointment details',
      description: 'Retrieve full details of one appointment by its appointment_id (not group id).',
      inputSchema: {
        appointment_id: z.string().describe('Appointment GUID (appointment_id, not group id)'),
      },
      annotations: { readOnlyHint: true, openWorldHint: true },
    },
    withContext(async (ctx, args) =>
      jsonResult(await ctx.http.request('GET', apiPath`/v1/appointments/${args.appointment_id}`))
    )
  );

  server.registerTool(
    'zenoti-appointments-checkin',
    {
      title: 'Check in appointment',
      description:
        'Mark a guest as arrived/checked in. Requires the appointment GROUP id ' +
        '(appointment_group_id from the appointment list), not the individual appointment id.',
      inputSchema: {
        appointment_group_id: z.string().describe('Appointment group GUID'),
      },
      annotations: { openWorldHint: true, idempotentHint: true },
    },
    withContext(async (ctx, args) =>
      jsonResult(
        await ctx.http.request(
          'PUT',
          apiPath`/v1/appointments/${args.appointment_group_id}/check_in`
        )
      )
    )
  );

  server.registerTool(
    'zenoti-appointments-undo-checkin',
    {
      title: 'Undo appointment check-in',
      description: 'Revert a checked-in appointment to its prior status. Requires the appointment GROUP id.',
      inputSchema: {
        appointment_group_id: z.string().describe('Appointment group GUID'),
      },
      annotations: { openWorldHint: true, idempotentHint: true },
    },
    withContext(async (ctx, args) =>
      jsonResult(
        await ctx.http.request(
          'PUT',
          apiPath`/v1/appointments/${args.appointment_group_id}/undo_check_in`
        )
      )
    )
  );

  server.registerTool(
    'zenoti-appointments-noshow',
    {
      title: 'Mark appointment no-show',
      description:
        'Mark an appointment as no-show. Requires the appointment GROUP id. ' +
        'May trigger no-show fees per center policy — confirm with the operator before using.',
      inputSchema: {
        appointment_group_id: z.string().describe('Appointment group GUID'),
      },
      annotations: { openWorldHint: true, destructiveHint: true },
    },
    withContext(async (ctx, args) =>
      jsonResult(
        await ctx.http.request(
          'PUT',
          apiPath`/v1/appointments/${args.appointment_group_id}/no_show`
        )
      )
    )
  );

  server.registerTool(
    'zenoti-appointments-progress',
    {
      title: 'Update appointment progress',
      description:
        'Update service progress for one appointment (start / open / complete). Uses the ' +
        'individual appointment_id. Zenoti does not publicly document this request body; the ' +
        'tool sends an UNVERIFIED mapping (start=1, open=2, complete=3 — only start=1 is ' +
        'corroborated). Verify the effect before reporting success; pass progress_code to ' +
        'override the numeric value.',
      inputSchema: {
        appointment_id: z.string().describe('Appointment GUID (not group id)'),
        progress: z.enum(['start', 'open', 'complete']).optional(),
        progress_code: z
          .number()
          .int()
          .optional()
          .describe('Raw numeric progress code; overrides progress when provided.'),
      },
      annotations: { openWorldHint: true },
    },
    withContext(async (ctx, args) => {
      const code = args.progress_code ?? (args.progress ? PROGRESS_CODES[args.progress] : undefined);
      if (code === undefined) {
        throw new Error('Provide either progress (start|open|complete) or progress_code.');
      }
      return jsonResult(
        await ctx.http.request('PUT', apiPath`/v1/appointments/${args.appointment_id}/progress`, {
          // Zenoti doesn't document the body key; the webhook payload calls it
          // appointment_progress. Send both spellings — unknown keys are ignored.
          body: { progress: code, appointment_progress: code },
        })
      );
    })
  );

  server.registerTool(
    'zenoti-appointments-cancel',
    {
      title: 'Cancel booking',
      description:
        'Cancel a service booking. Zenoti cancels by INVOICE id (each confirmed booking has ' +
        'one) — get it from the appointment details or list. This frees the slot; refunds are ' +
        'handled separately.',
      inputSchema: {
        invoice_id: z.string().describe('Invoice GUID of the booking to cancel'),
      },
      annotations: { openWorldHint: true, destructiveHint: true },
    },
    withContext(async (ctx, args) =>
      jsonResult(await ctx.http.request('PUT', apiPath`/v1/invoices/${args.invoice_id}/cancel`))
    )
  );

  server.registerTool(
    'zenoti-appointments-reschedule',
    {
      title: 'Reschedule booking (step 1)',
      description:
        'Start rescheduling an existing booking to a new date: creates a reschedule booking ' +
        'draft tied to the existing invoice. Then continue the normal flow — ' +
        'zenoti-availability-slots (pass the returned booking_id), zenoti-booking-reserve, ' +
        'zenoti-booking-confirm. Requires the invoice_id and invoice_item_id of the booked ' +
        'service (see zenoti-invoices-get).',
      inputSchema: {
        center_id: z.string().optional().describe('Defaults to ZENOTI_CENTER_ID'),
        date: z.string().describe(`New target ${DATE_DESC}`),
        guest_id: z.string().describe('Guest GUID'),
        invoice_id: z.string().describe('Invoice GUID of the existing booking'),
        invoice_item_id: z.string().describe('Invoice item GUID of the booked service'),
        service_id: z.string().describe('Service GUID'),
        therapist_id: z.string().optional().describe('Therapist GUID (optional)'),
      },
      annotations: { openWorldHint: true },
    },
    withContext(async (ctx, args) => {
      const item: Record<string, unknown> = {
        item: { id: args.service_id },
        invoice_item_id: args.invoice_item_id,
      };
      if (args.therapist_id) item.therapist = { id: args.therapist_id };
      const data = await ctx.http.request('POST', '/v1/bookings', {
        body: {
          center_id: resolveCenterId(ctx, args.center_id),
          date: args.date,
          is_only_catalog_employees: false,
          guests: [{ id: args.guest_id, invoice_id: args.invoice_id, items: [item] }],
        },
      });
      return jsonResult(data);
    })
  );
}

function compactAppointment(raw: unknown): Record<string, unknown> {
  if (!raw || typeof raw !== 'object') return { raw };
  const apt = raw as Record<string, unknown>;
  const pick = {
    appointment_id: apt.appointment_id ?? apt.id,
    appointment_group_id: apt.appointment_group_id ?? apt.group_id,
    invoice_id: apt.invoice_id,
    guest: compactRef(apt.guest, apt.guest_name),
    service: compactRef(apt.service, apt.service_name),
    therapist: compactRef(apt.therapist, apt.therapist_name),
    start_time: apt.start_time,
    end_time: apt.end_time,
    status: apt.status,
    notes: apt.notes,
  };
  // Keep nulls (e.g. invoice_id: null means "not yet invoiced"); drop only
  // fields the payload didn't have at all.
  const defined = Object.fromEntries(
    Object.entries(pick).filter(([, v]) => v !== undefined)
  );
  // If the payload shape didn't match expectations, don't silently drop data.
  return Object.keys(defined).length >= 2 ? defined : (apt as Record<string, unknown>);
}

function compactRef(ref: unknown, fallbackName: unknown): unknown {
  if (ref && typeof ref === 'object') {
    const record = ref as Record<string, unknown>;
    const compact: Record<string, unknown> = {};
    if (record.id !== undefined) compact.id = record.id;
    const name =
      record.name ??
      [record.first_name, record.last_name].filter((part) => typeof part === 'string').join(' ');
    if (name) compact.name = name;
    return Object.keys(compact).length > 0 ? compact : ref;
  }
  return fallbackName ?? undefined;
}
