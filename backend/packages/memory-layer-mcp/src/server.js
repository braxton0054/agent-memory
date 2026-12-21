import readline from "node:readline";
import { ToolError } from "./client.js";
import {
  INSTRUCTIONS,
  SERVER_NAME,
  SERVER_VERSION,
  SUPPORTED_PROTOCOLS,
} from "./constants.js";
import { TOOLS, createToolHandlers } from "./tools.js";

function log(message) {
  process.stderr.write(`[memory-mcp] ${message}\n`);
}

function textResult(payload, isError = false) {
  const text =
    typeof payload === "string" ? payload : JSON.stringify(payload);
  return { content: [{ type: "text", text }], isError };
}

/**
 * Build a JSON-RPC request handler bound to an API client.
 * Exported so protocol behavior can be unit-tested without stdio.
 */
export function createRequestHandler(client) {
  const handlers = createToolHandlers(client);

  return async function handleRequest(message) {
    const method = message.method;
    const msgId = message.id;
    const params =
      message.params && typeof message.params === "object" && !Array.isArray(message.params)
        ? message.params
        : {};

    if (msgId === undefined || msgId === null) {
      // Notification (e.g. notifications/initialized): no response.
      return null;
    }

    const ok = (result) => ({ jsonrpc: "2.0", id: msgId, result });
    const fail = (code, text) => ({
      jsonrpc: "2.0",
      id: msgId,
      error: { code, message: text },
    });

    if (method === "initialize") {
      const requested = params.protocolVersion;
      const version = SUPPORTED_PROTOCOLS.includes(requested)
        ? requested
        : SUPPORTED_PROTOCOLS[SUPPORTED_PROTOCOLS.length - 1];
      return ok({
        protocolVersion: version,
        capabilities: { tools: { listChanged: false } },
        serverInfo: { name: SERVER_NAME, version: SERVER_VERSION },
        instructions: INSTRUCTIONS,
      });
    }
    if (method === "ping") return ok({});
    if (method === "tools/list") return ok({ tools: TOOLS });
    if (method === "tools/call") {
      const name = params.name;
      let args = params.arguments;
      if (args === undefined || args === null) args = {};
      if (typeof args !== "object" || Array.isArray(args)) {
        return ok(textResult({ error: "arguments must be an object" }, true));
      }
      const handler = Object.prototype.hasOwnProperty.call(handlers, String(name))
        ? handlers[String(name)]
        : null;
      if (!handler) {
        return ok(textResult({ error: `Unknown tool: ${name}` }, true));
      }
      try {
        const data = await handler(args);
        return ok(textResult(data));
      } catch (err) {
        if (err instanceof ToolError) {
          const payload = { error: err.message, status: err.status };
          if (err.details) payload.details = err.details;
          return ok(textResult(payload, true));
        }
        log(`tool ${name} crashed: ${err?.stack || err}`);
        return ok(
          textResult({ error: `Internal MCP bridge error: ${err?.message || err}` }, true),
        );
      }
    }
    if (method === "resources/list" || method === "prompts/list") {
      return fail(-32601, `Method not supported: ${method}`);
    }
    return fail(-32601, `Method not found: ${method}`);
  };
}

/** Run the MCP server over stdio until stdin closes. */
export async function runStdioServer(client) {
  const handleRequest = createRequestHandler(client);
  if (!client.hasKey) {
    log("WARNING: MEMORY_API_KEY is empty; tool calls will fail with 503");
  }
  log(`ready (api=${client.apiUrl})`);
  const rl = readline.createInterface({ input: process.stdin, crlfDelay: Infinity });

  const send = (message) => {
    process.stdout.write(JSON.stringify(message) + "\n");
  };

  for await (const rawLine of rl) {
    const line = rawLine.trim();
    if (!line) continue;
    let message;
    try {
      message = JSON.parse(line);
    } catch {
      log(`ignoring invalid JSON line: ${line.slice(0, 200)}`);
      continue;
    }
    if (Array.isArray(message)) {
      for (const item of message) {
        if (!item || typeof item !== "object" || Array.isArray(item)) continue;
        const response = await handleRequest(item);
        if (response) send(response);
      }
    } else if (message && typeof message === "object") {
      const response = await handleRequest(message);
      if (response) send(response);
    }
  }
}
