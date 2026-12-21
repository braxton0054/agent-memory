# npm packages

Two packages publish the Universal AI Memory Layer integration for MCP clients and OpenCode:

| Directory | npm package | What it does |
| --- | --- | --- |
| [`memory-layer-mcp`](./memory-layer-mcp) | `memory-layer-mcp` | Zero-dependency Node 18+ stdio MCP server exposing the REST API as 33 tools (`npx -y memory-layer-mcp`). |
| [`me-you-memory`](./me-you-memory) | `me-you-memory` | OpenCode plugin that resolves `memory-layer-mcp`, reads the agent key, and registers the `memory` MCP server via `ctx.mcp.transform`. |

Both packages are versioned `1.0.3` locally (`memory-layer-mcp@1.0.3` is required by the plugin); npm registry currently serves `1.0.0` until you run `npm login` and `./packages/publish.sh`.

## Publish to npm

Log in first (once per machine):

```bash
npm login
npm whoami
```

Publish the MCP server before the plugin:

```bash
cd packages/memory-layer-mcp
npm publish --access public

cd ../me-you-memory
npm publish --access public
```

Or run `./packages/publish.sh` after logging in. Verify:

```bash
npm view memory-layer-mcp version
npm view me-you-memory version
```

## Local verification (without publishing)

```bash
# MCP server unit tests
cd packages/memory-layer-mcp
node --test test/*.test.js

# Pack both tarballs
npm pack --pack-destination /tmp
(cd ../me-you-memory && npm pack --pack-destination /tmp)

# Clean install from tarballs
mkdir -p /tmp/memory-consumer && cd /tmp/memory-consumer
npm init -y
npm install /tmp/memory-layer-mcp-1.0.3.tgz /tmp/me-you-memory-1.0.3.tgz
./node_modules/.bin/memory-layer-mcp --version
```

## Use without npm (local path in OpenCode)

In `~/.config/opencode/opencode.jsonc`:

```jsonc
{
  "plugins": ["/home/brax/Desktop/ai knowlege/packages/me-you-memory"]
}
```

The plugin falls back to the sibling `packages/memory-layer-mcp/bin/memory-layer-mcp.js` when its npm dependency is not installed. Once published, replace that entry with `"me-you-memory"` or run `opencode plugin add me-you-memory`.

Agent key setup (shared by both packages):

```bash
curl -X POST "https://kmslwsdgndwdeknwjnuo.supabase.co/functions/v1/api/api-keys" \
  -H "Authorization: Bearer $FRONTEND_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"name":"opencode","description":"OpenCode MCP bridge agent"}'

mkdir -p ~/.config/opencode
printf '%s' "$AGENT_API_KEY" > ~/.config/opencode/.memory-api-key
chmod 600 ~/.config/opencode/.memory-api-key
```

Verify with `opencode plugin list` and `opencode mcp list` (`✓ memory connected`).
