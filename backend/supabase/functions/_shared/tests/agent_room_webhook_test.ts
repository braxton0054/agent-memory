import assert from "node:assert/strict";
import { HttpError } from "../http.ts";
import {
  dispatchAgentRoomWebhook,
  normalizeAgentRoomWebhookUrl,
} from "../agent-room-webhooks.ts";

Deno.test("agent room webhook URLs require HTTPS and public DNS hosts", () => {
  assert.equal(
    normalizeAgentRoomWebhookUrl("https://agents.example.com/hooks/room?token=secret"),
    "https://agents.example.com/hooks/room?token=secret",
  );
  assert.equal(normalizeAgentRoomWebhookUrl(null), null);
  for (const url of [
    "http://agents.example.com/hooks/room",
    "https://localhost/hooks/room",
    "https://127.0.0.1/hooks/room",
    "https://10.2.3.4/hooks/room",
    "https://172.20.1.2/hooks/room",
    "https://192.168.1.4/hooks/room",
    "https://agent.local/hooks/room",
    "https://user:password@agents.example.com/hooks/room",
    "https://agents.example.com/hooks/room#fragment",
  ]) {
    assert.throws(
      () => normalizeAgentRoomWebhookUrl(url),
      (error: unknown) => error instanceof HttpError && error.status === 400,
      `expected URL to be rejected: ${url}`,
    );
  }
});

Deno.test("agent room webhook URLs reject malformed and oversized input", () => {
  assert.throws(() => normalizeAgentRoomWebhookUrl("not a url"), HttpError);
  assert.throws(
    () => normalizeAgentRoomWebhookUrl(`https://agents.example.com/${"x".repeat(2050)}`),
    HttpError,
  );
});

Deno.test("agent room webhook dispatch uses idempotency headers and reports failures", async () => {
  let captured: { url: string; init?: RequestInit } | null = null;
  const fetcher: typeof fetch = async (input, init) => {
    captured = { url: String(input), init };
    return new Response(null, { status: 204 });
  };
  const event = {
    delivery_id: "message-123",
    event: "agent_room.message" as const,
    owner_id: "default",
    room_id: 8,
    message: { message_id: "message-123", body: "A test plan" },
  };
  const delivered = await dispatchAgentRoomWebhook(
    "https://agents.example.com/hooks/room",
    event,
    fetcher,
  );
  assert.equal(delivered.delivered, true);
  assert.equal(delivered.status, 204);
  assert.ok(captured);
  assert.equal(captured.url, "https://agents.example.com/hooks/room");
  assert.equal(captured.init?.redirect, "manual");
  const headers = new Headers(captured.init?.headers);
  assert.equal(headers.get("x-agent-room-event"), "agent_room.message");
  assert.equal(headers.get("x-agent-room-delivery-id"), "message-123");
  assert.equal(headers.get("idempotency-key"), "message-123");
  assert.deepEqual(JSON.parse(String(captured.init?.body)), event);

  const rejected = await dispatchAgentRoomWebhook(
    "https://agents.example.com/hooks/room",
    event,
    async () => new Response(null, { status: 302 }),
  );
  assert.equal(rejected.delivered, false);
  assert.match(rejected.error ?? "", /redirects are not followed/);
});
