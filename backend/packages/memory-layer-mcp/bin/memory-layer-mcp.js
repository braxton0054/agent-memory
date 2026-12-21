#!/usr/bin/env node
import { createClient } from "../src/client.js";
import { DEFAULT_API_URL, DEFAULT_TIMEOUT_SECONDS, SERVER_VERSION } from "../src/constants.js";
import { runStdioServer } from "../src/server.js";

const args = process.argv.slice(2);
if (args.includes("--help") || args.includes("-h")) {
  process.stdout.write(`memory-layer-mcp ${SERVER_VERSION}

Stdio MCP server for the Universal AI Memory Layer.
Exposes 33 tools: memory search/add/get/update/delete, files, Q&A, heartbeat,
TinyFish web search, TinyBrowser browser sessions and Composio app integrations.

Environment:
  MEMORY_API_URL      API base URL (default: ${DEFAULT_API_URL})
  MEMORY_API_KEY      agent API key (ak_...); never an admin key
  MEMORY_API_TIMEOUT  per-request timeout in seconds (default: ${DEFAULT_TIMEOUT_SECONDS})

Usage:
  MEMORY_API_KEY=ak_... memory-layer-mcp

Configure this command in any MCP client (OpenCode, Claude Desktop, ...).
`);
  process.exit(0);
}
if (args.includes("--version") || args.includes("-v")) {
  process.stdout.write(`${SERVER_VERSION}\n`);
  process.exit(0);
}
const unknown = args.filter((arg) => arg !== "--");
if (unknown.length) {
  process.stderr.write(`Unknown argument: ${unknown[0]} (try --help)\n`);
  process.exit(2);
}

const client = createClient();
runStdioServer(client).catch((err) => {
  process.stderr.write(`[memory-mcp] fatal: ${err?.stack || err}\n`);
  process.exit(1);
});
