import assert from "node:assert/strict";
import test from "node:test";
import { createClient } from "../src/client.js";
import { createRequestHandler } from "../src/server.js";
import { createToolHandlers, TOOLS } from "../src/tools.js";

function handler(apiKey = "ak_test") {
  return createRequestHandler(createClient({ apiKey, apiUrl: "http://127.0.0.1:9" }));
}

test("initialize negotiates a supported protocol and advertises tools", async () => {
  const handle = handler();
  const response = await handle({
    jsonrpc: "2.0",
    id: 1,
    method: "initialize",
    params: { protocolVersion: "2025-11-25", capabilities: {}, clientInfo: { name: "t", version: "1" } },
  });
  assert.equal(response.result.protocolVersion, "2025-11-25");
  assert.ok(response.result.capabilities.tools);
  assert.equal(response.result.serverInfo.name, "memory");
  assert.match(response.result.instructions, /memory_search/);
});

test("unknown protocol falls back to the oldest supported version", async () => {
  const handle = handler();
  const response = await handle({
    jsonrpc: "2.0",
    id: 1,
    method: "initialize",
    params: { protocolVersion: "1999-01-01" },
  });
  assert.equal(response.result.protocolVersion, "2024-11-05");
});

test("notifications produce no response", async () => {
  const handle = handler();
  const response = await handle({ jsonrpc: "2.0", method: "notifications/initialized" });
  assert.equal(response, null);
});

test("ping and tools/list work", async () => {
  const handle = handler();
  assert.deepEqual((await handle({ jsonrpc: "2.0", id: 1, method: "ping" })).result, {});
  const listing = await handle({ jsonrpc: "2.0", id: 2, method: "tools/list" });
  assert.equal(listing.result.tools.length, 35);
  assert.equal(listing.result.tools.length, TOOLS.length);
  assert.ok(listing.result.tools.every((tool) => tool.description && tool.inputSchema.type === "object"));
});

test("unknown tools and bad arguments return isError results", async () => {
  const handle = handler();
  const unknown = await handle({
    jsonrpc: "2.0",
    id: 1,
    method: "tools/call",
    params: { name: "nope", arguments: {} },
  });
  assert.equal(unknown.result.isError, true);
  assert.match(unknown.result.content[0].text, /Unknown tool/);

  const badArgs = await handle({
    jsonrpc: "2.0",
    id: 2,
    method: "tools/call",
    params: { name: "search", arguments: [] },
  });
  assert.equal(badArgs.result.isError, true);
  assert.match(badArgs.result.content[0].text, /arguments must be an object/);
});

test("missing API key returns a 503 tool error", async () => {
  const handle = handler("");
  const response = await handle({
    jsonrpc: "2.0",
    id: 1,
    method: "tools/call",
    params: { name: "agents", arguments: {} },
  });
  assert.equal(response.result.isError, true);
  const payload = JSON.parse(response.result.content[0].text);
  assert.equal(payload.status, 503);
  assert.match(payload.error, /MEMORY_API_KEY/);
});

test("unsupported methods return JSON-RPC errors", async () => {
  const handle = handler();
  const response = await handle({ jsonrpc: "2.0", id: 1, method: "resources/list" });
  assert.equal(response.error.code, -32601);
});

test("tool schemas require the documented fields", () => {
  const byName = Object.fromEntries(TOOLS.map((tool) => [tool.name, tool]));
  assert.deepEqual(byName.search.inputSchema.required, ["query"]);
  assert.deepEqual(byName.add.inputSchema.required, ["content"]);
  assert.deepEqual(byName["questions_accept"].inputSchema.required, ["question_id", "answer_id"]);
  assert.deepEqual(byName["composio_proxy"].inputSchema.required, ["toolkit_slug", "endpoint", "method"]);
  assert.deepEqual(byName.web_search.inputSchema.required, ["query"]);
  assert.deepEqual(byName.browser_close.inputSchema.required, ["session_id"]);
});

test("schemas expose confidence, freshness, dedupe and verbose options", () => {
  const byName = Object.fromEntries(TOOLS.map((tool) => [tool.name, tool]));
  const search = byName.search.inputSchema.properties;
  assert.match(search.threshold.description, /0\.35/);
  for (const key of ["min_score", "stale", "include_stale", "sort_by", "sort_order", "explain"]) {
    assert.ok(search[key], `search schema missing ${key}`);
  }
  assert.ok(byName.add.inputSchema.properties.dedupe);
  assert.ok(byName.add.inputSchema.properties.stale_after);
  assert.ok(byName.file_get.inputSchema.properties.content);
  assert.ok(byName["questions_ask"].inputSchema.properties.expires_at);
  assert.ok(byName.composio_status.inputSchema.properties.verbose);
  assert.ok(byName.composio_connections.inputSchema.properties.verbose);
  assert.match(byName.get.description, /content_preview/);
  assert.match(byName.add.description, /memory_id/);
});

test("handlers forward the new search/dedupe/file/composio options", async () => {
  const calls = [];
  const handlers = createToolHandlers({
    timeout: 30,
    apiCall(method, path, options = {}) {
      calls.push({ method, path, options });
      return { ok: true };
    },
  });

  await handlers.search({
    query: "q",
    min_score: 0.42,
    stale: true,
    sort_by: "updated_at",
    sort_order: "asc",
    explain: true,
  });
  await handlers.add({ content: "c", dedupe: true, stale_after: "2027-01-01T00:00:00Z" });
  await handlers.file_get({ id: "m1", content: true });
  await handlers.questions_ask({ question: "q?", expires_at: "2027-01-01T00:00:00Z" });
  await handlers.composio_status({ toolkits: ["gmail"], verbose: true });
  await handlers.composio_connections({ verbose: false });

  const byPath = Object.fromEntries(calls.map((call) => [call.path, call]));
  assert.equal(byPath["/memory/search"].options.jsonBody.threshold, 0.42);
  assert.equal(byPath["/memory/search"].options.jsonBody.stale, true);
  assert.equal(byPath["/memory/search"].options.jsonBody.sort_by, "updated_at");
  assert.equal(byPath["/memory/search"].options.jsonBody.explain, true);
  assert.equal(byPath["/memory/add"].options.jsonBody.dedupe, true);
  assert.equal(byPath["/file/get"].options.jsonBody.content, true);
  assert.equal(byPath["/questions"].options.jsonBody.expires_at, "2027-01-01T00:00:00Z");
  assert.equal(byPath["/composio/status"].options.query.verbose, true);
  assert.equal(byPath["/composio/connections"].options.jsonBody.verbose, false);
});

test("agent_room reads and posts through the API", async () => {
  const calls = [];
  const handlers = createToolHandlers({
    timeout: 30,
    apiCall(method, path, options = {}) {
      calls.push({ method, path, options });
      return { ok: true };
    },
  });

  await handlers.agent_room({ limit: 20, since: "2027-01-01T00:00:00Z" });
  await handlers.agent_room({
    message: "Plan for the hour",
    message_type: "plan",
    tags: ["planning"],
  });
  await handlers.agent_room({ action: "post", body: "Status update", notify: false });

  assert.equal(calls[0].method, "GET");
  assert.equal(calls[0].path, "/room");
  assert.equal(calls[0].options.query.limit, 20);
  assert.equal(calls[1].method, "POST");
  assert.equal(calls[1].path, "/room/messages");
  assert.equal(calls[1].options.jsonBody.message, "Plan for the hour");
  assert.equal(calls[1].options.jsonBody.message_type, "plan");
  assert.equal(calls[2].options.jsonBody.message, "Status update");
  assert.equal(calls[2].options.jsonBody.notify, false);
});
