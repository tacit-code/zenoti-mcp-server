/**
 * Forms and feedback tools.
 */

import { z } from 'zod';
import { apiPath } from '../http.js';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { jsonResult, withContext } from '../tool-helpers.js';

export function registerFormTools(server: McpServer): void {
  server.registerTool(
    'zenoti-forms-list',
    {
      title: 'List appointment forms',
      description: 'List the forms attached to an appointment (uses appointment_id, not group id).',
      inputSchema: {
        appointment_id: z.string().describe('Appointment GUID'),
      },
      annotations: { readOnlyHint: true, openWorldHint: true },
    },
    withContext(async (ctx, args) =>
      jsonResult(await ctx.http.request('GET', apiPath`/v1/appointments/${args.appointment_id}/forms`))
    )
  );

  server.registerTool(
    'zenoti-forms-get',
    {
      title: 'Get appointment form data',
      description:
        'Retrieve submitted form data for an appointment. Uploaded files, signatures, and ' +
        'annotations are not returned by the Zenoti API.',
      inputSchema: {
        appointment_id: z.string().describe('Appointment GUID'),
        tag_id: z.string().optional().describe('Form tag id to filter by'),
        view_context: z.string().optional(),
        version_no: z.number().int().optional(),
      },
      annotations: { readOnlyHint: true, openWorldHint: true },
    },
    withContext(async (ctx, args) =>
      jsonResult(
        await ctx.http.request('GET', apiPath`/v1/appointments/${args.appointment_id}/forms_data`, {
          // Zenoti's parameter really is capital-I "tag_Id".
          query: {
            tag_Id: args.tag_id,
            view_context: args.view_context,
            version_no: args.version_no,
          },
        })
      )
    )
  );

  server.registerTool(
    'zenoti-guest-forms-list',
    {
      title: 'List guest forms',
      description: 'List forms on a guest profile (intake/consent forms not tied to one appointment).',
      inputSchema: {
        guest_id: z.string().describe('Guest GUID'),
        version_no: z.number().int().optional(),
      },
      annotations: { readOnlyHint: true, openWorldHint: true },
    },
    withContext(async (ctx, args) =>
      jsonResult(
        await ctx.http.request('GET', apiPath`/v1/Guests/${args.guest_id}/Forms`, {
          query: { version_no: args.version_no },
        })
      )
    )
  );

  server.registerTool(
    'zenoti-feedback-submit',
    {
      title: 'Submit appointment feedback',
      description:
        'Insert guest feedback collected outside Zenoti (e.g. a survey tool) for an ' +
        'appointment GROUP. Zenoti does not publicly document the payload schema, so pass ' +
        'the exact payload object your Zenoti org expects; common fields like rating/comments ' +
        'can be provided directly and are sent as-is.',
      inputSchema: {
        appointment_group_id: z.string().describe('Appointment group GUID'),
        rating: z.number().optional().describe('Numeric rating (sent as "rating")'),
        comments: z.string().optional().describe('Free-text feedback (sent as "comments")'),
        payload: z
          .record(z.string(), z.unknown())
          .optional()
          .describe('Extra/override fields merged into the request body as-is'),
      },
      annotations: { openWorldHint: true },
    },
    withContext(async (ctx, args) => {
      const body: Record<string, unknown> = {};
      if (args.rating !== undefined) body.rating = args.rating;
      if (args.comments !== undefined) body.comments = args.comments;
      Object.assign(body, args.payload);
      if (Object.keys(body).length === 0) {
        throw new Error('Provide rating, comments, or a payload object.');
      }
      return jsonResult(
        await ctx.http.request(
          'POST',
          apiPath`/v1/appointments/${args.appointment_group_id}/feedbacks`,
          { body }
        )
      );
    })
  );
}
