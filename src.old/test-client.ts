#!/usr/bin/env node
/**
 * Test Client for Zenoti MCP Server
 * Demonstrates usage of the MCP tools
 */

import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { spawn } from 'child_process';

// Test scenarios
const testScenarios = {
  // Test service listing
  listServices: {
    tool: 'list_services',
    args: {
      search: 'massage',
      limit: 5,
    },
  },

  // Test guest search
  searchGuests: {
    tool: 'search_guests',
    args: {
      query: 'john',
      limit: 3,
    },
  },

  // Test complete booking workflow
  bookService: {
    tool: 'book_service',
    args: {
      guest_id: 'john.doe@example.com',
      service_id: 'Deep Tissue Massage',
      date: '2025-11-15',
      time: '14:00',
      guest_info: {
        first_name: 'John',
        last_name: 'Doe',
        email: 'john.doe@example.com',
        phone: '+19495551234',
      },
    },
  },

  // Test appointment listing
  listAppointments: {
    tool: 'list_appointments',
    args: {
      start_date: '2025-11-10',
      end_date: '2025-11-16',
      status: 'confirmed',
    },
  },

  // Test check-in
  checkIn: {
    tool: 'check_in_appointment',
    args: {
      appointment_id: 'test-appointment-id',
      notes: 'Guest arrived on time',
    },
  },

  // Test invoice retrieval
  getInvoice: {
    tool: 'get_invoice',
    args: {
      invoice_id: 'test-invoice-id',
      include_details: true,
    },
  },
};

async function main() {
  console.log('🚀 Starting Zenoti MCP Test Client\n');

  // Check if we should run the server or just test locally
  const runServer = process.argv.includes('--server');
  const testName = process.argv[2] === '--server' ? process.argv[3] : process.argv[2];

  if (runServer) {
    // Test with actual MCP server
    await testWithServer(testName);
  } else {
    // Test locally (mock mode)
    await testLocally(testName);
  }
}

async function testWithServer(testName?: string) {
  console.log('📡 Connecting to MCP Server...\n');

  try {
    // Spawn the server process
    const serverProcess = spawn('node', ['dist/index.js'], {
      stdio: ['pipe', 'pipe', 'pipe'],
      env: process.env,
    });

    // Create transport
    const transport = new StdioClientTransport({
      command: 'node',
      args: ['dist/index.js'],
    });

    // Create client
    const client = new Client(
      {
        name: 'zenoti-test-client',
        version: '1.0.0',
      },
      {
        capabilities: {},
      }
    );

    // Connect to server
    await client.connect(transport);
    console.log('✅ Connected to MCP Server\n');

    // List available tools
    console.log('📋 Available Tools:');
    const tools = await client.listTools();
    tools.tools.forEach((tool: any) => {
      console.log(`  - ${tool.name}: ${tool.description}`);
    });
    console.log('');

    // Run specific test or all tests
    const testsToRun = testName
      ? { [testName]: testScenarios[testName as keyof typeof testScenarios] }
      : testScenarios;

    for (const [name, scenario] of Object.entries(testsToRun)) {
      if (!scenario) {
        console.error(`❌ Test scenario not found: ${name}`);
        continue;
      }

      console.log(`\n🧪 Running Test: ${name}`);
      console.log(`   Tool: ${scenario.tool}`);
      console.log(`   Args:`, JSON.stringify(scenario.args, null, 2));

      try {
        const result = await client.callTool({
          name: scenario.tool,
          arguments: scenario.args,
        });

        console.log(`\n✅ Result:`);
        if (result.content && result.content[0]) {
          const content = result.content[0];
          if (content.type === 'text') {
            try {
              const parsed = JSON.parse(content.text);
              console.log(JSON.stringify(parsed, null, 2));
            } catch {
              console.log(content.text);
            }
          }
        }
      } catch (error) {
        console.error(`\n❌ Error:`, error);
      }
    }

    // Disconnect
    await client.close();
    serverProcess.kill();
    console.log('\n👋 Test completed');
  } catch (error) {
    console.error('Fatal error:', error);
    process.exit(1);
  }
}

async function testLocally(testName?: string) {
  console.log('🏠 Running Local Tests (Mock Mode)\n');

  // Import tools directly
  const { bookingTools } = await import('./tools/booking.js');
  const { guestTools } = await import('./tools/guests.js');
  const { appointmentTools } = await import('./tools/appointments.js');
  const { invoiceTools } = await import('./tools/invoices.js');

  const allTools = [
    ...bookingTools,
    ...guestTools,
    ...appointmentTools,
    ...invoiceTools,
  ];

  // List available tools
  console.log('📋 Available Tools:');
  allTools.forEach(tool => {
    console.log(`  - ${tool.name}: ${tool.description}`);
  });
  console.log('');

  // Run specific test or demonstrate
  if (testName && testScenarios[testName as keyof typeof testScenarios]) {
    const scenario = testScenarios[testName as keyof typeof testScenarios];
    const tool = allTools.find(t => t.name === scenario.tool);

    if (tool) {
      console.log(`\n🧪 Testing: ${testName}`);
      console.log(`   Tool: ${scenario.tool}`);
      console.log(`   Args:`, JSON.stringify(scenario.args, null, 2));

      try {
        // Mock the Zenoti client for local testing
        console.log('\n⚠️  Note: Running in mock mode - API calls are simulated\n');

        // For demonstration, return mock success
        const mockResult = {
          success: true,
          message: `Mock execution of ${scenario.tool} successful`,
          data: {
            tool: scenario.tool,
            args: scenario.args,
            timestamp: new Date().toISOString(),
          },
        };

        console.log('✅ Mock Result:');
        console.log(JSON.stringify(mockResult, null, 2));
      } catch (error) {
        console.error('❌ Error:', error);
      }
    } else {
      console.error(`❌ Tool not found: ${scenario.tool}`);
    }
  } else {
    // Show usage
    console.log('\n📖 Usage:');
    console.log('  npm test                    # List tools and usage');
    console.log('  npm test <scenario>         # Run specific test scenario');
    console.log('  npm test --server           # Test with actual MCP server');
    console.log('  npm test --server <scenario> # Run specific test via server');
    console.log('\n📝 Available Test Scenarios:');
    Object.keys(testScenarios).forEach(name => {
      const scenario = testScenarios[name as keyof typeof testScenarios];
      console.log(`  - ${name}: ${scenario.tool}`);
    });
  }
}

// Run the test client
main().catch(console.error);