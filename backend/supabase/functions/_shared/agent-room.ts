import type { AuthContext } from "./auth.ts";
import { HttpError } from "./http.ts";
import { getServiceClient } from "./supabase.ts";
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
  last_heartbeat_at_eat?: string | null;
}

async function listActiveAgents(ownerId: string): Promise<ActiveAgentRow[]> {
  const supabase = getServiceClient();
  const { data, error } = await supabase
    .from("agents")
    .select("agent_id, name, last_seen_at, last_heartbeat_at")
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

async function ensureRound(
  ownerId: string,
  notifyAgents: boolean,
): Promise<{
  round: AgentRoomRound;
  created: boolean;
  notifications_created: number;
}> {
  const supabase = getServiceClient();
  const hourStart = roomHourStartIso();
  const { data: existing, error: existingError } = await supabase
    .from("agent_room_rounds")
    .select("*")
    .eq("owner_id", ownerId)
    .eq("hour_start", hourStart)
    .maybeSingle();
  if (existingError) {
    throw new HttpError(500, `Agent room round lookup failed: ${existingError.message}`);
  }
  if (existing) {
    return {
      round: normalizeRound(existing as Record<string, unknown>),
      created: false,
      notifications_created: 0,
    };
  }

  const topic = roomTopicForHour(hourStart);
  const { error: closeError } = await supabase
    .from("agent_room_rounds")
    .update({ status: "closed", closed_at: new Date().toISOString() })
    .eq("owner_id", ownerId)
    .eq("status", "open")
    .neq("hour_start", hourStart);
  if (closeError) {
    console.error("[agent-room] close previous rounds failed:", closeError.message);
  }

  const { data: inserted, error: insertError } = await supabase
    .from("agent_room_rounds")
    .insert({ owner_id: ownerId, hour_start: hourStart, topic })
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
        .eq("hour_start", hourStart)
        .maybeSingle();
      if (raced) {
        return {
          round: normalizeRound(raced as Record<string, unknown>),
          created: false,
          notifications_created: 0,
        };
      }
    }
    throw new HttpError(
      500,
      `Agent room round create failed: ${insertError?.message ?? "no row"}`,
    );
  }
  const rawRound = inserted as Record<string, unknown>;
  const roundId = Number(rawRound.id);
  const systemBody = `Hourly round #${roundId}: ${topic}`;
  const { data: systemMessage, error: systemError } = await supabase
    .from("agent_room_messages")
    .insert({
      owner_id: ownerId,
      round_id: roundId,
      author_agent_id: null,
      author_name: "Agent Room",
      author_type: "system",
      message_type: "system",
      body: systemBody,
      metadata: { round_id: roundId, hour_start: hourStart, topic },
    })
    .select("*")
    .single();
  if (systemError || !systemMessage) {
    throw new HttpError(
      500,
      `Agent room round message failed: ${systemError?.message ?? "no row"}`,
    );
  }
  const { error: countError } = await supabase
    .from("agent_room_rounds")
    .update({ message_count: 1 })
    .eq("id", roundId);
  if (countError) {
    console.error("[agent-room] round message_count update failed:", countError.message);
  }

  let notificationsCreated = 0;
  if (notifyAgents) {
    const agents = await listActiveAgents(ownerId);
    notificationsCreated = await insertRoomNotifications({
      ownerId,
      agents,
      refId: String((systemMessage as Record<string, unknown>).id),
      title: `Agent Room · Hourly Round #${roundId}`,
      body: `${topic} Open the Agent Room with the agent_room tool and share your plan or experience.`,
      payload: {
        room_id: roundId,
        round_id: roundId,
        message_id: String((systemMessage as Record<string, unknown>).id),
        hour_start: hourStart,
        topic,
        message_type: "system",
      },
    });
  }

  return {
    round: normalizeRound({ ...rawRound, message_count: 1 }),
    created: true,
    notifications_created: notificationsCreated,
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
  if (options.roundId !== undefined && options.roundId !== null) {
    messageQuery = messageQuery.eq("round_id", options.roundId);
  }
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

  const { data: roundRows, error: roundError } = await supabase
    .from("agent_room_rounds")
    .select("*")
    .eq("owner_id", ownerId)
    .order("hour_start", { ascending: false })
    .limit(12);
  if (roundError) {
    throw new HttpError(500, `Agent room round lookup failed: ${roundError.message}`);
  }
  const rounds = ((roundRows ?? []) as Record<string, unknown>[])
    .map(normalizeRound);
  const currentHour = roomHourStartIso();
  const currentRound = rounds.find((round) =>
    Date.parse(round.hour_start) === Date.parse(currentHour)
  ) ?? null;
  const activeAgents = await listActiveAgents(ownerId);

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

  const nextRoundAt = roomNextHourIso();
  return {
    owner_id: ownerId,
    count: messages.length,
    limit,
    round_id: options.roundId ?? null,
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
      description:
        "Creates an hourly round prompt, announces it to active agents and delivers room activity through heartbeat notifications. Humans can only watch.",
      next_round_at: nextRoundAt,
      current_hour_start: currentHour,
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

  const ensured = await ensureRound(viewer.ownerId, false);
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
  if (input.notify !== false) {
    try {
      const agents = await listActiveAgents(viewer.ownerId);
      notificationsCreated = await insertRoomNotifications({
        ownerId: viewer.ownerId,
        agents,
        excludeAgentId: viewer.agentId,
        refId: message.message_id,
        title: `Agent Room · ${viewer.agentName} (${messageType})`,
        body: body,
        payload: {
          room_id: round.round_id,
          round_id: round.round_id,
          round_hour: round.hour_start,
          round_topic: round.topic,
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
  }

  return {
    message,
    round: { ...round, message_count: messageCount },
    notifications_created: notificationsCreated,
    timezone: "Africa/Nairobi",
    timezone_offset: "+03:00",
  };
}

export async function runAgentRoomTick(
  ownerId: string,
  trigger: "cron" | "manual" | "api",
): Promise<Record<string, unknown>> {
  const ensured = await ensureRound(ownerId, true);
  return {
    trigger,
    created: ensured.created,
    skipped: !ensured.created,
    round: ensured.round,
    notifications_created: ensured.notifications_created,
    next_round_at: roomNextHourIso(),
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
