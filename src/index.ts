#!/usr/bin/env node
import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import {
  CallToolRequestSchema,
  ListToolsRequestSchema,
  Tool,
} from "@modelcontextprotocol/sdk/types.js";
import axios, { AxiosInstance } from "axios";

class ZenotiMCPServer {
  private server: Server;
  private axiosInstance: AxiosInstance;
  private config: any;

  constructor() {
    this.config = {
      apiKey: process.env.ZENOTI_API_KEY || "",
      baseUrl: process.env.ZENOTI_BASE_URL || "https://api.zenoti.com/v1",
      centerId: process.env.ZENOTI_CENTER_ID,
    };

    this.axiosInstance = axios.create({
      baseURL: this.config.baseUrl,
      headers: {
        "Authorization": `apikey ${this.config.apiKey}`,
        "Content-Type": "application/json",
      },
      timeout: 30000,
    });

    this.server = new Server(
      { name: "zenoti-mcp-server", version: "1.0.1" },
      { capabilities: { tools: {} } }
    );

    this.setupHandlers();
  }

  private setupHandlers(): void {
    this.server.setRequestHandler(ListToolsRequestSchema, async () => ({
      tools: this.getTools(),
    }));

    this.server.setRequestHandler(CallToolRequestSchema, async (request) => {
      const { name, arguments: args } = request.params;
      return this.executeTool(name, args);
    });
  }

  private getTools(): Tool[] {
    return [
      {
        name: "zenoti-appointments-list",
        description: "List appointments for a center with filtering options",
        inputSchema: {
          type: "object",
          properties: {
            center_id: { type: "string" },
            date: { type: "string" },
            status: { type: "string", enum: ["New", "Confirmed", "CheckedIn", "Completed", "NoShow", "Cancelled"] },
            guest_id: { type: "string" },
            therapist_id: { type: "string" },
            page: { type: "integer" },
            size: { type: "integer" }
          },
          required: ["center_id", "date"]
        }
      },
      {
        name: "zenoti-appointments-get",
        description: "Get detailed appointment information",
        inputSchema: {
          type: "object",
          properties: {
            appointment_id: { type: "string" }
          },
          required: ["appointment_id"]
        }
      },
      {
        name: "zenoti-appointments-checkin",
        description: "Check in an appointment",
        inputSchema: {
          type: "object",
          properties: {
            appointment_id: { type: "string" }
          },
          required: ["appointment_id"]
        }
      },
      {
        name: "zenoti-appointments-noshow",
        description: "Mark appointment as no-show",
        inputSchema: {
          type: "object",
          properties: {
            appointment_id: { type: "string" }
          },
          required: ["appointment_id"]
        }
      },
      {
        name: "zenoti-appointments-progress",
        description: "Update appointment progress status",
        inputSchema: {
          type: "object",
          properties: {
            appointment_id: { type: "string" },
            status: { type: "string", enum: ["Start", "FinishService", "Finish"] },
            service_id: { type: "string" }
          },
          required: ["appointment_id", "status"]
        }
      },
      {
        name: "zenoti-guests-create",
        description: "Create a new guest",
        inputSchema: {
          type: "object",
          properties: {
            center_id: { type: "string" },
            first_name: { type: "string" },
            last_name: { type: "string" },
            mobile_country_code: { type: "integer" },
            mobile_number: { type: "string" },
            email: { type: "string" },
            gender: { type: "string", enum: ["Male", "Female", "Other", "PreferNotToSay"] }
          },
          required: ["center_id", "first_name", "last_name"]
        }
      },
      {
        name: "zenoti-guests-search",
        description: "Search for guests",
        inputSchema: {
          type: "object",
          properties: {
            center_id: { type: "string" },
            search_type: { type: "string", enum: ["email", "phone", "name", "id"] },
            search_value: { type: "string" },
            page: { type: "integer" },
            size: { type: "integer" }
          },
          required: ["center_id", "search_type", "search_value"]
        }
      },
      {
        name: "zenoti-guests-get",
        description: "Get guest details",
        inputSchema: {
          type: "object",
          properties: {
            guest_id: { type: "string" }
          },
          required: ["guest_id"]
        }
      },
      {
        name: "zenoti-guests-update",
        description: "Update guest information",
        inputSchema: {
          type: "object",
          properties: {
            guest_id: { type: "string" },
            first_name: { type: "string" },
            last_name: { type: "string" },
            email: { type: "string" },
            mobile_country_code: { type: "integer" },
            mobile_number: { type: "string" },
            gender: { type: "string", enum: ["Male", "Female", "Other", "PreferNotToSay"] }
          },
          required: ["guest_id"]
        }
      },
      {
        name: "zenoti-forms-list",
        description: "List forms for an appointment",
        inputSchema: {
          type: "object",
          properties: {
            appointment_id: { type: "string" }
          },
          required: ["appointment_id"]
        }
      },
      {
        name: "zenoti-forms-get",
        description: "Get form data",
        inputSchema: {
          type: "object",
          properties: {
            form_id: { type: "string" }
          },
          required: ["form_id"]
        }
      },
      {
        name: "zenoti-feedback-submit",
        description: "Submit feedback",
        inputSchema: {
          type: "object",
          properties: {
            appointment_id: { type: "string" },
            rating: { type: "integer" },
            feedback: { type: "string" },
            nps_score: { type: "integer" }
          },
          required: ["appointment_id", "rating", "feedback"]
        }
      },
      {
        name: "zenoti-invoices-get",
        description: "Get invoice details",
        inputSchema: {
          type: "object",
          properties: {
            invoice_id: { type: "string" }
          },
          required: ["invoice_id"]
        }
      },
      {
        name: "zenoti-invoices-confirm",
        description: "Confirm an invoice",
        inputSchema: {
          type: "object",
          properties: {
            invoice_id: { type: "string" }
          },
          required: ["invoice_id"]
        }
      },
      {
        name: "zenoti-invoices-close",
        description: "Close invoice with payment",
        inputSchema: {
          type: "object",
          properties: {
            invoice_id: { type: "string" },
            payment_amount: { type: "number" },
            payment_type: { type: "string", enum: ["Cash", "Card", "Check", "Custom"] },
            payment_notes: { type: "string" }
          },
          required: ["invoice_id", "payment_amount", "payment_type"]
        }
      },
      {
        name: "zenoti-services-list",
        description: "List services",
        inputSchema: {
          type: "object",
          properties: {
            center_id: { type: "string" },
            category_id: { type: "string" }
          },
          required: ["center_id"]
        }
      },
      {
        name: "zenoti-services-get",
        description: "Get service details",
        inputSchema: {
          type: "object",
          properties: {
            service_id: { type: "string" },
            center_id: { type: "string" }
          },
          required: ["service_id", "center_id"]
        }
      },
      {
        name: "zenoti-therapists-list",
        description: "List therapists",
        inputSchema: {
          type: "object",
          properties: {
            center_id: { type: "string" },
            service_id: { type: "string" },
            date: { type: "string" }
          },
          required: ["center_id"]
        }
      },
      {
        name: "zenoti-availability-slots",
        description: "Get available slots",
        inputSchema: {
          type: "object",
          properties: {
            center_id: { type: "string" },
            date: { type: "string" },
            service_id: { type: "string" },
            therapist_id: { type: "string" }
          },
          required: ["center_id", "date", "service_id"]
        }
      },
      {
        name: "zenoti-booking-reserve",
        description: "Reserve a slot",
        inputSchema: {
          type: "object",
          properties: {
            center_id: { type: "string" },
            slot_time: { type: "string" },
            service_id: { type: "string" },
            therapist_id: { type: "string" },
            guest_id: { type: "string" }
          },
          required: ["center_id", "slot_time", "service_id", "therapist_id", "guest_id"]
        }
      },
      {
        name: "zenoti-booking-confirm",
        description: "Confirm booking",
        inputSchema: {
          type: "object",
          properties: {
            reservation_id: { type: "string" },
            notes: { type: "string" }
          },
          required: ["reservation_id"]
        }
      },
      {
        name: "zenoti-centers-list",
        description: "List centers",
        inputSchema: {
          type: "object",
          properties: {
            page: { type: "integer" },
            size: { type: "integer" }
          }
        }
      },
      {
        name: "zenoti-webhooks-subscribe",
        description: "Subscribe to webhooks",
        inputSchema: {
          type: "object",
          properties: {
            event_type: { type: "string", enum: ["Invoice.Closed", "Guest.Created", "Guest.Updated", "AppointmentGroup.StatusChanged"] },
            callback_url: { type: "string" }
          },
          required: ["event_type", "callback_url"]
        }
      }
    ];
  }

  private async executeTool(name: string, args: any): Promise<any> {
    try {
      // Transform flattened params back to nested for API calls
      if (args.mobile_country_code && args.mobile_number) {
        args.mobile_phone = {
          country_code: args.mobile_country_code,
          number: args.mobile_number
        };
        delete args.mobile_country_code;
        delete args.mobile_number;
      }
      
      if (args.payment_amount !== undefined) {
        args.payment = {
          amount: args.payment_amount,
          type: args.payment_type,
          notes: args.payment_notes
        };
        delete args.payment_amount;
        delete args.payment_type;
        delete args.payment_notes;
      }

      // Your existing API call logic here
      const response = await this.makeApiCall(name, args);
      
      return {
        content: [{
          type: "text",
          text: JSON.stringify(response.data, null, 2)
        }]
      };
    } catch (error: any) {
      return {
        content: [{
          type: "text",
          text: `Error: ${error.message}\n${error.response?.data ? JSON.stringify(error.response.data, null, 2) : ""}`
        }]
      };
    }
  }

  private async makeApiCall(toolName: string, args: any): Promise<any> {
    // Route to appropriate API endpoint based on tool name
    const [_, category, action] = toolName.split("-");
    
    // Add your existing API routing logic here
    // This is a simplified example:
    switch (`${category}-${action}`) {
      case "appointments-list":
        return this.axiosInstance.get("/appointments", { params: args });
      case "appointments-get":
        return this.axiosInstance.get(`/appointments/${args.appointment_id}`);
      // Add all other endpoints...
      default:
        throw new Error(`Unknown tool: ${toolName}`);
    }
  }

  async run(): Promise<void> {
    const transport = new StdioServerTransport();
    await this.server.connect(transport);
    console.error("Zenoti MCP Server v1.0.1 running (fixed schemas)");
  }
}

new ZenotiMCPServer().run().catch(console.error);
