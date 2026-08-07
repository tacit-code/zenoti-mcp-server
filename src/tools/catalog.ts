/**
 * Catalog tools: centers, services, therapists. These are the read-heavy,
 * cacheable lookups Zenoti recommends fetching ahead of a booking flow.
 */

import { z } from 'zod';
import { apiPath } from '../http.js';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { jsonResult, resolveCenterId, withContext } from '../tool-helpers.js';

export function registerCatalogTools(server: McpServer): void {
  server.registerTool(
    'zenoti-centers-list',
    {
      title: 'List centers',
      description:
        'List all centers (locations) of the organization. Use this to find the center GUID ' +
        'for other tools.',
      inputSchema: {
        include_working_hours: z.boolean().optional().describe('Include working-hours details'),
        page: z.number().int().min(1).optional(),
        size: z.number().int().min(1).max(100).optional(),
      },
      annotations: { readOnlyHint: true, openWorldHint: true },
    },
    withContext(async (ctx, args) =>
      jsonResult(
        await ctx.http.request('GET', '/v1/centers', {
          query: {
            expand: args.include_working_hours ? ['working_hours'] : undefined,
            page: args.page,
            size: args.size,
          },
        })
      )
    )
  );

  server.registerTool(
    'zenoti-services-list',
    {
      title: 'List services',
      description:
        'List services offered by a center, paginated (size max 100). Returns compact rows ' +
        '(id, code, name, duration, price) by default; set verbose for full objects.',
      inputSchema: {
        center_id: z.string().optional().describe('Defaults to ZENOTI_CENTER_ID'),
        page: z.number().int().min(1).optional(),
        size: z.number().int().min(1).max(100).optional(),
        verbose: z.boolean().optional().describe('Return full raw service objects.'),
      },
      annotations: { readOnlyHint: true, openWorldHint: true },
    },
    withContext(async (ctx, args) => {
      const centerId = resolveCenterId(ctx, args.center_id);
      const data = await ctx.http.request<Record<string, unknown>>(
        'GET',
        apiPath`/v1/Centers/${centerId}/services`,
        { query: { page: args.page ?? 1, size: args.size ?? 100 } }
      );
      if (args.verbose) return jsonResult(data);
      const services = data?.services;
      if (!Array.isArray(services)) return jsonResult(data);
      return jsonResult({ ...data, services: services.map(compactService) });
    })
  );

  server.registerTool(
    'zenoti-services-get',
    {
      title: 'Get service details',
      description: 'Full details of one service at a center (pricing, duration, add-ons).',
      inputSchema: {
        service_id: z.string().describe('Service GUID'),
        center_id: z.string().optional().describe('Defaults to ZENOTI_CENTER_ID'),
      },
      annotations: { readOnlyHint: true, openWorldHint: true },
    },
    withContext(async (ctx, args) => {
      const centerId = resolveCenterId(ctx, args.center_id);
      return jsonResult(
        await ctx.http.request('GET', apiPath`/v1/Centers/${centerId}/services/${args.service_id}`)
      );
    })
  );

  server.registerTool(
    'zenoti-therapists-list',
    {
      title: 'List therapists',
      description:
        'List therapists of a center. Pass service_id to list only therapists qualified to ' +
        'perform that service (including service pricing per therapist).',
      inputSchema: {
        center_id: z.string().optional().describe('Defaults to ZENOTI_CENTER_ID'),
        service_id: z.string().optional().describe('Filter to therapists who can perform this service'),
        page: z.number().int().min(1).optional(),
        size: z.number().int().min(1).max(100).optional(),
      },
      annotations: { readOnlyHint: true, openWorldHint: true },
    },
    withContext(async (ctx, args) => {
      const centerId = resolveCenterId(ctx, args.center_id);
      const path = args.service_id
        ? apiPath`/v1/centers/${centerId}/services/${args.service_id}/therapists`
        : apiPath`/v1/centers/${centerId}/therapists`;
      return jsonResult(
        await ctx.http.request('GET', path, {
          query: { page: args.page, size: args.size },
        })
      );
    })
  );

  server.registerTool(
    'zenoti-employee-schedules',
    {
      title: 'Employee schedules',
      description:
        'Work schedules of center employees for a date range — who is on shift when. Use this ' +
        '(not zenoti-therapists-list, which has no date filter) to check staffing for a day.',
      inputSchema: {
        center_id: z.string().optional().describe('Defaults to ZENOTI_CENTER_ID'),
        start_date: z.string().describe('YYYY-MM-DD'),
        end_date: z.string().optional().describe('YYYY-MM-DD. Defaults to start_date.'),
        employee_id: z.string().optional().describe('Limit to one employee'),
        job_id: z.string().optional().describe('Limit to one job/role'),
        schedule_status: z.string().optional().describe('Filter by schedule status'),
        consider_schedule_time: z.boolean().optional(),
      },
      annotations: { readOnlyHint: true, openWorldHint: true },
    },
    withContext(async (ctx, args) => {
      const centerId = resolveCenterId(ctx, args.center_id);
      return jsonResult(
        await ctx.http.request('GET', apiPath`/v1/centers/${centerId}/employee_schedules`, {
          query: {
            start_date: args.start_date,
            end_date: args.end_date ?? args.start_date,
            employee_id: args.employee_id,
            job_id: args.job_id,
            schedule_status: args.schedule_status,
            consider_schedule_time: args.consider_schedule_time,
          },
        })
      );
    })
  );
}

function compactService(raw: unknown): Record<string, unknown> {
  if (!raw || typeof raw !== 'object') return { raw };
  const service = raw as Record<string, unknown>;
  const priceInfo = service.price_info as Record<string, unknown> | undefined;
  const pick = {
    id: service.id,
    code: service.code,
    name: service.name,
    duration: service.duration,
    recovery_time: service.recovery_time,
    price: priceInfo?.sale_price ?? priceInfo?.price ?? service.price,
    currency_id: priceInfo?.currency_id,
    category: pluckName(service.category ?? service.category_name),
    is_addon: service.is_addon,
  };
  const defined = Object.fromEntries(
    Object.entries(pick).filter(([, v]) => v !== undefined)
  );
  return Object.keys(defined).length >= 2 ? defined : service;
}

function pluckName(value: unknown): unknown {
  if (value && typeof value === 'object' && 'name' in (value as Record<string, unknown>)) {
    return (value as Record<string, unknown>).name;
  }
  return value;
}
