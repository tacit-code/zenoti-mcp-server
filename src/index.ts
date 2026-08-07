#!/usr/bin/env node
/**
 * Zenoti MCP Server — stdio entrypoint.
 *
 * Exposes Zenoti spa/wellness management APIs (appointments, guests, service
 * booking, invoices, catalog, forms) as MCP tools. Configuration comes from
 * environment variables (see .env.example); credentials are validated lazily
 * per tool call so a misconfigured client gets a readable error instead of a
 * crash loop.
 */

import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { loadConfig } from './config.js';
import { registerAppointmentTools } from './tools/appointments.js';
import { registerBookingTools } from './tools/booking.js';
import { registerCatalogTools } from './tools/catalog.js';
import { registerFormTools } from './tools/forms.js';
import { registerGuestTools } from './tools/guests.js';
import { registerInvoiceTools } from './tools/invoices.js';
import { registerReportTools } from './tools/reports.js';

export const SERVER_VERSION = '1.1.0';

export function createServer(): McpServer {
  const server = new McpServer({
    name: 'zenoti-mcp-server',
    version: SERVER_VERSION,
  });
  registerCatalogTools(server);
  registerGuestTools(server);
  registerAppointmentTools(server);
  registerBookingTools(server);
  registerInvoiceTools(server);
  registerFormTools(server);
  registerReportTools(server);
  return server;
}

async function main(): Promise<void> {
  const server = createServer();
  const transport = new StdioServerTransport();
  await server.connect(transport);

  // stderr only — stdout is the MCP protocol channel.
  console.error(`Zenoti MCP Server v${SERVER_VERSION} running on stdio`);
  const config = loadConfig();
  if (typeof config === 'string') {
    console.error(`Warning: ${config}`);
    console.error('Tools will return a configuration error until this is fixed.');
  } else {
    console.error(
      `Zenoti API: ${config.apiUrl}` +
        (config.defaultCenterId ? ` (default center ${config.defaultCenterId})` : ' (no default center)')
    );
  }
}

main().catch((error) => {
  console.error('Fatal error starting Zenoti MCP server:', error);
  process.exit(1);
});
