/**
 * Service booking tools. Zenoti's flow is:
 *   1. POST /v1/bookings                       (create a booking draft)
 *   2. GET  /v1/bookings/{id}/slots            (list available slots)
 *   3. POST /v1/bookings/{id}/slots/reserve    (hold one slot)
 *   4. POST /v1/bookings/{id}/slots/confirm    (confirm → invoice created)
 * Steps 1+2 are combined into zenoti-availability-slots; reserve/confirm are
 * separate so the caller (or guest) can pick a slot in between.
 */

import { z } from 'zod';
import { apiPath } from '../http.js';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { jsonResult, resolveCenterId, withContext } from '../tool-helpers.js';

export function registerBookingTools(server: McpServer): void {
  server.registerTool(
    'zenoti-availability-slots',
    {
      title: 'Find available slots',
      description:
        'Find open appointment slots for a service on a date. Creates a Zenoti booking draft ' +
        'and returns its booking_id plus the available slots — pass booking_id and a chosen ' +
        'slot Time to zenoti-booking-reserve next. Alternatively pass an existing booking_id ' +
        '(e.g. from zenoti-appointments-reschedule) to just fetch its slots. Slot holds are ' +
        'short-lived: reserve and confirm promptly.',
      inputSchema: {
        booking_id: z
          .string()
          .optional()
          .describe('Existing booking GUID — skips draft creation and only fetches slots.'),
        center_id: z.string().optional().describe('Defaults to ZENOTI_CENTER_ID'),
        date: z.string().optional().describe('YYYY-MM-DD (required unless booking_id given)'),
        service_id: z.string().optional().describe('Service GUID (required unless booking_id given)'),
        guest_id: z.string().optional().describe('Guest GUID (required unless booking_id given)'),
        therapist_id: z.string().optional().describe('Preferred therapist GUID'),
        check_future_day_availability: z
          .boolean()
          .optional()
          .describe('If no same-day slots, also return the next available slot this week.'),
      },
      annotations: { openWorldHint: true },
    },
    withContext(async (ctx, args) => {
      let bookingId = args.booking_id;
      if (!bookingId) {
        const missing = (['date', 'service_id', 'guest_id'] as const).filter((key) => !args[key]);
        if (missing.length > 0) {
          throw new Error(
            `Missing required parameter(s) ${missing.join(', ')} — needed to create a booking draft when booking_id is not provided.`
          );
        }
        const item: Record<string, unknown> = { item: { id: args.service_id } };
        if (args.therapist_id) item.therapist = { id: args.therapist_id };
        const created = await ctx.http.request<Record<string, unknown>>('POST', '/v1/bookings', {
          body: {
            center_id: resolveCenterId(ctx, args.center_id),
            date: args.date,
            is_only_catalog_employees: false,
            guests: [{ id: args.guest_id, items: [item] }],
          },
        });
        bookingId = extractBookingId(created);
        if (!bookingId) {
          return jsonResult({
            warning: 'Booking draft created but no booking id was found in the response.',
            response: created,
          });
        }
      }
      const slots = await ctx.http.request<Record<string, unknown>>(
        'GET',
        apiPath`/v1/bookings/${bookingId}/slots`,
        {
          query: {
            check_future_day_availability: args.check_future_day_availability,
          },
        }
      );
      if (!slots || typeof slots !== 'object' || Array.isArray(slots)) {
        return jsonResult({ booking_id: bookingId, slots_response: slots });
      }
      return jsonResult({ booking_id: bookingId, ...slots });
    })
  );

  server.registerTool(
    'zenoti-booking-reserve',
    {
      title: 'Reserve slot',
      description:
        'Hold a specific slot on a booking draft (from zenoti-availability-slots). slot_time ' +
        'must be one of the returned slot Time values (e.g. 2026-08-07T14:30:00). Holds ' +
        'expire quickly — confirm right after. Set create_invoice to generate a temporary ' +
        'invoice at this step instead of at confirmation.',
      inputSchema: {
        booking_id: z.string().describe('Booking GUID from zenoti-availability-slots'),
        slot_time: z.string().describe('Chosen slot time, e.g. 2026-08-07T14:30:00'),
        create_invoice: z.boolean().optional(),
      },
      annotations: { openWorldHint: true },
    },
    withContext(async (ctx, args) =>
      jsonResult(
        await ctx.http.request('POST', apiPath`/v1/bookings/${args.booking_id}/slots/reserve`, {
          body: {
            slot_time: args.slot_time,
            create_invoice: args.create_invoice ?? false,
          },
        })
      )
    )
  );

  server.registerTool(
    'zenoti-booking-confirm',
    {
      title: 'Confirm booking',
      description:
        'Confirm a reserved booking. This finalizes the appointment and creates the invoice ' +
        '(the response includes invoice details — keep invoice_id for cancel/reschedule/payment).',
      inputSchema: {
        booking_id: z.string().describe('Booking GUID with a reserved slot'),
      },
      annotations: { openWorldHint: true },
    },
    withContext(async (ctx, args) =>
      jsonResult(
        // The documented confirm call takes no body; add notes to the guest
        // profile or appointment separately if needed.
        await ctx.http.request('POST', apiPath`/v1/bookings/${args.booking_id}/slots/confirm`)
      )
    )
  );
}

function extractBookingId(response: Record<string, unknown> | undefined): string | undefined {
  if (!response) return undefined;
  const direct = response.id ?? response.booking_id;
  if (typeof direct === 'string') return direct;
  return undefined;
}
