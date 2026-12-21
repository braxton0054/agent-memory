import { toEastAfricaResponse } from "./time.ts";

export const corsHeaders: Record<string, string> = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers":
    "authorization, x-client-info, apikey, content-type, x-api-key, x-agent-id",
  "Access-Control-Allow-Methods": "GET, POST, DELETE, OPTIONS",
};

export class HttpError extends Error {
  status: number;

  constructor(status: number, message: string) {
    super(message);
    this.name = "HttpError";
    this.status = status;
  }
}

export function json(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(toEastAfricaResponse(data)), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      ...corsHeaders,
    },
  });
}

export function errorResponse(err: unknown): Response {
  if (err instanceof HttpError) {
    return json({ error: err.message }, err.status);
  }
  // Never leak internal provider/database details to callers; log the full
  // error server-side with an id the caller can quote in a report.
  const requestId = crypto.randomUUID();
  console.error(`Unhandled error [${requestId}]:`, err);
  return json({ error: "Internal server error", request_id: requestId }, 500);
}

const DEFAULT_MAX_JSON_BODY_BYTES = 10 * 1024 * 1024;

function maxJsonBodyBytes(): number {
  const raw = Number(Deno.env.get("MAX_JSON_BODY_BYTES")?.trim() || "");
  return Number.isFinite(raw) && raw > 0 ? raw : DEFAULT_MAX_JSON_BODY_BYTES;
}

async function readTextWithLimit(req: Request, limit: number): Promise<string> {
  const declared = Number(req.headers.get("content-length") ?? "");
  if (Number.isFinite(declared) && declared > limit) {
    throw new HttpError(
      413,
      `Request body is too large; maximum JSON body size is ${limit} bytes`,
    );
  }
  if (!req.body) return "";
  const reader = req.body.getReader();
  const decoder = new TextDecoder();
  let received = 0;
  let text = "";
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    received += value.byteLength;
    if (received > limit) {
      await reader.cancel().catch(() => {});
      throw new HttpError(
        413,
        `Request body is too large; maximum JSON body size is ${limit} bytes`,
      );
    }
    text += decoder.decode(value, { stream: true });
  }
  return text + decoder.decode();
}

export async function readJson<T = Record<string, unknown>>(
  req: Request,
  allowEmpty = false,
): Promise<T> {
  const text = await readTextWithLimit(req, maxJsonBodyBytes());
  if (!text.trim()) {
    if (allowEmpty) return {} as T;
    throw new HttpError(400, "Request body is required");
  }
  let body: unknown;
  try {
    body = JSON.parse(text);
  } catch {
    throw new HttpError(400, "Invalid JSON body");
  }
  if (body === null || typeof body !== "object" || Array.isArray(body)) {
    throw new HttpError(400, "JSON body must be an object");
  }
  return body as T;
}

export function constantTimeEqual(a: string, b: string): boolean {
  const encoder = new TextEncoder();
  const left = encoder.encode(a);
  const right = encoder.encode(b);
  let diff = left.length ^ right.length;
  const len = Math.max(left.length, right.length);
  for (let i = 0; i < len; i++) {
    diff |= (left[i] ?? 0) ^ (right[i] ?? 0);
  }
  return diff === 0;
}

export function errorMessage(err: unknown): string {
  if (err instanceof Error) return err.message;
  return typeof err === "string" ? err : JSON.stringify(err);
}
