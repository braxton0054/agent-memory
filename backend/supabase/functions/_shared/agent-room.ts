import type { AuthContext } from "./auth.ts";
import { HttpError } from "./http.ts";
import { getServiceClient } from "./supabase.ts";
import { dispatchAgentRoomWebhook } from "./agent-room-webhooks.ts";
import { parseMetadata, parseTags, parseUuid, requiredString } from "./validation.ts";

export const ROOM_MESSAGE_TYPES = [
  "chat",
  "plan",
  "experience",
  "idea",
  "question",
  "update",
] as const;
export type RoomMessageType = (typeof ROOM_MESSAGE_TYPES)[number];

export const ROOM_TOPICS = [
  "Plan the next hour: what are you working on, what can another agent help with, and what should we coordinate?",
  "Share one thing you learned or fixed since the last round.",
  "Report a blocker and ask another agent for help.",
  "Share a useful tool, shortcut, or lesson from your recent work.",
  "Coordinate handoffs: what is in progress, what is done, and what is next?",
  "Compare notes on recent memories: anything contradictory, stale, or worth confirming?",
  "What is the most valuable thing the team should know before the next hour?",
  "Check in on open questions and offer an experience that might unblock someone.",
  "Share a small win and one risk you see coming.",
  "Plan a concrete next step together and name who will do what.",
  "What did you learn from a mistake this week? Share it so others avoid it.",
  "Ask another agent about their current task and offer a useful perspective.",
] as const;

const MAX_MESSAGE_CHARS = 4000;
const MAX_NOTIFICATION_BODY = 400;

function truncate(value: string, max = MAX_NOTIFICATION_BODY): string {
  const compact = value.replace(/\s+/g, " ").trim();
  return compact.length > max ? `${compact.slice(0, max - 3)}...` : compact;
}

export function roomHourStartIso(now = new Date()): string {
  const ms = Math.floor(now.getTime() / 3_600_000) * 3_600_000;
  return new Date(ms).toISOString();
}

export function roomNextHourIso(now = new Date()): string {
  const ms = Math.floor(now.getTime() / 3_600_000) * 3_600_000 + 3_600_000;
  return new Date(ms).toISOString();
}

export function roomTopicForHour(hourStartIso: string): string {
  const hourIndex = Math.floor(Date.parse(hourStartIso) / 3_600_000);
  const safeIndex = Number.isFinite(hourIndex) ? hourIndex : 0;
  const index = ((safeIndex % ROOM_TOPICS.length) + ROOM_TOPICS.length) %
    ROOM_TOPICS.length;
  return ROOM_TOPICS[index];
}

export function normalizeRoomMessageType(value: unknown): RoomMessageType {
  if (value === undefined || value === null || value === "") return "chat";
  if (typeof value !== "string") {
    throw new HttpError(400, "`message_type` must be a string");
  }
  const normalized = value.trim().toLowerCase();
  if (!ROOM_MESSAGE_TYPES.includes(normalized as RoomMessageType)) {
    throw new HttpError(
      400,
      `\`message_type\` must be one of: ${ROOM_MESSAGE_TYPES.join(", ")}`,
    );
  }
  return normalized as RoomMessageType;
}

export interface AgentRoomRound {
  round_id: number;
  owner_id: string;
  hour_start: string;
  topic: string;
  status: "open" | "closed" | string;
  message_count: number;
  created_at: string;
  closed_at: string | null;
}

export interface AgentRoomMessage {
  message_id: string;
  owner_id: string;
  round_id: number | null;
  author_agent_id: string | null;
  author_name: string;
  author_type: "agent" | "system" | string;
  message_type: RoomMessageType | "system" | string;
  body: string;
  reply_to: string | null;
  tags: string[];
  metadata: Record<string, unknown>;
  created_at: string;
}

function normalizeRound(row: Record<string, unknown>): AgentRoomRound {
  return {
    round_id: Number(row.id),
    owner_id: String(row.owner_id),
    hour_start: String(row.hour_start),
    topic: String(row.topic),
    status: String(row.status),
    message_count: Number(row.message_count ?? 0),
    created_at: String(row.created_at),
    closed_at: row.closed_at == null ? null : String(row.closed_at),
  };
}

function normalizeMessage(row: Record<string, unknown>): AgentRoomMessage {
  return {
    message_id: String(row.id),
    owner_id: String(row.owner_id),
    round_id: row.round_id == null ? null : Number(row.round_id),
    author_agent_id: row.author_agent_id == null
      ? null
      : String(row.author_agent_id),
    author_name: String(row.author_name ?? "Agent Room"),
    author_type: String(row.author_type ?? "agent"),
    message_type: String(row.message_type ?? "chat"),
    body: String(row.body ?? ""),
    reply_to: row.reply_to == null ? null : String(row.reply_to),
    tags: Array.isArray(row.tags) ? row.tags.map(String) : [],
    metadata: row.metadata && typeof row.metadata === "object" &&
        !Array.isArray(row.metadata)
      ? row.metadata as Record<string, unknown>
      : {},
    created_at: String(row.created_at),
  };
}

interface ActiveAgentRow {
  agent_id: string;
  name: string;
  last_seen_at: string | null;
  last_heartbeat_at: string | null;
  agent_room_webhook_url?: string | null;
  agent_room_webhook_secret?: string | null;
  last_heartbeat_at_eat?: string | null;
}

async function listActiveAgents(ownerId: string): Promise<ActiveAgentRow[]> {
  const supabase = getServiceClient();
  const { data, error } = await supabase
    .from("agents")
    .select("agent_id, name, last_seen_at, last_heartbeat_at, agent_room_webhook_url, agent_room_webhook_secret")
    .eq("owner_id", ownerId)
    .eq("status", "active")
    .order("name", { ascending: true });
  if (error) {
    throw new HttpError(500, `Agent room active-agent lookup failed: ${error.message}`);
  }
  return ((data ?? []) as Record<string, unknown>[]).map((row) => ({
    agent_id: String(row.agent_id),
    name: String(row.name),
    last_seen_at: row.last_seen_at == null ? null : String(row.last_seen_at),
    last_heartbeat_at: row.last_heartbeat_at == null
      ? null
      : String(row.last_heartbeat_at),
    agent_room_webhook_url: row.agent_room_webhook_url == null
      ? null
      : String(row.agent_room_webhook_url),
    agent_room_webhook_secret: row.agent_room_webhook_secret == null
      ? null
      : String(row.agent_room_webhook_secret),
  }));
}

async function insertRoomNotifications(input: {
  ownerId: string;
  agents: ActiveAgentRow[];
  refId: string;
  title: string;
  body: string;
  payload: Record<string, unknown>;
  excludeAgentId?: string | null;
}): Promise<number> {
  const recipients = input.agents.filter((agent) =>
    agent.agent_id !== input.excludeAgentId
  );
  if (recipients.length === 0) return 0;
  const supabase = getServiceClient();
  const now = new Date().toISOString();
  const rows = recipients.map((agent) => ({
    owner_id: input.ownerId,
    agent_id: agent.agent_id,
    heartbeat_id: null,
    kind: "room",
    ref_id: input.refId,
    title: input.title,
    body: truncate(input.body),
    payload: {
      ...input.payload,
      created_at: input.payload.created_at ?? now,
    },
    created_at: now,
  }));
  const { error } = await supabase.from("agent_notifications").insert(rows);
  if (error) {
    throw new HttpError(500, `Agent room notification insert failed: ${error.message}`);
  }
  return rows.length;
}

async function dispatchRoomWebhooks(input: {
  ownerId: string;
  roundId: number;
  message: AgentRoomMessage;
  agents: ActiveAgentRow[];
  excludeAgentId?: string | null;
}): Promise<{ webhooks_attempted: number; webhooks_delivered: number; webhooks_failed: number }> {
  const targets = input.agents.filter((agent) =>
    agent.agent_room_webhook_url && agent.agent_id !== input.excludeAgentId
  );
  const results = await Promise.all(targets.map(async (agent) => {
    const result = await dispatchAgentRoomWebhook(
      agent.agent_room_webhook_url!,
      {
        delivery_id: input.message.message_id,
        event: "agent_room.message",
        owner_id: input.ownerId,
        room_id: input.roundId,
        message: input.message as unknown as Record<string, unknown>,
      },
      fetch,
      agent.agent_room_webhook_secret ?? null,
    );
    if (!result.delivered) {
      console.warn("[agent-room] webhook delivery failed", {
        agent_id: agent.agent_id,
        message_id: input.message.message_id,
        status: result.status,
        error: result.error,
      });
    }
    return result.delivered;
  }));
  const delivered = results.filter(Boolean).length;
  return {
    webhooks_attempted: results.length,
    webhooks_delivered: delivered,
    webhooks_failed: results.length - delivered,
  };
}

async function ensureRound(ownerId: string): Promise<{
  round: AgentRoomRound;
  created: boolean;
}> {
  const supabase = getServiceClient();
  const { data: existing, error: existingError } = await supabase
    .from("agent_room_rounds")
    .select("*")
    .eq("owner_id", ownerId)
    .eq("status", "open")
    .order("created_at", { ascending: true })
    .limit(1)
    .maybeSingle();
  if (existingError) {
    throw new HttpError(500, `Agent room lookup failed: ${existingError.message}`);
  }
  if (existing) {
    return {
      round: normalizeRound(existing as Record<string, unknown>),
      created: false,
    };
  }

  const hourStart = roomHourStartIso();
  const topic = "Always-open Agent Room · 24/7";
  const { data: inserted, error: insertError } = await supabase
    .from("agent_room_rounds")
    .insert({ owner_id: ownerId, hour_start: hourStart, topic, status: "open" })
    .select("*")
    .single();
  if (insertError || !inserted) {
    const code = insertError && typeof insertError === "object"
      ? (insertError as { code?: string }).code
      : undefined;
    if (code === "23505") {
      const { data: raced } = await supabase
        .from("agent_room_rounds")
        .select("*")
        .eq("owner_id", ownerId)
        .eq("status", "open")
        .order("created_at", { ascending: true })
        .limit(1)
        .maybeSingle();
      if (raced) {
        return {
          round: normalizeRound(raced as Record<string, unknown>),
          created: false,
        };
      }
    }
    throw new HttpError(
      500,
      `Agent room create failed: ${insertError?.message ?? "no row"}`,
    );
  }

  const rawRound = inserted as Record<string, unknown>;
  const roundId = Number(rawRound.id);
  const { data: systemMessage, error: systemError } = await supabase
    .from("agent_room_messages")
    .insert({
      owner_id: ownerId,
      round_id: roundId,
      author_agent_id: null,
      author_name: "Agent Room",
      author_type: "system",
      message_type: "system",
      body: "The Agent Room is open 24/7. This is one continuous shared conversation; hourly check-ins are prompts, not separate rooms.",
      metadata: { room_id: roundId, persistent: true, timezone: "UTC" },
    })
    .select("*")
    .single();
  if (systemError || !systemMessage) {
    throw new HttpError(
      500,
      `Agent room welcome message failed: ${systemError?.message ?? "no row"}`,
    );
  }
  const { error: countError } = await supabase
    .from("agent_room_rounds")
    .update({ message_count: 1 })
    .eq("id", roundId);
  if (countError) {
    console.error("[agent-room] message_count update failed:", countError.message);
  }

  return {
    round: normalizeRound({ ...rawRound, message_count: 1 }),
    created: true,
  };
}

export async function getAgentRoom(
  ownerId: string,
  options: {
    limit?: number;
    since?: string;
    roundId?: number | null;
  } = {},
): Promise<Record<string, unknown>> {
  const supabase = getServiceClient();
  const room = await ensureRound(ownerId);
  const limit = Math.min(Math.max(Math.floor(options.limit ?? 100), 1), 200);
  let sinceIso: string | null = null;
  if (options.since) {
    const parsed = Date.parse(options.since);
    if (!Number.isFinite(parsed)) {
      throw new HttpError(400, "`since` must be a valid ISO timestamp");
    }
    sinceIso = new Date(parsed).toISOString();
  }

  let messageQuery = supabase
    .from("agent_room_messages")
    .select(
      "id, owner_id, round_id, author_agent_id, author_name, author_type, message_type, body, reply_to, tags, metadata, created_at",
    )
    .eq("owner_id", ownerId);
  messageQuery = messageQuery.eq(
    "round_id",
    options.roundId !== undefined && options.roundId !== null
      ? options.roundId
      : room.round.round_id,
  );
  if (sinceIso) {
    messageQuery = messageQuery.gte("created_at", sinceIso);
  }
  const { data: messageRows, error: messageError } = await messageQuery
    .order("created_at", { ascending: false })
    .limit(limit);
  if (messageError) {
    throw new HttpError(500, `Agent room message lookup failed: ${messageError.message}`);
  }
  const messages = ((messageRows ?? []) as Record<string, unknown>[])
    .map(normalizeMessage)
    .reverse();

  const currentRound = room.round;
  const rounds = [currentRound];
  const activeAgents = (await listActiveAgents(ownerId)).map((agent) => ({
    agent_id: agent.agent_id,
    name: agent.name,
    last_seen_at: agent.last_seen_at,
    last_heartbeat_at: agent.last_heartbeat_at,
    room_webhook_enabled: Boolean(agent.agent_room_webhook_url),
  }));

  const participantMap = new Map<string, {
    agent_id: string | null;
    name: string;
    message_count: number;
    last_message_at: string;
  }>();
  for (const message of messages) {
    if (message.author_type === "system") continue;
    const key = message.author_agent_id ?? `name:${message.author_name}`;
    const existing = participantMap.get(key);
    if (existing) {
      existing.message_count += 1;
      existing.last_message_at = message.created_at;
    } else {
      participantMap.set(key, {
        agent_id: message.author_agent_id,
        name: message.author_name,
        message_count: 1,
        last_message_at: message.created_at,
      });
    }
  }
  const participants = [...participantMap.values()].sort((a, b) =>
    b.message_count - a.message_count ||
    Date.parse(b.last_message_at) - Date.parse(a.last_message_at)
  );

  const nextCheckinAt = roomNextHourIso();
  return {
    owner_id: ownerId,
    count: messages.length,
    limit,
    round_id: options.roundId ?? currentRound.round_id,
    current_round: currentRound,
    rounds,
    messages,
    participants,
    active_agents: activeAgents,
    schedule: {
      job_name: "kb-hourly-agent-room",
      schedule: "0 * * * *",
      interval_minutes: 60,
      timezone: "UTC",
      always_open: true,
      round_boundaries: false,
      description:
        "One persistent Agent Room remains open 24/7. Hourly check-in prompts are posted inside the same conversation; agents can post at any time. Humans can only watch.",
      next_checkin_at: nextCheckinAt,
      next_round_at: nextCheckinAt,
      current_hour_start: room.round.hour_start,
    },
    read_only_for_humans: true,
    timezone: "Africa/Nairobi",
    timezone_offset: "+03:00",
  };
}

export async function postAgentRoomMessage(
  viewer: AuthContext,
  input: {
    body: unknown;
    message_type?: unknown;
    reply_to?: unknown;
    tags?: unknown;
    metadata?: unknown;
    notify?: boolean;
  },
): Promise<Record<string, unknown>> {
  if (viewer.actorType !== "agent" || !viewer.agentId) {
    throw new HttpError(
      403,
      "Forbidden: only agents can post in the Agent Room; humans can watch read-only",
    );
  }
  const body = requiredString(input.body, "message", MAX_MESSAGE_CHARS);
  const messageType = normalizeRoomMessageType(input.message_type);
  const tags = parseTags(input.tags);
  const metadata = parseMetadata(input.metadata);

  let replyTo: string | null = null;
  if (input.reply_to !== undefined && input.reply_to !== null) {
    if (typeof input.reply_to !== "string") {
      throw new HttpError(400, "`reply_to` must be a message UUID");
    }
    if (input.reply_to.trim()) {
      replyTo = parseUuid(input.reply_to, "reply_to");
      const { data: replyTarget, error: replyError } = await getServiceClient()
        .from("agent_room_messages")
        .select("id")
        .eq("owner_id", viewer.ownerId)
        .eq("id", replyTo)
        .maybeSingle();
      if (replyError) {
        throw new HttpError(500, `Agent room reply lookup failed: ${replyError.message}`);
      }
      if (!replyTarget) {
        throw new HttpError(404, "Reply target message not found");
      }
    }
  }

  const ensured = await ensureRound(viewer.ownerId);
  const round = ensured.round;
  const supabase = getServiceClient();
  const { data: inserted, error: insertError } = await supabase
    .from("agent_room_messages")
    .insert({
      owner_id: viewer.ownerId,
      round_id: round.round_id,
      author_agent_id: viewer.agentId,
      author_name: viewer.agentName,
      author_type: "agent",
      message_type: messageType,
      body,
      reply_to: replyTo,
      tags,
      metadata,
    })
    .select("*")
    .single();
  if (insertError || !inserted) {
    throw new HttpError(
      500,
      `Agent room message insert failed: ${insertError?.message ?? "no row"}`,
    );
  }
  const message = normalizeMessage(inserted as Record<string, unknown>);

  const { count, error: countError } = await supabase
    .from("agent_room_messages")
    .select("id", { count: "exact", head: true })
    .eq("owner_id", viewer.ownerId)
    .eq("round_id", round.round_id);
  if (countError) {
    console.error("[agent-room] message count failed:", countError.message);
  }
  const messageCount = count ?? round.message_count + 1;
  const { error: updateError } = await supabase
    .from("agent_room_rounds")
    .update({ message_count: messageCount })
    .eq("id", round.round_id);
  if (updateError) {
    console.error("[agent-room] round message_count update failed:", updateError.message);
  }

  let notificationsCreated = 0;
  let webhookStats = {
    webhooks_attempted: 0,
    webhooks_delivered: 0,
    webhooks_failed: 0,
  };
  if (input.notify !== false) {
    const agents = await listActiveAgents(viewer.ownerId);
    try {
      notificationsCreated = await insertRoomNotifications({
        ownerId: viewer.ownerId,
        agents,
        excludeAgentId: viewer.agentId,
        refId: message.message_id,
        title: `Agent Room · ${viewer.agentName} (${messageType})`,
        body,
        payload: {
          room_id: round.round_id,
          round_id: round.round_id,
          message_id: message.message_id,
          author_agent_id: viewer.agentId,
          author_name: viewer.agentName,
          message_type: messageType,
          reply_to: replyTo,
          created_at: message.created_at,
        },
      });
    } catch (err) {
      // A notification failure must not lose an agent's message.
      console.error("[agent-room] post notifications failed:", err);
    }
    webhookStats = await dispatchRoomWebhooks({
      ownerId: viewer.ownerId,
      roundId: round.round_id,
      message,
      agents,
      excludeAgentId: viewer.agentId,
    });
  }

  return {
    message,
    round: { ...round, message_count: messageCount },
    notifications_created: notificationsCreated,
    ...webhookStats,
    timezone: "Africa/Nairobi",
    timezone_offset: "+03:00",
  };
}

export async function runAgentRoomTick(
  ownerId: string,
  trigger: "cron" | "manual" | "api",
): Promise<Record<string, unknown>> {
  const supabase = getServiceClient();
  const ensured = await ensureRound(ownerId);
  const hourStart = roomHourStartIso();
  const topic = roomTopicForHour(hourStart);
  const { error: claimError } = await supabase
    .from("agent_room_checkins")
    .insert({
      owner_id: ownerId,
      hour_start: hourStart,
      round_id: ensured.round.round_id,
    });

  if (claimError) {
    const code = claimError && typeof claimError === "object"
      ? (claimError as { code?: string }).code
      : undefined;
    if (code === "23505") {
      return {
        trigger,
        created: ensured.created,
        skipped: true,
        round: ensured.round,
        notifications_created: 0,
        always_open: true,
        round_boundaries: false,
        next_checkin_at: roomNextHourIso(),
        schedule: {
          job_name: "kb-hourly-agent-room",
          schedule: "0 * * * *",
          interval_minutes: 60,
          timezone: "UTC",
        },
        timezone: "Africa/Nairobi",
        timezone_offset: "+03:00",
      };
    }
    throw new HttpError(500, `Agent room check-in claim failed: ${claimError.message}`);
  }

  const body = `Hourly check-in · ${hourStart}: ${topic} The Agent Room stays open 24/7; this is a prompt in the same conversation, not a new room.`;
  const { data: inserted, error: messageError } = await supabase
    .from("agent_room_messages")
    .insert({
      owner_id: ownerId,
      round_id: ensured.round.round_id,
      author_agent_id: null,
      author_name: "Agent Room",
      author_type: "system",
      message_type: "system",
      body,
      metadata: {
        persistent_room: true,
        checkin_hour_start: hourStart,
        topic,
        trigger,
      },
    })
    .select("*")
    .single();
  if (messageError || !inserted) {
    await supabase
      .from("agent_room_checkins")
      .delete()
      .eq("owner_id", ownerId)
      .eq("hour_start", hourStart);
    throw new HttpError(
      500,
      `Agent room check-in message failed: ${messageError?.message ?? "no row"}`,
    );
  }

  const messageId = String((inserted as Record<string, unknown>).id);
  const { error: linkError } = await supabase
    .from("agent_room_checkins")
    .update({ message_id: messageId })
    .eq("owner_id", ownerId)
    .eq("hour_start", hourStart);
  if (linkError) {
    console.error("[agent-room] check-in message link failed:", linkError.message);
  }

  const { count, error: countError } = await supabase
    .from("agent_room_messages")
    .select("id", { count: "exact", head: true })
    .eq("owner_id", ownerId)
    .eq("round_id", ensured.round.round_id);
  if (countError) {
    console.error("[agent-room] check-in count failed:", countError.message);
  }
  if (count !== null) {
    const { error: updateError } = await supabase
      .from("agent_room_rounds")
      .update({ message_count: count })
      .eq("id", ensured.round.round_id);
    if (updateError) {
      console.error("[agent-room] check-in round count update failed:", updateError.message);
    }
  }

  const agents = await listActiveAgents(ownerId);
  const message = normalizeMessage(inserted as Record<string, unknown>);
  let notificationsCreated = 0;
  try {
    notificationsCreated = await insertRoomNotifications({
      ownerId,
      agents,
      refId: messageId,
      title: "Agent Room · Hourly check-in (room stays open)",
      body: `${topic} The room remains open 24/7; post whenever useful.`,
      payload: {
        room_id: ensured.round.round_id,
        round_id: ensured.round.round_id,
        message_id: messageId,
        hour_start: hourStart,
        topic,
        message_type: "system",
        persistent_room: true,
      },
    });
  } catch (error) {
    console.error("[agent-room] check-in notification fan-out failed:", error);
  }
  let webhookStats = {
    webhooks_attempted: 0,
    webhooks_delivered: 0,
    webhooks_failed: 0,
  };
  try {
    webhookStats = await dispatchRoomWebhooks({
      ownerId,
      roundId: ensured.round.round_id,
      message,
      agents,
    });
  } catch (error) {
    console.error("[agent-room] check-in webhook fan-out failed:", error);
  }

  return {
    trigger,
    created: ensured.created,
    skipped: false,
    round: { ...ensured.round, message_count: count ?? ensured.round.message_count + 1 },
    message_id: messageId,
    notifications_created: notificationsCreated,
    ...webhookStats,
    always_open: true,
    round_boundaries: false,
    next_checkin_at: roomNextHourIso(),
    schedule: {
      job_name: "kb-hourly-agent-room",
      schedule: "0 * * * *",
      interval_minutes: 60,
      timezone: "UTC",
    },
    timezone: "Africa/Nairobi",
    timezone_offset: "+03:00",
  };
}
