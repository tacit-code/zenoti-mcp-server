/**
 * Invoice tools. Note the Zenoti naming trap: "close" finalizes a fully-paid
 * invoice, while "confirm" on an invoice marks the VISIT as confirmed (a
 * front-desk status), not anything financial.
 */

import { z } from 'zod';
import { apiPath } from '../http.js';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { jsonResult, withContext } from '../tool-helpers.js';

export function registerInvoiceTools(server: McpServer): void {
  server.registerTool(
    'zenoti-invoices-get',
    {
      title: 'Get invoice details',
      description:
        'Retrieve an invoice with its line items and payments. invoice_item_id values from ' +
        'here are needed for rescheduling.',
      inputSchema: {
        invoice_id: z.string().describe('Invoice GUID'),
        include_items: z.boolean().optional().describe('Expand line items (default true)'),
        include_transactions: z
          .boolean()
          .optional()
          .describe('Expand payments/transactions (default true)'),
        include_appointments: z
          .boolean()
          .optional()
          .describe('Expand linked appointments (default false)'),
        include_dues: z
          .boolean()
          .optional()
          .describe('Expand dues and fees / outstanding balance (default false)'),
      },
      annotations: { readOnlyHint: true, openWorldHint: true },
    },
    withContext(async (ctx, args) => {
      const expand: string[] = [];
      if (args.include_items !== false) expand.push('InvoiceItems');
      if (args.include_transactions !== false) expand.push('Transactions');
      if (args.include_appointments === true) expand.push('Appointments');
      if (args.include_dues === true) expand.push('dues_and_fees');
      return jsonResult(
        await ctx.http.request('GET', apiPath`/v1/invoices/${args.invoice_id}`, {
          query: { expand },
        })
      );
    })
  );

  server.registerTool(
    'zenoti-invoices-close',
    {
      title: 'Close invoice',
      description:
        'Close an invoice. Zenoti only allows closing after the balance is zero (fully paid). ' +
        'This is a financial finalization — use deliberately.',
      inputSchema: {
        invoice_id: z.string().describe('Invoice GUID'),
      },
      annotations: { openWorldHint: true },
    },
    withContext(async (ctx, args) =>
      jsonResult(await ctx.http.request('POST', apiPath`/v1/invoices/${args.invoice_id}/close`))
    )
  );

  server.registerTool(
    'zenoti-invoices-confirm-visit',
    {
      title: 'Confirm visit (via invoice)',
      description:
        "Mark an appointment visit as confirmed (or undo that) using the booking's invoice id. " +
        'Despite the URL, this is a scheduling status change, not a financial operation.',
      inputSchema: {
        invoice_id: z.string().describe('Invoice GUID of the booking'),
        undo: z.boolean().optional().describe('Set true to un-confirm the visit'),
      },
      annotations: { openWorldHint: true, idempotentHint: true },
    },
    withContext(async (ctx, args) =>
      jsonResult(
        await ctx.http.request('PUT', apiPath`/v1/invoices/${args.invoice_id}/confirm`, {
          query: { undo_confirm: args.undo === true },
        })
      )
    )
  );

  server.registerTool(
    'zenoti-invoices-pay-custom',
    {
      title: 'Record custom/cash payment',
      description:
        'Record a payment on an invoice using a custom payment method — this is also how ' +
        'CASH is recorded (Zenoti has no cash-specific endpoint). FINANCIAL ACTION: confirm ' +
        'amount with the operator first. Zenoti does not publicly document this body; amount ' +
        'is sent as "amount" and extra org-specific fields can be passed via payload. If the ' +
        'API rejects the shape, the error will say what is missing.',
      inputSchema: {
        invoice_id: z.string().describe('Invoice GUID'),
        amount: z.number().describe('Payment amount'),
        tip_amount: z.number().optional(),
        payload: z
          .record(z.string(), z.unknown())
          .optional()
          .describe('Extra/override fields merged into the request body (e.g. custom_payment_id)'),
      },
      annotations: { openWorldHint: true, destructiveHint: true },
    },
    withContext(async (ctx, args) => {
      const body: Record<string, unknown> = { amount: args.amount };
      if (args.tip_amount !== undefined) body.tip_amount = args.tip_amount;
      Object.assign(body, args.payload);
      return jsonResult(
        await ctx.http.request('POST', apiPath`/v1/invoices/${args.invoice_id}/payment/custom`, {
          body,
        })
      );
    })
  );

  server.registerTool(
    'zenoti-invoices-pay-card',
    {
      title: 'Charge card on file',
      description:
        "Charge the guest's saved card for an invoice via Zenoti online payments. FINANCIAL " +
        'ACTION: this moves real money — confirm with the operator before calling. The ' +
        'documented body is {tip_amount, source}; source defaults to 1.',
      inputSchema: {
        invoice_id: z.string().describe('Invoice GUID'),
        tip_amount: z.number().optional().describe('Tip amount (default 0)'),
        source: z.number().int().optional().describe('Zenoti payment source code (default 1)'),
        payload: z
          .record(z.string(), z.unknown())
          .optional()
          .describe('Extra/override fields merged into the request body'),
      },
      annotations: { openWorldHint: true, destructiveHint: true },
    },
    withContext(async (ctx, args) =>
      jsonResult(
        await ctx.http.request('POST', apiPath`/v1/invoices/${args.invoice_id}/online_payments`, {
          body: {
            tip_amount: args.tip_amount ?? 0,
            source: args.source ?? 1,
            ...args.payload,
          },
        })
      )
    )
  );

  server.registerTool(
    'zenoti-invoices-email',
    {
      title: 'Email invoice/receipt',
      description: "Email the invoice (receipt/confirmation) to the guest's email on file.",
      inputSchema: {
        invoice_id: z.string().describe('Invoice GUID'),
      },
      annotations: { openWorldHint: true },
    },
    withContext(async (ctx, args) =>
      jsonResult(await ctx.http.request('PUT', apiPath`/v1/invoices/${args.invoice_id}/email`))
    )
  );
}
