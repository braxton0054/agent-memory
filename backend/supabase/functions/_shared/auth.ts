import { constantTimeEqual, HttpError } from "./http.ts";
import { getServiceClient } from "./supabase.ts";
import type { Viewer } from "./tiers/types.ts";
import { isWebLoginConfigured, verifyWebSession } from "./web-auth.ts";

export type ApiKeyScope = "full" | "room";

export interface AuthContext extends Viewer {
  agentName: string;
  actorType: "agent" | "admin";
  keyScope: ApiKeyScope;
}

export function toViewer(ctx: AuthContext): Viewer {
  return {
    ownerId: ctx.ownerId,
    agentId: ctx.agentId,
    isAdmin: ctx.isAdmin,
  };
}

export function defaultOwnerId(): string {
  return Deno.env.get("DEFAULT_OWNER_ID")?.trim() || "default";
}

export async function sha256Hex(text: string): Promise<string> {
  const digest = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(text),
  );
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

function randomHex(bytes: number): string {
  const buf = new Uint8Array(bytes);
  crypto.getRandomValues(buf);
  return Array.from(buf).map((b) => b.toString(16).padStart(2, "0")).join("");
}

export async function generateAgentKey(): Promise<{ key: string; hash: string }> {
  const key = `ak_${randomHex(32)}`;
  return { key, hash: await sha256Hex(key) };
}

export async function generateRoomKey(): Promise<{ key: string; hash: string }> {
  const key = `rk_${randomHex(32)}`;
  return { key, hash: await sha256Hex(key) };
}

export async function hashAgentKey(key: string): Promise<string> {
  return await sha256Hex(key);
}

export async function authenticate(req: Request): Promise<AuthContext> {
  const provided = req.headers.get("x-api-key")?.trim();
  if (!provided) {
    const authHeader = req.headers.get("authorization")?.trim() ?? "";
    const bearerMatch = authHeader.match(/^Bearer\s+(.+)$/i);
    if (bearerMatch) {
      if (!isWebLoginConfigured()) {
        throw new HttpError(401, "Unauthorized: web login is not configured");
      }
      const session = await verifyWebSession(bearerMatch[1].trim());
      return {
        ownerId: session.ownerId,
        agentId: null,
        isAdmin: true,
        agentName: session.username,
        actorType: "admin",
        keyScope: "full",
      };
    }
    throw new HttpError(
      401,
      "Unauthorized: missing x-api-key header or Authorization: Bearer session token",
    );
  }

  const adminKey = Deno.env.get("ADMIN_API_KEY")?.trim();
  if (adminKey && constantTimeEqual(provided, adminKey)) {
    return {
      ownerId: defaultOwnerId(),
      agentId: null,
      isAdmin: true,
      agentName: "admin",
      actorType: "admin",
      keyScope: "full",
    };
  }

  const hash = await hashAgentKey(provided);
  const supabase = getServiceClient();
  const { data, error } = await supabase
    .from("agents")
    .select("agent_id, name, owner_id, status, key_scope")
    .eq("api_key_hash", hash)
    .maybeSingle();
  if (error) {
    throw new HttpError(500, `Agent authentication failed: ${error.message}`);
  }
  if (!data || data.status !== "active") {
    throw new HttpError(401, "Unauthorized: invalid or revoked agent API key");
  }

  // Track agent liveness without blocking a successful auth on this update.
  try {
    await supabase
      .from("agents")
      .update({ last_seen_at: new Date().toISOString() })
      .eq("agent_id", data.agent_id)
      .eq("owner_id", data.owner_id);
  } catch (err) {
    console.error("[auth] last_seen_at update failed:", err);
  }

  return {
    ownerId: String(data.owner_id),
    agentId: String(data.agent_id),
    isAdmin: false,
    agentName: String(data.name),
    actorType: "agent",
    keyScope: data.key_scope === "room" ? "room" : "full",
  };
}

export function requireAdmin(ctx: AuthContext): void {
  if (!ctx.isAdmin) {
    throw new HttpError(403, "Forbidden: this endpoint requires the admin API key");
  }
}
