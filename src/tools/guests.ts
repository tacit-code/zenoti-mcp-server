/**
 * Guest management tools.
 *
 * Zenoti's update-a-guest API replaces the WHOLE guest object ("You must send
 * all the fields obtained from the Retrieve guest details API"), so the update
 * tool always does read-merge-write — a naive partial PUT would wipe fields.
 */

import { z } from 'zod';
import { apiPath } from '../http.js';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { jsonResult, resolveCenterId, withContext } from '../tool-helpers.js';

/** Gender codes are numeric and not publicly documented; this mapping follows
 * observed API behavior (male=1, female=2, other=0, unspecified=-1). */
const GENDER_CODES: Record<string, number> = {
  male: 1,
  female: 2,
  other: 0,
  unspecified: -1,
};

const genderSchema = z
  .enum(['male', 'female', 'other', 'unspecified'])
  .optional()
  .describe('Guest gender (sent to Zenoti as its numeric code)');

export function registerGuestTools(server: McpServer): void {
  server.registerTool(
    'zenoti-guests-create',
    {
      title: 'Create guest',
      description:
        'Create a new guest profile in a center. Provide at least an email or mobile number ' +
        'so the guest can be found later. Note: required fields are configurable per Zenoti ' +
        'org, so the API may reject a create that omits org-mandatory fields.',
      inputSchema: {
        center_id: z.string().optional().describe('Defaults to ZENOTI_CENTER_ID'),
        first_name: z.string(),
        last_name: z.string(),
        email: z.string().optional(),
        mobile_number: z.string().optional().describe('Digits only, no country prefix'),
        mobile_country_code: z
          .number()
          .int()
          .optional()
          .describe(
            'International dialing code (1 = US/Canada, 44 = UK). Defaults to 1. Requires mobile_number.'
          ),
        gender: genderSchema,
        date_of_birth: z.string().optional().describe('YYYY-MM-DD'),
      },
      annotations: { openWorldHint: true },
    },
    withContext(async (ctx, args) => {
      if (args.mobile_country_code !== undefined && !args.mobile_number) {
        throw new Error('mobile_country_code requires mobile_number.');
      }
      const personalInfo: Record<string, unknown> = {
        first_name: args.first_name,
        last_name: args.last_name,
      };
      if (args.email) personalInfo.email = args.email;
      if (args.mobile_number) {
        personalInfo.mobile_phone = {
          country_code: args.mobile_country_code ?? 1,
          number: args.mobile_number,
        };
      }
      if (args.gender) personalInfo.gender = GENDER_CODES[args.gender];
      if (args.date_of_birth) personalInfo.date_of_birth = args.date_of_birth;

      const data = await ctx.http.request('POST', '/v1/guests', {
        body: {
          center_id: resolveCenterId(ctx, args.center_id),
          personal_info: personalInfo,
        },
      });
      return jsonResult(data);
    })
  );

  server.registerTool(
    'zenoti-guests-search',
    {
      title: 'Search guests',
      description:
        'Search guests by any combination of name, email, phone, username, code, zip, or tags. ' +
        'At least one criterion is required. Scope (this center vs whole organization) is ' +
        'controlled by the org-level Zenoti setting "Search Guest Across Centers", not by this ' +
        'call — if expected guests are missing, they may belong to another center.',
      inputSchema: {
        center_id: z.string().optional().describe('Defaults to ZENOTI_CENTER_ID'),
        first_name: z.string().optional(),
        last_name: z.string().optional(),
        email: z.string().optional(),
        phone: z.string().optional(),
        user_name: z.string().optional(),
        user_code: z.string().optional(),
        zip_code: z.string().optional(),
        tags: z.string().optional(),
        page: z.number().int().min(1).optional(),
        size: z.number().int().min(1).max(100).optional(),
      },
      annotations: { readOnlyHint: true, openWorldHint: true },
    },
    withContext(async (ctx, args) => {
      const criteria = {
        first_name: args.first_name,
        last_name: args.last_name,
        email: args.email,
        phone: args.phone,
        user_name: args.user_name,
        user_code: args.user_code,
        zip_code: args.zip_code,
        tags: args.tags,
      };
      if (Object.values(criteria).every((value) => value === undefined)) {
        throw new Error(
          'Provide at least one search criterion (first_name, last_name, email, phone, user_name, user_code, zip_code, or tags).'
        );
      }
      const data = await ctx.http.request('GET', '/v1/guests/search', {
        query: {
          center_id: resolveCenterId(ctx, args.center_id),
          ...criteria,
          page: args.page ?? 1,
          size: args.size ?? 10,
        },
      });
      return jsonResult(data);
    })
  );

  server.registerTool(
    'zenoti-guests-get',
    {
      title: 'Get guest details',
      description: 'Retrieve a guest profile by guest GUID.',
      inputSchema: {
        guest_id: z.string().describe('Guest GUID'),
      },
      annotations: { readOnlyHint: true, openWorldHint: true },
    },
    withContext(async (ctx, args) =>
      jsonResult(await ctx.http.request('GET', apiPath`/v1/guests/${args.guest_id}`))
    )
  );

  server.registerTool(
    'zenoti-guests-update',
    {
      title: 'Update guest',
      description:
        'Update fields on a guest profile. Fetches the current profile first and merges your ' +
        'changes (Zenoti replaces the whole object on update, so partial writes would ' +
        'otherwise erase data). Only the provided fields change. Known limitation: Zenoti has ' +
        'no conditional-write support, so a concurrent edit between the read and the write ' +
        'can be overwritten — avoid parallel updates to the same guest.',
      inputSchema: {
        guest_id: z.string().describe('Guest GUID'),
        first_name: z.string().optional(),
        last_name: z.string().optional(),
        email: z.string().optional(),
        mobile_number: z.string().optional().describe('Digits only, no country prefix'),
        mobile_country_code: z
          .number()
          .int()
          .optional()
          .describe(
            'International dialing code (1 = US/Canada). Defaults to the existing value, else 1.'
          ),
        gender: genderSchema,
        date_of_birth: z.string().optional().describe('YYYY-MM-DD'),
      },
      annotations: { openWorldHint: true },
    },
    withContext(async (ctx, args) => {
      const current = await ctx.http.request<Record<string, unknown>>(
        'GET',
        apiPath`/v1/guests/${args.guest_id}`
      );
      // Zenoti replaces the entire guest object on PUT. If the fetched profile
      // doesn't look like a real guest, a blind write would erase their data —
      // refuse instead of proceeding.
      if (
        !current ||
        typeof current !== 'object' ||
        !current.personal_info ||
        typeof current.personal_info !== 'object'
      ) {
        throw new Error(
          `Refusing to update guest ${args.guest_id}: the fetched profile has no personal_info ` +
            `(unexpected response shape: ${JSON.stringify(current)?.slice(0, 300)}). ` +
            'Writing now could erase profile fields.'
        );
      }
      const currentId = (current as Record<string, unknown>).id;
      if (typeof currentId === 'string' && currentId !== args.guest_id) {
        throw new Error(
          `Refusing to update guest ${args.guest_id}: the fetched profile has id ${currentId}.`
        );
      }
      const personalInfo = {
        ...(current.personal_info as Record<string, unknown>),
      };
      if (args.first_name !== undefined) personalInfo.first_name = args.first_name;
      if (args.last_name !== undefined) personalInfo.last_name = args.last_name;
      if (args.email !== undefined) personalInfo.email = args.email;
      if (args.mobile_number !== undefined || args.mobile_country_code !== undefined) {
        const existingPhone = personalInfo.mobile_phone as Record<string, unknown> | undefined;
        const number = args.mobile_number ?? existingPhone?.number;
        if (number === undefined || number === '') {
          throw new Error(
            'Cannot set mobile_country_code: the guest has no mobile number on file — provide mobile_number too.'
          );
        }
        personalInfo.mobile_phone = {
          ...existingPhone,
          country_code: args.mobile_country_code ?? existingPhone?.country_code ?? 1,
          number,
        };
      }
      if (args.gender !== undefined) personalInfo.gender = GENDER_CODES[args.gender];
      if (args.date_of_birth !== undefined) personalInfo.date_of_birth = args.date_of_birth;

      const data = await ctx.http.request('PUT', apiPath`/v1/guests/${args.guest_id}`, {
        body: { ...current, personal_info: personalInfo },
      });
      return jsonResult(data);
    })
  );

  server.registerTool(
    'zenoti-guests-appointments',
    {
      title: 'List guest appointments',
      description: 'Appointment history (and upcoming appointments) for one guest, paginated.',
      inputSchema: {
        guest_id: z.string().describe('Guest GUID'),
        start_date: z.string().optional().describe('YYYY-MM-DD'),
        end_date: z.string().optional().describe('YYYY-MM-DD'),
        page: z.number().int().min(1).optional(),
        size: z.number().int().min(1).max(100).optional(),
      },
      annotations: { readOnlyHint: true, openWorldHint: true },
    },
    withContext(async (ctx, args) =>
      jsonResult(
        await ctx.http.request('GET', apiPath`/v1/guests/${args.guest_id}/appointments`, {
          query: {
            start_date: args.start_date,
            end_date: args.end_date,
            page: args.page,
            size: args.size,
          },
        })
      )
    )
  );

  server.registerTool(
    'zenoti-guests-notes-list',
    {
      title: 'List guest notes',
      description:
        'List notes on a guest profile (clinical notes, profile alerts). Set ' +
        'only_profile_alerts to see just the alerts shown at check-in.',
      inputSchema: {
        guest_id: z.string().describe('Guest GUID'),
        view_private: z.boolean().optional().describe('Include private notes'),
        only_profile_alerts: z.boolean().optional().describe('Only profile-alert notes'),
        note_type: z.string().optional().describe('Filter by note type'),
        page: z.number().int().min(1).optional(),
        size: z.number().int().min(1).max(100).optional(),
      },
      annotations: { readOnlyHint: true, openWorldHint: true },
    },
    withContext(async (ctx, args) =>
      jsonResult(
        await ctx.http.request('GET', apiPath`/v1/guests/${args.guest_id}/notes`, {
          query: {
            view_private: args.view_private,
            view_only_profile_alerts: args.only_profile_alerts,
            noteType: args.note_type,
            page: args.page,
            size: args.size,
          },
        })
      )
    )
  );

  server.registerTool(
    'zenoti-guests-notes-add',
    {
      title: 'Add guest note',
      description: 'Add a note to a guest profile.',
      inputSchema: {
        guest_id: z.string().describe('Guest GUID'),
        text: z.string().describe('Note text'),
        payload: z
          .record(z.string(), z.unknown())
          .optional()
          .describe('Extra fields merged into the request body (e.g. note type flags)'),
      },
      annotations: { openWorldHint: true },
    },
    withContext(async (ctx, args) =>
      jsonResult(
        await ctx.http.request('POST', apiPath`/v1/guests/${args.guest_id}/notes`, {
          body: { text: args.text, ...args.payload },
        })
      )
    )
  );

  server.registerTool(
    'zenoti-guests-memberships',
    {
      title: 'List guest memberships',
      description: "A guest's memberships (status, credits, dues).",
      inputSchema: {
        guest_id: z.string().describe('Guest GUID'),
        center_id: z.string().optional().describe('Defaults to ZENOTI_CENTER_ID'),
      },
      annotations: { readOnlyHint: true, openWorldHint: true },
    },
    withContext(async (ctx, args) =>
      jsonResult(
        await ctx.http.request('GET', apiPath`/v1/guests/${args.guest_id}/memberships`, {
          query: { center_id: resolveCenterId(ctx, args.center_id) },
        })
      )
    )
  );

  server.registerTool(
    'zenoti-guests-packages',
    {
      title: 'List guest packages',
      description:
        "A guest's purchased packages/series (e.g. a 6-session laser course) with remaining " +
        'redemptions. Set show_redeemable to only list packages that can still be redeemed.',
      inputSchema: {
        guest_id: z.string().describe('Guest GUID'),
        center_id: z.string().optional().describe('Defaults to ZENOTI_CENTER_ID'),
        show_redeemable: z.boolean().optional(),
        page: z.number().int().min(1).optional(),
        size: z.number().int().min(1).max(100).optional(),
      },
      annotations: { readOnlyHint: true, openWorldHint: true },
    },
    withContext(async (ctx, args) =>
      jsonResult(
        await ctx.http.request('GET', apiPath`/v1/guests/${args.guest_id}/Packages`, {
          query: {
            center_id: resolveCenterId(ctx, args.center_id),
            show_redeemable: args.show_redeemable,
            page_num: args.page,
            page_size: args.size,
          },
        })
      )
    )
  );
}
