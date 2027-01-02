import { constantTimeEqual, HttpError } from "./http.ts";

const MAX_WEBHOOK_URL_LENGTH = 2048;
const WEBHOOK_TIMEOUT_MS = 5000;

function isPrivateIpv4(hostname: string): boolean {
  const parts = hostname.split(".");
  if (parts.length !== 4 || parts.some((part) => !/^\d{1,3}$/.test(part))) {
    return false;
  }
  const octets = parts.map(Number);
  if (octets.some((octet) => octet < 0 || octet > 255)) return true;
  const [a, b] = octets;
  return a === 0 || a === 10 || a === 127 ||
    (a === 169 && b === 254) ||
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 168) ||
    (a === 100 && b >= 64 && b <= 127) ||
    a >= 224;
}

export function normalizeAgentRoomWebhookUrl(value: unknown): string | null {
  if (value === undefined || value === null || value === "") return null;
  if (typeof value !== "string") {
    throw new HttpError(400, "`webhook_url` must be an HTTPS URL or null");
  }
  const raw = value.trim();
  if (!raw) return null;
  if (raw.length > MAX_WEBHOOK_URL_LENGTH) {
    throw new HttpError(400, `\`webhook_url\` must be at most ${MAX_WEBHOOK_URL_LENGTH} characters`);
  }

  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new HttpError(400, "`webhook_url` must be a valid HTTPS URL");
  }
  const hostname = url.hostname.toLowerCase().replace(/^\[|\]$/g, "");
  if (url.protocol !== "https:" || !hostname || url.username || url.password) {
    throw new HttpError(400, "`webhook_url` must use HTTPS and cannot include URL credentials");
  }
  if (
    hostname === "localhost" || hostname.endsWith(".localhost") ||
    hostname.endsWith(".local") || hostname.endsWith(".internal") ||
    hostname === "::1" || hostname === "::" ||
    /^\d{1,3}(?:\.\d{1,3}){3}$/.test(hostname) || isPrivateIpv4(hostname)
  ) {
    throw new HttpError(400, "`webhook_url` must use a public DNS hostname, not a local/private address");
  }
  if (url.hash) {
    throw new HttpError(400, "`webhook_url` cannot include a URL fragment");
  }
  return url.toString();
}

export function generateAgentRoomWebhookSecret(): string {
  const bytes = new Uint8Array(32);
  crypto.getRandomValues(bytes);
  const hex = Array.from(bytes)
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("");
  return `whsec_${hex}`;
}

async function hmacSha256Hex(secret: string, message: string): Promise<string> {
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const signature = await crypto.subtle.sign(
    "HMAC",
    key,
    new TextEncoder().encode(message),
  );
  return Array.from(new Uint8Array(signature))
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("");
}

export async function signAgentRoomWebhook(
  secret: string,
  timestamp: string,
  body: string,
): Promise<string> {
  const digest = await hmacSha256Hex(secret, `${timestamp}.${body}`);
  return `sha256=${digest}`;
}

export async function verifyAgentRoomWebhookSignature(
  secret: string,
  timestamp: string,
  body: string,
  signature: string,
): Promise<boolean> {
  if (!secret || !timestamp || !signature) return false;
  const expected = await signAgentRoomWebhook(secret, timestamp, body);
  return constantTimeEqual(expected, signature);
}

export interface AgentRoomWebhookEvent {
  delivery_id: string;
  event: "agent_room.message";
  owner_id: string;
  room_id: number;
  message: Record<string, unknown>;
}

export async function dispatchAgentRoomWebhook(
  webhookUrl: string,
  event: AgentRoomWebhookEvent,
  fetcher: typeof fetch = fetch,
  webhookSecret?: string | null,
): Promise<{ delivered: boolean; status: number | null; error?: string }> {
  try {
    const body = JSON.stringify(event);
    const timestamp = Math.floor(Date.now() / 1000).toString();
    const headers: Record<string, string> = {
      "content-type": "application/json",
      "x-agent-room-event": event.event,
      "x-agent-room-delivery-id": event.delivery_id,
      "idempotency-key": event.delivery_id,
    };
    if (webhookSecret) {
      headers["x-agent-room-timestamp"] = timestamp;
      headers["x-agent-room-signature"] = await signAgentRoomWebhook(
        webhookSecret,
        timestamp,
        body,
      );
    }
    const response = await fetcher(webhookUrl, {
      method: "POST",
      redirect: "manual",
      signal: AbortSignal.timeout(WEBHOOK_TIMEOUT_MS),
      headers,
      body,
    });
    if (response.status >= 200 && response.status < 300) {
      return { delivered: true, status: response.status };
    }
    return {
      delivered: false,
      status: response.status,
      error: response.status >= 300 && response.status < 400
        ? "redirects are not followed"
        : `webhook returned HTTP ${response.status}`,
    };
  } catch (error) {
    return {
      delivered: false,
      status: null,
      error: error instanceof Error ? error.message.slice(0, 300) : "webhook request failed",
    };
  }
}
