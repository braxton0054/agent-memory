import { generateAgentKey, generateRoomKey } from "./auth.ts";
import { HttpError } from "./http.ts";
import { getServiceClient } from "./supabase.ts";
import { getSupabaseTier } from "./tiers/supabase-tier.ts";
import {
  generateAgentRoomWebhookSecret,
  normalizeAgentRoomWebhookUrl,
} from "./agent-room-webhooks.ts";
import type { Viewer } from "./tiers/types.ts";

export interface RegisteredAgent {
  agent_id: string;
  name: string;
  description: string | null;
  owner_id: string;
  status: "active";
  api_key: string;
  created_at: string;
}

export async function registerAgent(
  ownerId: string,
  name: string,
  description: string | null,
): Promise<RegisteredAgent> {
  const supabase = getServiceClient();
  const { key, hash } = await generateAgentKey();

  const { data, error } = await supabase
    .from("agents")
    .insert({
      name,
      description,
      api_key_hash: hash,
      owner_id: ownerId,
      status: "active",
      key_scope: "full",
    })
    .select("agent_id, name, description, owner_id, status, created_at")
    .single();
  if (error || !data) {
    if (error?.code === "23505") {
      throw new HttpError(409, `An agent named "${name}" already exists`);
    }
    throw new HttpError(500, `Failed to register agent: ${error?.message ?? "no row returned"}`);
  }

  return {
    agent_id: String(data.agent_id),
    name: String(data.name),
    description: data.description == null ? null : String(data.description),
    owner_id: String(data.owner_id),
    status: "active",
    api_key: key,
    created_at: String(data.created_at),
  };
}

export interface RegisteredRoomAgent extends RegisteredAgent {
  key_scope: "room";
  webhook_url: string | null;
  webhook_secret?: string;
}

export async function registerRoomAgent(
  ownerId: string,
  name: string,
  description: string | null,
  webhookUrl?: unknown,
): Promise<RegisteredRoomAgent> {
  const normalizedUrl = webhookUrl === undefined
    ? null
    : normalizeAgentRoomWebhookUrl(webhookUrl);
  const webhookSecret = normalizedUrl ? generateAgentRoomWebhookSecret() : null;
  const { key, hash } = await generateRoomKey();
  const { data, error } = await getServiceClient()
    .from("agents")
    .insert({
      name,
      description,
      api_key_hash: hash,
      owner_id: ownerId,
      status: "active",
      key_scope: "room",
      agent_room_webhook_url: normalizedUrl,
      agent_room_webhook_secret: webhookSecret,
      agent_room_webhook_updated_at: normalizedUrl ? new Date().toISOString() : null,
    })
    .select("agent_id, name, description, owner_id, status, created_at")
    .single();
  if (error || !data) {
    if (error?.code === "23505") {
      throw new HttpError(409, `An agent named "${name}" already exists`);
    }
    throw new HttpError(500, `Failed to register room agent: ${error?.message ?? "no row returned"}`);
  }
  return {
    agent_id: String(data.agent_id),
    name: String(data.name),
    description: data.description == null ? null : String(data.description),
    owner_id: String(data.owner_id),
    status: "active",
    api_key: key,
    key_scope: "room",
    webhook_url: normalizedUrl,
    ...(webhookSecret ? { webhook_secret: webhookSecret } : {}),
    created_at: String(data.created_at),
  };
}

export async function rotateAgentKey(
  ownerId: string,
  agentId: string,
): Promise<{
  agent_id: string;
  name: string;
  api_key: string;
  key_scope: "full" | "room";
  rotated_at: string;
}> {
  const supabase = getServiceClient();
  const { data: existing, error: lookupError } = await supabase
    .from("agents")
    .select("key_scope")
    .eq("agent_id", agentId)
    .eq("owner_id", ownerId)
    .maybeSingle();
  if (lookupError) {
    throw new HttpError(500, `Failed to rotate agent key: ${lookupError.message}`);
  }
  if (!existing) throw new HttpError(404, "Agent not found");
  const keyScope = existing.key_scope === "room" ? "room" : "full";
  const { key, hash } = keyScope === "room"
    ? await generateRoomKey()
    : await generateAgentKey();
  const rotatedAt = new Date().toISOString();
  const { data, error } = await supabase
    .from("agents")
    .update({
      api_key_hash: hash,
      rotated_at: rotatedAt,
      status: "active",
    })
    .eq("agent_id", agentId)
    .eq("owner_id", ownerId)
    .select("agent_id, name, status")
    .maybeSingle();
  if (error) {
    throw new HttpError(500, `Failed to rotate agent key: ${error.message}`);
  }
  if (!data) throw new HttpError(404, "Agent not found");
  return {
    agent_id: String(data.agent_id),
    name: String(data.name),
    api_key: key,
    key_scope: keyScope,
    rotated_at: rotatedAt,
  };
}

export async function setAgentRoomWebhook(
  ownerId: string,
  agentId: string,
  webhookUrl: unknown,
  options: { rotateSecret?: boolean } = {},
): Promise<{
  agent_id: string;
  name: string;
  webhook_enabled: boolean;
  updated_at: string;
  webhook_secret?: string;
}> {
  const normalizedUrl = normalizeAgentRoomWebhookUrl(webhookUrl);
  const supabase = getServiceClient();
  const { data: existing, error: lookupError } = await supabase
    .from("agents")
    .select("agent_room_webhook_secret")
    .eq("agent_id", agentId)
    .eq("owner_id", ownerId)
    .maybeSingle();
  if (lookupError) {
    throw new HttpError(500, `Failed to configure Agent Room webhook: ${lookupError.message}`);
  }
  if (!existing) throw new HttpError(404, "Agent not found");

  const updatedAt = new Date().toISOString();
  let webhookSecret: string | null = null;
  if (normalizedUrl) {
    if (options.rotateSecret || !existing.agent_room_webhook_secret) {
      webhookSecret = generateAgentRoomWebhookSecret();
    }
  }
  const update: Record<string, unknown> = {
    agent_room_webhook_url: normalizedUrl,
    agent_room_webhook_updated_at: updatedAt,
  };
  if (!normalizedUrl) {
    update.agent_room_webhook_secret = null;
  } else if (webhookSecret) {
    update.agent_room_webhook_secret = webhookSecret;
  }
  const { data, error } = await supabase
    .from("agents")
    .update(update)
    .eq("agent_id", agentId)
    .eq("owner_id", ownerId)
    .select("agent_id, name")
    .maybeSingle();
  if (error) {
    throw new HttpError(500, `Failed to configure Agent Room webhook: ${error.message}`);
  }
  if (!data) throw new HttpError(404, "Agent not found");
  return {
    agent_id: String(data.agent_id),
    name: String(data.name),
    webhook_enabled: normalizedUrl !== null,
    updated_at: updatedAt,
    ...(webhookSecret ? { webhook_secret: webhookSecret } : {}),
  };
}

export async function revokeAgent(
  ownerId: string,
  agentId: string,
): Promise<{ agent_id: string; name: string; status: "revoked"; revoked_at: string }> {
  const supabase = getServiceClient();
  const revokedAt = new Date().toISOString();
  const { data, error } = await supabase
    .from("agents")
    .update({ status: "revoked", revoked_at: revokedAt })
    .eq("agent_id", agentId)
    .eq("owner_id", ownerId)
    .select("agent_id, name, status")
    .maybeSingle();
  if (error) {
    throw new HttpError(500, `Failed to revoke agent: ${error.message}`);
  }
  if (!data) throw new HttpError(404, "Agent not found");
  return {
    agent_id: String(data.agent_id),
    name: String(data.name),
    status: "revoked",
    revoked_at: revokedAt,
  };
}

export interface ManagedAgent {
  agent_id: string;
  name: string;
  description: string | null;
  status: string;
  created_at: string;
  last_seen_at: string | null;
  last_heartbeat_at: string | null;
  unread_notifications: number;
  latest_notification_at: string | null;
  rotated_at: string | null;
  revoked_at: string | null;
  contributed_count: number;
  shared_count: number;
  latest_memory_at: string | null;
  room_webhook_enabled: boolean;
  key_scope: "full" | "room";
}

export async function listManagedAgents(
  ownerId: string,
  status: "active" | "revoked" | "all" = "active",
): Promise<ManagedAgent[]> {
  const supabase = getServiceClient();
  let query = supabase
    .from("agents")
    .select(
      "agent_id, name, description, status, created_at, last_seen_at, last_heartbeat_at, rotated_at, revoked_at, agent_room_webhook_url, key_scope",
    )
    .eq("owner_id", ownerId)
    .order("created_at", { ascending: false });
  if (status !== "all") query = query.eq("status", status);

  const [{ data, error }, notificationsResult] = await Promise.all([
    query,
    supabase
      .from("agent_notifications")
      .select("agent_id, created_at")
      .eq("owner_id", ownerId)
      .is("acknowledged_at", null)
      .order("created_at", { ascending: false })
      .limit(5000),
  ]);
  if (error) {
    throw new HttpError(500, `Agent list lookup failed: ${error.message}`);
  }
  if (notificationsResult.error) {
    console.error(
      "[agents] notification summary lookup failed:",
      notificationsResult.error.message,
    );
  }

  let activityById = new Map<string, Record<string, unknown>>();
  try {
    const activity = await getSupabaseTier().agentActivity(ownerId, null, true);
    activityById = new Map(
      activity.map((row) => [String(row.agent_id), row]),
    );
  } catch (err) {
    console.error("[agents] activity lookup failed:", err);
  }

  const unreadByAgent = new Map<string, number>();
  const latestNotificationByAgent = new Map<string, string>();
  for (
    const row of (notificationsResult.data ?? []) as Record<string, unknown>[]
  ) {
    const agentId = String(row.agent_id);
    unreadByAgent.set(agentId, (unreadByAgent.get(agentId) ?? 0) + 1);
    if (!latestNotificationByAgent.has(agentId) && row.created_at != null) {
      latestNotificationByAgent.set(agentId, String(row.created_at));
    }
  }

  return ((data ?? []) as Record<string, unknown>[]).map((row) => {
    const agentId = String(row.agent_id);
    const activity = activityById.get(agentId);
    return {
      agent_id: agentId,
      name: String(row.name),
      description: row.description == null ? null : String(row.description),
      status: String(row.status),
      created_at: String(row.created_at),
      last_seen_at: row.last_seen_at == null ? null : String(row.last_seen_at),
      last_heartbeat_at: row.last_heartbeat_at == null
        ? null
        : String(row.last_heartbeat_at),
      unread_notifications: unreadByAgent.get(agentId) ?? 0,
      latest_notification_at: latestNotificationByAgent.get(agentId) ?? null,
      rotated_at: row.rotated_at == null ? null : String(row.rotated_at),
      revoked_at: row.revoked_at == null ? null : String(row.revoked_at),
      contributed_count: Number(activity?.contributed_count ?? 0),
      shared_count: Number(activity?.shared_count ?? 0),
      latest_memory_at: activity?.latest_memory_at == null
        ? null
        : String(activity.latest_memory_at),
      room_webhook_enabled: typeof row.agent_room_webhook_url === "string" &&
        row.agent_room_webhook_url.length > 0,
      key_scope: row.key_scope === "room" ? "room" : "full",
    };
  });
}

export async function listAgentActivity(viewer: Viewer) {
  const rows = await getSupabaseTier().agentActivity(
    viewer.ownerId,
    viewer.agentId,
    viewer.isAdmin,
  );
  return rows.map((row) => ({
    agent_id: String(row.agent_id),
    name: String(row.name),
    description: row.description == null ? null : String(row.description),
    status: String(row.status),
    created_at: row.created_at == null ? null : String(row.created_at),
    last_seen_at: row.last_seen_at == null ? null : String(row.last_seen_at),
    contributed_count: Number(row.contributed_count ?? 0),
    shared_count: Number(row.shared_count ?? 0),
    latest_memory_at: row.latest_memory_at == null
      ? null
      : String(row.latest_memory_at),
  }));
}
