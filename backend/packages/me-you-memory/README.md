# Me-You Memory

`me-you-memory` is an OpenCode plugin that wires the **Universal AI Memory Layer** into OpenCode automatically. It registers a local MCP server named `memory` using [`memory-layer-mcp`](https://www.npmjs.com/package/memory-layer-mcp), so agents get 33 tools for shared memory, files, Q&A, heartbeat notifications, TinyFish web search, TinyBrowser browser sessions and Composio app actions.

## Install

```bash
opencode plugin add me-you-memory
```

or add it to `~/.config/opencode/opencode.jsonc`:

```jsonc
{
  "$schema": "https://opencode.ai/config.json",
  "plugins": ["me-you-memory"]
}
```

The plugin needs an agent API key (`ak_...`). Create one with the frontend/admin token and store it outside the config:

```bash
curl -X POST "$BASE/api-keys" \
  -H "Authorization: Bearer $FRONTEND_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"name":"opencode","description":"OpenCode memory agent"}'

mkdir -p ~/.config/opencode
printf '%s' "$AGENT_API_KEY" > ~/.config/opencode/.memory-api-key
chmod 600 ~/.config/opencode/.memory-api-key
```

By default the plugin reads that file. You can also set `MEMORY_API_KEY` in OpenCode's environment.

## Verify

```bash
opencode plugin list
opencode mcp list
```

`opencode mcp list` should show:

```text
✓ memory   connected
```

Then ask the agent to call `memory_search`, `memory_add`, `memory_heartbeat` or `memory_composio_status` (Code Mode: `tools.memory.search`, etc.).

## Options

Use the object form to override defaults:

```jsonc
{
  "plugins": [
    {
      "package": "me-you-memory",
      "options": {
        "apiUrl": "https://kmslwsdgndwdeknwjnuo.supabase.co/functions/v1/api",
        "apiKeyFile": "~/.config/opencode/.memory-api-key",
        "serverName": "memory",
        "timeout": 180
      }
    }
  ]
}
```

| Option | Default | Description |
| --- | --- | --- |
| `apiUrl` | deployed function URL | Memory API base URL. |
| `apiKey` | — | Agent key, or `file:~/path` / `{file:~/path}`. Prefer `apiKeyFile`. |
| `apiKeyFile` | `~/.config/opencode/.memory-api-key` | File containing the agent key. |
| `serverName` | `memory` | MCP server name (tool prefix). |
| `timeout` | `180` | Per-request API timeout in seconds. |
| `mcpBin` | resolved from `memory-layer-mcp` | Override path to the MCP entrypoint. |
| `nodePath` | `node` | Node executable used to run the MCP server. |
| `cwd` | current OpenCode project directory | Working directory for the MCP process (relative `file_path` uploads). |
| `protocol` | `legacy` | MCP protocol mode: `legacy`, `auto`, `2026-07-28`. |
| `disabled` | `false` | Register the server but keep it disabled. |

The key is passed to the MCP server through its environment, never written into OpenCode config.

## What it does

1. Resolves `memory-layer-mcp` from its dependency (falls back to `npx -y memory-layer-mcp`).
2. Reads the agent key from the configured file/env.
3. Adds/updates the `memory` server through OpenCode's MCP transform, preserving other MCP servers.
4. Disposes the registration when the plugin unloads.

The MCP server itself advertises usage instructions (search before asking, store reusable facts, heartbeat at session start, check Composio connections before app actions).

## License

MIT
