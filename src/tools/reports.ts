/**
 * Operator reporting tools: daily sales and collections.
 *
 * Zenoti marks both report APIs as deprecated (figures may not reconcile with
 * the newer in-UI accrual/cash reports) and caps the range at seven days —
 * enforced here so a long range fails loudly instead of returning truncated
 * numbers that get quoted as authoritative.
 */

import { z } from 'zod';
import { apiPath } from '../http.js';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { jsonResult, resolveCenterId, withContext } from '../tool-helpers.js';

const MAX_RANGE_DAYS = 7;

const DEPRECATION_NOTE =
  'Note: Zenoti marks this report API as deprecated — figures may not reconcile ' +
  'with the newer in-UI sales reports; treat results as indicative. Date range is ' +
  `capped at ${MAX_RANGE_DAYS} days by Zenoti (query longer periods in chunks).`;

/** Throws when the range exceeds Zenoti's documented 7-day cap. */
function assertRangeWithinCap(startDate: string, endDate: string): void {
  const start = Date.parse(`${startDate}T00:00:00Z`);
  const end = Date.parse(`${endDate}T00:00:00Z`);
  if (Number.isNaN(start) || Number.isNaN(end)) return; // let the API arbitrate malformed dates
  const days = (end - start) / 86_400_000;
  if (days < 0) {
    throw new Error(`end_date ${endDate} is before start_date ${startDate}.`);
  }
  if (days > MAX_RANGE_DAYS) {
    throw new Error(
      `Zenoti caps report ranges at ${MAX_RANGE_DAYS} days (requested ${days}). ` +
        'Split the period into chunks of at most 7 days.'
    );
  }
}

export function registerReportTools(server: McpServer): void {
  server.registerTool(
    'zenoti-reports-sales',
    {
      title: 'Sales report',
      description:
        'Sales report for a center over a date range of at most 7 days (what was sold: ' +
        'services, products, memberships, packages). item_type and status filters are ' +
        `optional Zenoti codes. ${DEPRECATION_NOTE}`,
      inputSchema: {
        center_id: z.string().optional().describe('Defaults to ZENOTI_CENTER_ID'),
        start_date: z.string().describe('YYYY-MM-DD'),
        end_date: z.string().optional().describe('YYYY-MM-DD. Defaults to start_date. Max 7 days after start_date.'),
        item_type: z.string().optional(),
        status: z.string().optional(),
      },
      annotations: { readOnlyHint: true, openWorldHint: true },
    },
    withContext(async (ctx, args) => {
      const endDate = args.end_date ?? args.start_date;
      assertRangeWithinCap(args.start_date, endDate);
      return jsonResult(
        await ctx.http.request('GET', '/v1/sales/salesreport', {
          query: {
            center_id: resolveCenterId(ctx, args.center_id),
            start_date: args.start_date,
            end_date: endDate,
            item_type: args.item_type,
            status: args.status,
          },
        })
      );
    })
  );

  server.registerTool(
    'zenoti-reports-collections',
    {
      title: 'Collections report',
      description:
        'Collections (money received) report for a center over a date range of at most 7 ' +
        'days, optionally with individual transactions and employee tips. ' +
        DEPRECATION_NOTE,
      inputSchema: {
        center_id: z.string().optional().describe('Defaults to ZENOTI_CENTER_ID'),
        start_date: z.string().describe('YYYY-MM-DD'),
        end_date: z.string().optional().describe('YYYY-MM-DD. Defaults to start_date. Max 7 days after start_date.'),
        include_transactions: z.boolean().optional(),
        include_employee_tips: z.boolean().optional(),
      },
      annotations: { readOnlyHint: true, openWorldHint: true },
    },
    withContext(async (ctx, args) => {
      const endDate = args.end_date ?? args.start_date;
      assertRangeWithinCap(args.start_date, endDate);
      const centerId = resolveCenterId(ctx, args.center_id);
      return jsonResult(
        await ctx.http.request('GET', apiPath`/v1/Centers/${centerId}/collections_report`, {
          query: {
            start_date: args.start_date,
            end_date: endDate,
            include_transactions: args.include_transactions,
            include_employee_tips: args.include_employee_tips,
          },
        })
      );
    })
  );
}
