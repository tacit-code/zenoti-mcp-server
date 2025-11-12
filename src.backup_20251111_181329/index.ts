#!/usr/bin/env node
/**
 * Zenoti MCP Server
 * Provides intelligent access to Zenoti spa/wellness management API
 */

import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import {
  CallToolRequestSchema,
  ErrorCode,
  ListToolsRequestSchema,
  McpError,
} from '@modelcontextprotocol/sdk/types.js';
import dotenv from 'dotenv';

// Tool implementations
import { bookingTools } from './tools/booking.js';
import { guestTools } from './tools/guests.js';
import { appointmentTools } from './tools/appointments.js';
import { invoiceTools } from './tools/invoices.js';

// Load environment variables
dotenv.config();

// Validate required environment variables
const requiredEnvVars = ['ZENOTI_API_KEY', 'ZENOTI_API_URL', 'ZENOTI_CENTER_ID'];
for (const envVar of requiredEnvVars) {
  if (!process.env[envVar]) {
    console.error(`Error: Missing required environment variable: ${envVar}`);
    console.error('Please copy .env.example to .env and configure your Zenoti API credentials');
    process.exit(1);
  }
}

// Initialize MCP server
const server = new Server(
  {
    name: process.env.MCP_SERVER_NAME || 'zenoti-mcp',
    version: process.env.MCP_SERVER_VERSION || '1.0.0',
  },
  {
    capabilities: {
      tools: {},
    },
  }
);

// Combine all tools
const allTools = [
  ...bookingTools,
  ...guestTools,
  ...appointmentTools,
  ...invoiceTools,
];

// Handle list tools request
server.setRequestHandler(ListToolsRequestSchema, async () => {
  return {
    tools: allTools.map(tool => ({
      name: tool.name,
      description: tool.description,
      inputSchema: tool.inputSchema,
    })),
  };
});

// Handle tool execution
server.setRequestHandler(CallToolRequestSchema, async (request: any) => {
  const { name, arguments: args } = request.params;

  // Find the requested tool
  const tool = allTools.find(t => t.name === name);
  if (!tool) {
    throw new McpError(
      ErrorCode.MethodNotFound,
      `Tool not found: ${name}. Available tools: ${allTools.map(t => t.name).join(', ')}`
    );
  }

  try {
    // Validate input against schema
    if (tool.inputSchema) {
      const validation = validateToolInput(args, tool.inputSchema);
      if (!validation.valid) {
        throw new McpError(
          ErrorCode.InvalidParams,
          `Invalid parameters for ${name}: ${validation.errors.join(', ')}`
        );
      }
    }

    // Execute the tool
    const result = await tool.handler(args);

    // Format the response
    return {
      content: [
        {
          type: 'text',
          text: typeof result === 'string' ? result : JSON.stringify(result, null, 2),
        },
      ],
    };
  } catch (error) {
    // Handle errors with actionable messages
    if (error instanceof McpError) {
      throw error;
    }

    const errorMessage = error instanceof Error ? error.message : 'Unknown error occurred';
    const suggestion = getSuggestionForError(errorMessage);

    throw new McpError(
      ErrorCode.InternalError,
      `Tool execution failed: ${errorMessage}${suggestion ? `. ${suggestion}` : ''}`
    );
  }
});

// Input validation helper
function validateToolInput(input: any, schema: any): { valid: boolean; errors: string[] } {
  const errors: string[] = [];

  if (schema.type !== 'object' || !schema.properties) {
    return { valid: true, errors: [] };
  }

  // Check required fields
  if (schema.required && Array.isArray(schema.required)) {
    for (const field of schema.required) {
      if (!(field in input)) {
        errors.push(`Missing required field: ${field}`);
      }
    }
  }

  // Validate field types
  for (const [field, fieldSchema] of Object.entries(schema.properties as Record<string, any>)) {
    if (field in input) {
      const value = input[field];
      const expectedType = fieldSchema.type;

      if (expectedType === 'string' && typeof value !== 'string') {
        errors.push(`Field ${field} must be a string`);
      } else if (expectedType === 'number' && typeof value !== 'number') {
        errors.push(`Field ${field} must be a number`);
      } else if (expectedType === 'boolean' && typeof value !== 'boolean') {
        errors.push(`Field ${field} must be a boolean`);
      } else if (expectedType === 'array' && !Array.isArray(value)) {
        errors.push(`Field ${field} must be an array`);
      }

      // Validate enum values
      if (fieldSchema.enum && !fieldSchema.enum.includes(value)) {
        errors.push(`Field ${field} must be one of: ${fieldSchema.enum.join(', ')}`);
      }

      // Validate date format
      if (fieldSchema.format === 'date' && typeof value === 'string') {
        const dateRegex = /^\d{4}-\d{2}-\d{2}$/;
        if (!dateRegex.test(value)) {
          errors.push(`Field ${field} must be in YYYY-MM-DD format`);
        }
      }

      // Validate time format
      if (fieldSchema.format === 'time' && typeof value === 'string') {
        const timeRegex = /^\d{2}:\d{2}$/;
        if (!timeRegex.test(value)) {
          errors.push(`Field ${field} must be in HH:MM format`);
        }
      }
    }
  }

  return {
    valid: errors.length === 0,
    errors,
  };
}

// Provide actionable error suggestions
function getSuggestionForError(error: string): string | null {
  const suggestions: Record<string, string> = {
    '401': 'Check your API key is valid and not expired',
    '403': 'Verify your app has the necessary permissions in Zenoti',
    '404': 'Check the resource ID and center ID are correct',
    '429': 'Rate limit exceeded. Wait a moment before retrying',
    '500': 'Zenoti server error. Try again in a few moments',
    'ECONNREFUSED': 'Cannot connect to Zenoti API. Check your network connection',
    'ETIMEDOUT': 'Request timed out. The Zenoti API may be slow or unavailable',
    'no available slots': 'Try a different date or remove therapist preference',
    'guest not found': 'Try searching with partial name or email',
    'service not found': 'Verify the service ID or try searching by name',
    'invalid date': 'Use YYYY-MM-DD format for dates',
    'invalid time': 'Use HH:MM format for times (24-hour)',
  };

  const lowerError = error.toLowerCase();
  for (const [key, suggestion] of Object.entries(suggestions)) {
    if (lowerError.includes(key)) {
      return suggestion;
    }
  }

  return null;
}

// Start the server
async function main() {
  const transport = new StdioServerTransport();
  await server.connect(transport);

  console.error('Zenoti MCP Server started successfully');
  console.error(`Connected to: ${process.env.ZENOTI_API_URL}`);
  console.error(`Center ID: ${process.env.ZENOTI_CENTER_ID}`);
  console.error(`Available tools: ${allTools.length}`);
}

main().catch((error) => {
  console.error('Fatal error starting server:', error);
  process.exit(1);
});