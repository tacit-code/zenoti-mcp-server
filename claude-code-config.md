# Claude Code MCP Configuration for Zenoti

## Quick Setup

Add this to your Claude Code MCP configuration. You can configure it in one of three places:

### Option 1: Global User Config (Recommended)
**Location:** `/home/james/.claude.json`

This makes the Zenoti MCP available in ALL your projects.

### Option 2: Project Config
**Location:** `/mnt/d/projects/fal/.mcp.json`

This makes it available only in the fal project.

### Option 3: Use Claude Code UI
1. In Claude Code, type: `/mcp add`
2. Select "Add MCP Server"
3. Enter the configuration below

## Configuration to Add

```json
"zenoti": {
  "command": "node",
  "args": [
    "/mnt/d/git-org/tacit-code/zenoti-mcp-server/dist/index.js"
  ],
  "env": {
    "ZENOTI_API_KEY": "your_actual_api_key_here",
    "ZENOTI_API_URL": "https://api.zenoti.com",
    "ZENOTI_CENTER_ID": "ccb3c0a1-a06f-4809-99ed-e1c67134f407",
    "ZENOTI_ORG_ID": "19cda673-38f7-4834-82cc-17a749990af0"
  }
}
```

## Important Notes

1. **Replace API Key**: Change `your_actual_api_key_here` to your actual Zenoti API key
2. **WSL Path**: The path `/mnt/d/git-org/tacit-code/zenoti-mcp-server/dist/index.js` is the WSL format for `D:\git-org\tacit-code\zenoti-mcp-server\dist\index.js`
3. **Restart Required**: After adding the configuration, restart Claude Code or reload the MCP servers

## Verification Steps

1. After configuration, type `/mcp list` in Claude Code
2. You should see `zenoti` in the list of available servers
3. Type `/mcp status zenoti` to check if it's running
4. Test with a simple command like asking Claude to list Zenoti services

## Available Tools

Once configured, you can ask Claude to:
- Book appointments with Zenoti
- Search for guests
- List services
- Check appointment availability
- Manage invoices
- And 23 more operations!

## Troubleshooting

If the server doesn't start:
1. Check the .env file exists at `/mnt/d/git-org/tacit-code/zenoti-mcp-server/.env`
2. Verify the API key is correct
3. Check the build exists: `ls /mnt/d/git-org/tacit-code/zenoti-mcp-server/dist/index.js`
4. View logs with `/mcp logs zenoti`

## Manual Addition Example

If you prefer to manually edit the .claude.json file:

```json
{
  "globalSettings": {
    // ... other settings ...
    "tools": {
      // ... other tools ...
      "mcpServers": {
        "context7": {
          // ... existing servers ...
        },
        "zenoti": {
          "command": "node",
          "args": [
            "/mnt/d/git-org/tacit-code/zenoti-mcp-server/dist/index.js"
          ],
          "env": {
            "ZENOTI_API_KEY": "your_actual_api_key_here",
            "ZENOTI_API_URL": "https://api.zenoti.com",
            "ZENOTI_CENTER_ID": "ccb3c0a1-a06f-4809-99ed-e1c67134f407",
            "ZENOTI_ORG_ID": "19cda673-38f7-4834-82cc-17a749990af0"
          }
        }
        // ... other servers ...
      }
    }
  }
}
```