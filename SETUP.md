# Quick Setup

## 1. Get Zenoti API credentials

1. Log into Zenoti Admin
2. Go to **Admin → Setup → Apps** (organization level)
3. Create a **backend app** and grant it the module permissions you need
   (guests, appointments, bookings, invoices — avoid blanket global permissions)
4. Copy the API key

## 2. Find your center GUID

Either ask your Zenoti admin, or configure only `ZENOTI_API_KEY` first and call
the `zenoti-centers-list` tool — it returns every center with its GUID.

## 3. Configure your MCP client

Claude Desktop (`claude_desktop_config.json`) or Claude Code (`.mcp.json` /
`~/.claude.json`):

```json
{
  "mcpServers": {
    "zenoti": {
      "command": "npx",
      "args": ["-y", "zenoti-mcp-server"],
      "env": {
        "ZENOTI_API_KEY": "your_api_key",
        "ZENOTI_CENTER_ID": "your_center_guid"
      }
    }
  }
}
```

Running from a local clone instead: build with `npm run build` and point
`command`/`args` at `node /path/to/zenoti-mcp-server/dist/index.js`.

## 4. Verify

Restart your MCP client and ask it to "list Zenoti centers". If credentials are
wrong, tools return a specific configuration error explaining what to fix.

See [README.md](README.md) for the full tool catalog and Zenoti API caveats.
