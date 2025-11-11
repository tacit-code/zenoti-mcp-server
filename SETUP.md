# Quick Setup Guide

## Prerequisites
- Node.js 18+ and npm
- Zenoti API credentials
- Claude Desktop (for MCP integration)

## Installation Steps

### 1. Clone the repository
```bash
git clone https://github.com/tacit-code/zenoti-mcp-server.git
cd zenoti-mcp-server
```

### 2. Install dependencies
```bash
npm install
```

### 3. Configure environment
```bash
cp .env.example .env
```

Edit `.env` file with your Zenoti credentials:
```env
ZENOTI_API_KEY=your_api_key_here
ZENOTI_API_URL=https://api.zenoti.com
ZENOTI_CENTER_ID=ccb3c0a1-a06f-4809-99ed-e1c67134f407
ZENOTI_ORG_ID=19cda673-38f7-4834-82cc-17a749990af0
```

### 4. Build the server
```bash
npm run build
```

### 5. Test the server
```bash
# List available tools
npm test

# Test specific scenario
npm test bookService

# Test with live server
npm test --server
```

## Claude Desktop Integration

### Windows
1. Open `%APPDATA%\Claude\claude_desktop_config.json`
2. Add the zenoti server configuration:

```json
{
  "mcpServers": {
    "zenoti": {
      "command": "node",
      "args": ["C:\\path\\to\\zenoti-mcp-server\\dist\\index.js"],
      "env": {
        "ZENOTI_API_KEY": "your_api_key",
        "ZENOTI_API_URL": "https://api.zenoti.com",
        "ZENOTI_CENTER_ID": "your_center_id"
      }
    }
  }
}
```

### macOS/Linux
1. Open `~/.config/claude/claude_desktop_config.json`
2. Add the zenoti server configuration with appropriate paths

## Obtaining Zenoti API Credentials

1. Log into Zenoti Admin portal
2. Navigate to: **Admin > Setup > Apps** (at organization level)
3. Click "Create New App"
4. Select "Backend App" type
5. Assign necessary module permissions:
   - Appointments: Read, Write
   - Guests: Read, Write
   - Services: Read
   - Invoices: Read, Write
   - Forms: Read, Write
6. Copy the generated API key
7. Note: API keys are valid for 1 year and must be renewed

## Troubleshooting

### API Key Issues (Error 602)
- Verify API key is correct and not expired
- Check app has necessary permissions in Zenoti
- Ensure using correct center_id

### No Available Slots
- Check service is bookable online in Zenoti
- Verify therapist works on requested date
- Try without therapist preference for more options

### Guest Not Found
- Search uses fuzzy matching
- Try partial name or email
- Check guest exists in correct center

## Available Tools (28)

### Booking (4)
- `book_service` - Complete booking workflow
- `list_services` - Get available services
- `get_available_slots` - Check availability
- `cancel_booking` - Cancel appointments

### Guests (5)
- `search_guests` - Find guests
- `create_guest` - Add new guests
- `update_guest` - Modify guest info
- `get_guest_details` - Get full details
- `get_guest_appointments` - View history

### Appointments (7)
- `list_appointments` - Query appointments
- `check_in_appointment` - Mark arrived
- `undo_check_in` - Revert check-in
- `update_appointment_status` - Change status
- `update_appointment_progress` - Track progress
- `get_appointment_details` - Full details
- `reschedule_appointment` - Change time

### Invoices (7)
- `get_invoice` - View invoice
- `close_invoice` - Process payment
- `confirm_invoice` - Mark visited
- `list_invoices` - Query invoices
- `send_invoice_email` - Email receipt
- `submit_feedback` - Guest feedback
- `list_appointment_forms` - Get forms

## Support

- GitHub Issues: [zenoti-mcp-server/issues](https://github.com/tacit-code/zenoti-mcp-server/issues)
- Zenoti API Docs: [docs.zenoti.com](https://docs.zenoti.com)
- MCP Protocol: [modelcontextprotocol.io](https://modelcontextprotocol.io)