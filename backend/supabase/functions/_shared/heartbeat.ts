import type { AuthContext } from "./auth.ts";
import { errorMessage, HttpError } from "./http.ts";
import { getServiceClient } from "./supabase.ts";
import { UUID_RE } from "./validation.ts";

export type HeartbeatTrigger = "cron" | "manual" | "api";

export interface HeartbeatRunRow {
  id: number;
  owner_id: string;
  trigger: HeartbeatTrigger;
  status: "delivered" | "skipped" | "failed";
  window_start_at: string;
  window_end_at: string;
  new_items: number;
  agents_notified: number;
  notifications_created: number;
  detail: Record<string, unknown>;
  started_at: string;
  completed_at: string;
}

interface ActiveAgent {
  agent_id: string;
  name: string;
}

interface NewNotification {
  owner_id: string;
  agent_id: string;
  kind: "memory" | "question" | "answer" | "question_resolved" | "room";
  ref_id: string | null;
  title: string;
  body: string;
  payload: Record<string, unknown>;
  dedupe_key: string;
}

function str(value: unknown): string | null {
  return value == null ? null : String(value);
}

function stringArray(value: unknown): string[] {
  return Array.isArray(value) ? value.map(String) : [];
}

function truncate(value: string, max = 400): string {
  const compact = value.replace(/\s+/g, " ").trim();
  return compact.length > max ? `${compact.slice(0, max - 3)}...` : compact;
}

function isoTimestamp(value: unknown): string {
  return new Date(String(value)).toISOString();
}

export async function runHeartbeat(
  ownerId: string,
  trigger: HeartbeatTrigger,
): Promise<HeartbeatRunRow> {
  const supabase = getServiceClient();
  const startedAt = new Date().toISOString();
  const untilIso = startedAt;
  let sinceIso = new Date(Date.now() - 3_600_000).toISOString();
  let insertedRunId: number | null = null;

  try {
    const { data: lastRun, error: lastRunError } = await supabase
      .from("heartbeat_runs")
      .select("window_end_at")
      .eq("owner_id", ownerId)
      .in("status", ["delivered", "skipped"])
      .order("completed_at", { ascending: false })
      .order("id", { ascending: false })
      .limit(1)
      .maybeSingle();
    if (lastRunError) {
      throw new HttpError(500, `Heartbeat checkpoint lookup failed: ${lastRunError.message}`);
    }
    if (lastRun?.window_end_at) {
      sinceIso = isoTimestamp(lastRun.window_end_at);
    }
    if (Date.parse(sinceIso) > Date.parse(untilIso)) {
      sinceIso = untilIso;
    }

    const { data: agentsRaw, error: agentsError } = await supabase
      .from("agents")
      .select("agent_id, name")
      .eq("owner_id", ownerId)
      .eq("status", "active")
      .order("name", { ascending: true });
    if (agentsError) {
      throw new HttpError(500, `Active agents lookup failed: ${agentsError.message}`);
    }
    const activeAgents: ActiveAgent[] = ((agentsRaw ?? []) as Record<string, unknown>[])
      .map((row) => ({
        agent_id: String(row.agent_id),
        name: String(row.name),
      }));

    if (activeAgents.length === 0) {
      return await insertHeartbeatRun({
        ownerId,
        trigger,
        status: "skipped",
        windowStartAt: sinceIso,
        windowEndAt: untilIso,
        newItems: 0,
        agentsNotified: 0,
        notificationsCreated: 0,
        detail: { reason: "no_active_agents" },
        startedAt,
      });
    }

    const [
      memoriesResult,
      questionsResult,
      answersResult,
      resolvedResult,
    ] = await Promise.all([
      supabase
        .from("memory_index")
        .select(
          "memory_id, created_by_agent_id, last_updated_by_agent_id, created_at, updated_at, visibility, allowed_agent_ids, type, title, summary, tags, tier",
        )
        .eq("owner_id", ownerId)
        .gte("updated_at", sinceIso)
        .lte("updated_at", untilIso)
        .order("updated_at", { ascending: true })
        .limit(1000),
      supabase
        .from("questions")
        .select(
          "id, asked_by_agent_id, asked_by_name, title, body, tags, status, target_agent_ids, created_at, updated_at",
        )
        .eq("owner_id", ownerId)
        .gte("created_at", sinceIso)
        .lte("created_at", untilIso)
        .order("created_at", { ascending: true })
        .limit(1000),
      supabase
        .from("question_answers")
        .select(
          "id, question_id, answered_by_agent_id, answered_by_name, body, created_at",
        )
        .eq("owner_id", ownerId)
        .gte("created_at", sinceIso)
        .lte("created_at", untilIso)
        .order("created_at", { ascending: true })
        .limit(1000),
      supabase
        .from("questions")
        .select(
          "id, title, asked_by_agent_id, asked_by_name, accepted_answer_id, resolved_at, resolved_by_agent_id, resolved_by_name, target_agent_ids",
        )
        .eq("owner_id", ownerId)
        .gte("resolved_at", sinceIso)
        .lte("resolved_at", untilIso)
        .not("resolved_at", "is", null)
        .order("resolved_at", { ascending: true })
        .limit(500),
    ]);

    for (
      const [label, result] of [
        ["memories", memoriesResult],
        ["questions", questionsResult],
        ["answers", answersResult],
        ["resolved", resolvedResult],
      ] as const
    ) {
      if (result.error) {
        throw new HttpError(500, `Heartbeat ${label} lookup failed: ${result.error.message}`);
      }
    }

    const recentMemories = (memoriesResult.data ?? []) as Record<string, unknown>[];
    const recentQuestions = (questionsResult.data ?? []) as Record<string, unknown>[];
    const recentAnswers = (answersResult.data ?? []) as Record<string, unknown>[];
    const recentResolved = (resolvedResult.data ?? []) as Record<string, unknown>[];
    const totalEvents = recentMemories.length + recentQuestions.length +
      recentAnswers.length + recentResolved.length;

    if (totalEvents === 0) {
      return await insertHeartbeatRun({
        ownerId,
        trigger,
        status: "skipped",
        windowStartAt: sinceIso,
        windowEndAt: untilIso,
        newItems: 0,
        agentsNotified: 0,
        notificationsCreated: 0,
        detail: {
          reason: "no_new_updates",
          window_minutes: Math.max(
            0,
            Math.round((Date.parse(untilIso) - Date.parse(sinceIso)) / 60000),
          ),
        },
        startedAt,
      });
    }

    // Hydrate questions referenced by new answers and accepted answers.
    const answerQuestionIds = [
      ...new Set(recentAnswers.map((row) => String(row.question_id))),
    ];
    const questionById = new Map<string, Record<string, unknown>>();
    for (const row of recentQuestions) questionById.set(String(row.id), row);
    const missingQuestionIds = answerQuestionIds.filter((id) => !questionById.has(id));
    if (missingQuestionIds.length > 0) {
      const { data, error } = await supabase
        .from("questions")
        .select(
          "id, asked_by_agent_id, asked_by_name, title, body, tags, status, target_agent_ids, created_at, updated_at",
        )
        .eq("owner_id", ownerId)
        .in("id", missingQuestionIds);
      if (error) {
        throw new HttpError(500, `Heartbeat answer question lookup failed: ${error.message}`);
      }
      for (const row of (data ?? []) as Record<string, unknown>[]) {
        questionById.set(String(row.id), row);
      }
    }

    const acceptedAnswerIds = [
      ...new Set(
        recentResolved
          .map((row) => str(row.accepted_answer_id))
          .filter((id): id is string => Boolean(id)),
      ),
    ];
    const acceptedAnswerById = new Map<string, Record<string, unknown>>();
    for (const row of recentAnswers) {
      acceptedAnswerById.set(String(row.id), row);
    }
    const missingAcceptedIds = acceptedAnswerIds.filter((id) =>
      !acceptedAnswerById.has(id)
    );
    if (missingAcceptedIds.length > 0) {
      const { data, error } = await supabase
        .from("question_answers")
        .select("id, question_id, answered_by_agent_id, answered_by_name, body, created_at")
        .eq("owner_id", ownerId)
        .in("id", missingAcceptedIds);
      if (error) {
        throw new HttpError(500, `Heartbeat accepted answer lookup failed: ${error.message}`);
      }
      for (const row of (data ?? []) as Record<string, unknown>[]) {
        acceptedAnswerById.set(String(row.id), row);
      }
    }

    // Questions asked through the API already create notifications; skip them
    // here so an agent does not get the same question twice.
    const existingQuestionNotified = new Set<string>();
    if (recentQuestions.length > 0) {
      const questionIds = recentQuestions.map((row) => String(row.id));
      const { data: existingQuestionRows, error: existingQuestionError } =
        await supabase
          .from("agent_notifications")
          .select("agent_id, ref_id")
          .eq("owner_id", ownerId)
          .eq("kind", "question")
          .in("ref_id", questionIds);
      if (existingQuestionError) {
        console.error(
          "[heartbeat] question notification dedupe lookup failed:",
          existingQuestionError.message,
        );
      }
      for (const row of (existingQuestionRows ?? []) as Record<string, unknown>[]) {
        existingQuestionNotified.add(`${String(row.agent_id)}|${String(row.ref_id)}`);
      }
    }

    const notificationsByAgent = new Map<string, NewNotification[]>();
    const seen = new Set<string>();
    const addNotification = (notification: NewNotification) => {
      if (seen.has(notification.dedupe_key)) return;
      seen.add(notification.dedupe_key);
      const list = notificationsByAgent.get(notification.agent_id) ?? [];
      list.push(notification);
      notificationsByAgent.set(notification.agent_id, list);
    };

    for (const memory of recentMemories) {
      const memoryId = String(memory.memory_id);
      const creator = str(memory.created_by_agent_id);
      const lastEditor = str(memory.last_updated_by_agent_id);
      const createdAt = String(memory.created_at);
      const action = Date.parse(createdAt) >= Date.parse(sinceIso)
        ? "created"
        : "updated";
      const visibility = String(memory.visibility ?? "shared");
      const allowed = stringArray(memory.allowed_agent_ids);
      const type = String(memory.type ?? "fact");
      const title = String(memory.title ?? "Untitled");
      const summary = String(memory.summary ?? "");
      const tags = stringArray(memory.tags);
      const tier = String(memory.tier ?? "supabase");

      for (const agent of activeAgents) {
        if (action === "updated" && lastEditor === agent.agent_id) continue;
        if (
          creator === agent.agent_id &&
          !(action === "updated" && lastEditor !== agent.agent_id)
        ) {
          continue;
        }
        const visible = visibility === "shared" ||
          (visibility === "restricted" && allowed.includes(agent.agent_id));
        if (!visible) continue;

        addNotification({
          owner_id: ownerId,
          agent_id: agent.agent_id,
          kind: "memory",
          ref_id: memoryId,
          title: action === "created"
            ? `New ${type} memory: ${title}`
            : `Memory updated: ${title}`,
          body: truncate(summary || title),
          payload: {
            memory_id: memoryId,
            action,
            type,
            tier,
            title,
            tags,
            visibility,
            created_at: createdAt,
            updated_at: isoTimestamp(memory.updated_at),
            created_by_agent_id: creator,
            last_updated_by_agent_id: lastEditor,
          },
          dedupe_key: `${agent.agent_id}|memory|${memoryId}|${action}`,
        });
      }
    }

    for (const question of recentQuestions) {
      const questionId = String(question.id);
      const asker = str(question.asked_by_agent_id);
      const targets = stringArray(question.target_agent_ids);
      const title = String(question.title ?? "Question");
      const body = String(question.body ?? "");
      const tags = stringArray(question.tags);
      const routing = targets.length > 0 ? "targeted" : "broadcast";

      for (const agent of activeAgents) {
        if (asker === agent.agent_id) continue;
        if (targets.length > 0 && !targets.includes(agent.agent_id)) continue;
        if (existingQuestionNotified.has(`${agent.agent_id}|${questionId}`)) {
          continue;
        }
        addNotification({
          owner_id: ownerId,
          agent_id: agent.agent_id,
          kind: "question",
          ref_id: questionId,
          title: `New question from ${
            String(question.asked_by_name ?? "admin")
          }: ${title}`,
          body: truncate(body),
          payload: {
            question_id: questionId,
            asked_by_agent_id: asker,
            asked_by_name: String(question.asked_by_name ?? "admin"),
            title,
            tags,
            status: String(question.status ?? "open"),
            target_agent_ids: targets,
            routing,
            created_at: isoTimestamp(question.created_at),
          },
          dedupe_key: `${agent.agent_id}|question|${questionId}|created`,
        });
      }
    }

    for (const answer of recentAnswers) {
      const answerId = String(answer.id);
      const questionId = String(answer.question_id);
      const question = questionById.get(questionId);
      if (!question) continue;
      const answerer = str(answer.answered_by_agent_id);
      const asker = str(question.asked_by_agent_id);
      const targets = stringArray(question.target_agent_ids);
      const questionTitle = String(question.title ?? "Question");

      for (const agent of activeAgents) {
        if (answerer === agent.agent_id) continue;
        const canSee = targets.length === 0 ||
          targets.includes(agent.agent_id) ||
          asker === agent.agent_id;
        if (!canSee) continue;
        addNotification({
          owner_id: ownerId,
          agent_id: agent.agent_id,
          kind: "answer",
          ref_id: answerId,
          title: `New answer on: ${questionTitle}`,
          body: `${String(answer.answered_by_name ?? "admin")}: ${
            truncate(String(answer.body ?? ""))
          }`,
          payload: {
            question_id: questionId,
            answer_id: answerId,
            question_title: questionTitle,
            answered_by_agent_id: answerer,
            answered_by_name: String(answer.answered_by_name ?? "admin"),
            created_at: isoTimestamp(answer.created_at),
          },
          dedupe_key: `${agent.agent_id}|answer|${answerId}|created`,
        });
      }
    }

    for (const question of recentResolved) {
      const acceptedAnswerId = str(question.accepted_answer_id);
      if (!acceptedAnswerId) continue;
      const answer = acceptedAnswerById.get(acceptedAnswerId);
      if (!answer) continue;
      const author = str(answer.answered_by_agent_id);
      if (!author) continue;
      if (author === str(question.resolved_by_agent_id)) continue;
      if (!activeAgents.some((agent) => agent.agent_id === author)) continue;
      addNotification({
        owner_id: ownerId,
        agent_id: author,
        kind: "question_resolved",
        ref_id: acceptedAnswerId,
        title: `Your answer was accepted: ${String(question.title ?? "Question")}`,
        body: `Accepted by ${String(question.resolved_by_name ?? "admin")}`,
        payload: {
          question_id: String(question.id),
          question_title: String(question.title ?? "Question"),
          answer_id: acceptedAnswerId,
          accepted_answer_id: acceptedAnswerId,
          resolved_by_agent_id: str(question.resolved_by_agent_id),
          resolved_by_name: str(question.resolved_by_name),
          resolved_at: isoTimestamp(question.resolved_at),
        },
        dedupe_key: `${author}|question_resolved|${acceptedAnswerId}|accepted`,
      });
    }

    const allNotifications: NewNotification[] = [];
    for (const list of notificationsByAgent.values()) allNotifications.push(...list);
    const agentsNotified = [...notificationsByAgent.keys()].length;

    if (allNotifications.length === 0) {
      return await insertHeartbeatRun({
        ownerId,
        trigger,
        status: "skipped",
        windowStartAt: sinceIso,
        windowEndAt: untilIso,
        newItems: 0,
        agentsNotified: 0,
        notificationsCreated: 0,
        detail: {
          reason: "no_deliverable_updates",
          events_seen: {
            memories: recentMemories.length,
            questions: recentQuestions.length,
            answers: recentAnswers.length,
            resolved: recentResolved.length,
          },
        },
        startedAt,
      });
    }

    const kindCounts: Record<string, number> = {};
    for (const notification of allNotifications) {
      kindCounts[notification.kind] = (kindCounts[notification.kind] ?? 0) + 1;
    }
    const run = await insertHeartbeatRun({
      ownerId,
      trigger,
      status: "delivered",
      windowStartAt: sinceIso,
      windowEndAt: untilIso,
      newItems: totalEvents,
      agentsNotified,
      notificationsCreated: allNotifications.length,
      detail: {
        event_counts: {
          memories: recentMemories.length,
          questions: recentQuestions.length,
          answers: recentAnswers.length,
          resolved: recentResolved.length,
        },
        notifications_by_kind: kindCounts,
        agents_notified: notificationsByAgent.size,
        window_minutes: Math.max(
          0,
          Math.round((Date.parse(untilIso) - Date.parse(sinceIso)) / 60000),
        ),
      },
      startedAt,
    });
    insertedRunId = Number(run.id);

    const createdAt = new Date().toISOString();
    const rows = allNotifications.map((notification) => ({
      owner_id: notification.owner_id,
      agent_id: notification.agent_id,
      heartbeat_id: run.id,
      kind: notification.kind,
      ref_id: notification.ref_id,
      title: notification.title,
      body: notification.body,
      payload: notification.payload,
      created_at: createdAt,
    }));
    for (let start = 0; start < rows.length; start += 500) {
      const batch = rows.slice(start, start + 500);
      const { error } = await supabase.from("agent_notifications").insert(batch);
      if (error) {
        throw new HttpError(500, `Heartbeat notification insert failed: ${error.message}`);
      }
    }

    return run;
  } catch (err) {
    // Record a failed run (or mark the run failed) without masking the error.
    const message = errorMessage(err);
    try {
      if (insertedRunId !== null) {
        await supabase
          .from("heartbeat_runs")
          .update({
            status: "failed",
            completed_at: new Date().toISOString(),
            detail: { error: message },
          })
          .eq("owner_id", ownerId)
          .eq("id", insertedRunId);
      } else {
        await insertHeartbeatRun({
          ownerId,
          trigger,
          status: "failed",
          windowStartAt: sinceIso,
          windowEndAt: untilIso,
          newItems: 0,
          agentsNotified: 0,
          notificationsCreated: 0,
          detail: { error: message },
          startedAt,
        });
      }
    } catch (recordErr) {
      console.error("[heartbeat] failed to record failed run:", recordErr);
    }
    throw err instanceof HttpError
      ? err
      : new HttpError(500, `Heartbeat failed: ${message}`);
  }
}

async function insertHeartbeatRun(input: {
  ownerId: string;
  trigger: HeartbeatTrigger;
  status: "delivered" | "skipped" | "failed";
  windowStartAt: string;
  windowEndAt: string;
  newItems: number;
  agentsNotified: number;
  notificationsCreated: number;
  detail: Record<string, unknown>;
  startedAt: string;
}): Promise<HeartbeatRunRow> {
  const supabase = getServiceClient();
  const completedAt = new Date().toISOString();
  const { data, error } = await supabase
    .from("heartbeat_runs")
    .insert({
      owner_id: input.ownerId,
      trigger: input.trigger,
      status: input.status,
      window_start_at: input.windowStartAt,
      window_end_at: input.windowEndAt,
      new_items: input.newItems,
      agents_notified: input.agentsNotified,
      notifications_created: input.notificationsCreated,
      detail: input.detail,
      started_at: input.startedAt,
      completed_at: completedAt,
    })
    .select("*")
    .single();
  if (error || !data) {
    throw new HttpError(
      500,
      `Failed to record heartbeat run: ${error?.message ?? "no row"}`,
    );
  }
  return normalizeRun(data as Record<string, unknown>);
}

function normalizeRun(row: Record<string, unknown>): HeartbeatRunRow {
  return {
    id: Number(row.id),
    owner_id: String(row.owner_id),
    trigger: String(row.trigger) as HeartbeatTrigger,
    status: String(row.status) as HeartbeatRunRow["status"],
    window_start_at: String(row.window_start_at),
    window_end_at: String(row.window_end_at),
    new_items: Number(row.new_items ?? 0),
    agents_notified: Number(row.agents_notified ?? 0),
    notifications_created: Number(row.notifications_created ?? 0),
    detail: (row.detail && typeof row.detail === "object")
      ? row.detail as Record<string, unknown>
      : {},
    started_at: String(row.started_at),
    completed_at: String(row.completed_at),
  };
}

function nextHourIso(): string {
  const now = Date.now();
  const next = Math.floor(now / 3_600_000) * 3_600_000 + 3_600_000;
  return new Date(next).toISOString();
}

export async function getHeartbeatAdminStatus(
  ownerId: string,
  limit = 10,
) {
  const supabase = getServiceClient();
  const { data, error } = await supabase
    .from("heartbeat_runs")
    .select("*")
    .eq("owner_id", ownerId)
    .order("completed_at", { ascending: false })
    .order("id", { ascending: false })
    .limit(limit);
  if (error) {
    throw new HttpError(500, `Heartbeat status lookup failed: ${error.message}`);
  }
  const runs = ((data ?? []) as Record<string, unknown>[]).map(normalizeRun);

  const [agentsCountResult, unreadCountResult, unreadAgentsResult] = await Promise.all([
    supabase
      .from("agents")
      .select("agent_id", { count: "exact", head: true })
      .eq("owner_id", ownerId)
      .eq("status", "active"),
    supabase
      .from("agent_notifications")
      .select("id", { count: "exact", head: true })
      .eq("owner_id", ownerId)
      .is("acknowledged_at", null),
    supabase
      .from("agent_notifications")
      .select("agent_id")
      .eq("owner_id", ownerId)
      .is("acknowledged_at", null)
      .limit(1000),
  ]);
  const unreadAgents = new Set(
    ((unreadAgentsResult.data ?? []) as Record<string, unknown>[]).map((row) =>
      String(row.agent_id)
    ),
  );

  return {
    owner_id: ownerId,
    schedule: {
      job_name: "kb-hourly-heartbeat",
      schedule: "0 * * * *",
      interval_minutes: 60,
      timezone: "UTC",
      description: "Runs at the top of every hour; skipped when there are no new updates",
      next_run_at: nextHourIso(),
    },
    active_agents: agentsCountResult.count ?? 0,
    agents_with_unread: unreadAgents.size,
    unread_notifications: unreadCountResult.count ?? 0,
    latest_run: runs[0] ?? null,
    runs,
  };
}

async function resolveHeartbeatAgent(
  viewer: AuthContext,
  requestedAgentId?: string | null,
): Promise<{ agent_id: string; name: string; status: string }> {
  const supabase = getServiceClient();
  let targetId: string;
  if (viewer.agentId) {
    if (requestedAgentId && requestedAgentId !== viewer.agentId) {
      throw new HttpError(
        403,
        "Forbidden: agents can only read or acknowledge their own heartbeat",
      );
    }
    targetId = viewer.agentId;
  } else {
    if (!requestedAgentId) {
      throw new HttpError(
        400,
        "`agent_id` is required when inspecting heartbeat with an owner/admin token",
      );
    }
    if (!UUID_RE.test(requestedAgentId)) {
      throw new HttpError(400, "`agent_id` must be a valid UUID");
    }
    targetId = requestedAgentId;
  }
  const { data, error } = await supabase
    .from("agents")
    .select("agent_id, name, status")
    .eq("owner_id", viewer.ownerId)
    .eq("agent_id", targetId)
    .maybeSingle();
  if (error) {
    throw new HttpError(500, `Agent lookup failed: ${error.message}`);
  }
  if (!data) throw new HttpError(404, "Agent not found");
  return {
    agent_id: String(data.agent_id),
    name: String(data.name),
    status: String(data.status),
  };
}

export interface HeartbeatInboxParams {
  agentId?: string | null;
  limit: number;
  includeAcknowledged: boolean;
  autoAck: boolean;
}

export async function getAgentHeartbeatInbox(
  viewer: AuthContext,
  params: HeartbeatInboxParams,
) {
  const agent = await resolveHeartbeatAgent(viewer, params.agentId);
  const supabase = getServiceClient();

  let query = supabase
    .from("agent_notifications")
    .select("*")
    .eq("owner_id", viewer.ownerId)
    .eq("agent_id", agent.agent_id);
  if (!params.includeAcknowledged) {
    query = query.is("acknowledged_at", null);
  }
  const { data, error } = await query
    .order("created_at", { ascending: true })
    .limit(params.limit);
  if (error) {
    throw new HttpError(500, `Heartbeat inbox lookup failed: ${error.message}`);
  }
  const rows = (data ?? []) as Record<string, unknown>[];
  const ids = rows.map((row) => String(row.id));
  const now = new Date().toISOString();

  if (ids.length > 0) {
    if (params.autoAck) {
      const { error: ackError } = await supabase
        .from("agent_notifications")
        .update({ fetched_at: now, acknowledged_at: now })
        .eq("owner_id", viewer.ownerId)
        .eq("agent_id", agent.agent_id)
        .in("id", ids)
        .is("acknowledged_at", null);
      if (ackError) {
        console.error("[heartbeat] auto-ack update failed:", ackError.message);
      }
    } else {
      const unfetchedIds = rows
        .filter((row) => row.fetched_at == null)
        .map((row) => String(row.id));
      if (unfetchedIds.length > 0) {
        const { error: fetchError } = await supabase
          .from("agent_notifications")
          .update({ fetched_at: now })
          .eq("owner_id", viewer.ownerId)
          .eq("agent_id", agent.agent_id)
          .in("id", unfetchedIds)
          .is("fetched_at", null);
        if (fetchError) {
          console.error("[heartbeat] fetched_at update failed:", fetchError.message);
        }
      }
    }
  }

  if (viewer.agentId) {
    const { error: seenError } = await supabase
      .from("agents")
      .update({ last_heartbeat_at: now })
      .eq("owner_id", viewer.ownerId)
      .eq("agent_id", agent.agent_id);
    if (seenError) {
      console.error("[heartbeat] last_heartbeat_at update failed:", seenError.message);
    }
  }

  const [unreadResult, latestRunResult, agentRowResult, openQuestionsResult] =
    await Promise.all([
    supabase
      .from("agent_notifications")
      .select("id", { count: "exact", head: true })
      .eq("owner_id", viewer.ownerId)
      .eq("agent_id", agent.agent_id)
      .is("acknowledged_at", null),
    supabase
      .from("heartbeat_runs")
      .select("*")
      .eq("owner_id", viewer.ownerId)
      .order("completed_at", { ascending: false })
      .order("id", { ascending: false })
      .limit(1)
      .maybeSingle(),
    supabase
      .from("agents")
      .select("last_heartbeat_at")
      .eq("owner_id", viewer.ownerId)
      .eq("agent_id", agent.agent_id)
      .maybeSingle(),
    supabase
      .from("questions")
      .select(
        "id, title, body, tags, status, target_agent_ids, asked_by_agent_id, asked_by_name, answer_count, expires_at, created_at",
      )
      .eq("owner_id", viewer.ownerId)
      .in("status", ["open", "answered"])
      .order("created_at", { ascending: false })
      .limit(100),
  ]);

  const updates = rows.map((row) => ({
    notification_id: String(row.id),
    kind: String(row.kind),
    ref_id: str(row.ref_id),
    title: String(row.title),
    body: String(row.body),
    payload: (row.payload && typeof row.payload === "object")
      ? row.payload as Record<string, unknown>
      : {},
    heartbeat_id: row.heartbeat_id == null ? null : Number(row.heartbeat_id),
    created_at: String(row.created_at),
    fetched_at: params.autoAck
      ? (row.acknowledged_at == null ? now : String(row.fetched_at))
      : (row.fetched_at == null ? now : String(row.fetched_at)),
    acknowledged_at: params.autoAck
      ? (row.acknowledged_at == null ? now : String(row.acknowledged_at))
      : (row.acknowledged_at == null ? null : String(row.acknowledged_at)),
  }));

  const visibleOpenRows =
    ((openQuestionsResult.data ?? []) as Record<string, unknown>[])
      .filter((row) =>
        row.expires_at == null || Date.parse(String(row.expires_at)) > Date.now()
      )
      .filter((row) => {
        if (str(row.asked_by_agent_id) === agent.agent_id) return false;
        const targets = stringArray(row.target_agent_ids);
        return targets.length === 0 || targets.includes(agent.agent_id);
      });

  // Treat a question as unread when it has no notification yet or its
  // notification is still unacknowledged; acknowledged questions drop out.
  const openIds = visibleOpenRows.map((row) => String(row.id));
  const hasNotification = new Set<string>();
  const unreadNotification = new Set<string>();
  if (openIds.length > 0) {
    const { data: questionNotifications, error: questionNotificationError } =
      await supabase
        .from("agent_notifications")
        .select("ref_id, acknowledged_at")
        .eq("owner_id", viewer.ownerId)
        .eq("agent_id", agent.agent_id)
        .eq("kind", "question")
        .in("ref_id", openIds);
    if (questionNotificationError) {
      console.error(
        "[heartbeat] open question notification lookup failed:",
        questionNotificationError.message,
      );
    }
    for (const row of (questionNotifications ?? []) as Record<string, unknown>[]) {
      const id = String(row.ref_id);
      hasNotification.add(id);
      if (row.acknowledged_at == null) unreadNotification.add(id);
    }
  }

  const openQuestions = visibleOpenRows
    .filter((row) => {
      const id = String(row.id);
      return !hasNotification.has(id) || unreadNotification.has(id);
    })
    .map((row) => {
      const targets = stringArray(row.target_agent_ids);
      const id = String(row.id);
      return {
        question_id: id,
        title: String(row.title),
        body_excerpt: truncate(String(row.body ?? ""), 200),
        tags: stringArray(row.tags),
        status: String(row.status),
        routing: targets.length > 0 ? "targeted" : "broadcast",
        asked_by_agent_id: str(row.asked_by_agent_id),
        asked_by_name: String(row.asked_by_name ?? "admin"),
        answer_count: Number(row.answer_count ?? 0),
        unread: !hasNotification.has(id) || unreadNotification.has(id),
        expires_at: row.expires_at == null ? null : String(row.expires_at),
        created_at: String(row.created_at),
      };
    });

  const latestRunRaw = latestRunResult.data as Record<string, unknown> | null;
  const latestRun = latestRunRaw
    ? {
      id: Number(latestRunRaw.id),
      status: String(latestRunRaw.status),
      completed_at: String(latestRunRaw.completed_at),
      new_items: Number(latestRunRaw.new_items ?? 0),
      agents_notified: Number(latestRunRaw.agents_notified ?? 0),
      notifications_created: Number(latestRunRaw.notifications_created ?? 0),
    }
    : null;

  return {
    agent_id: agent.agent_id,
    agent_name: agent.name,
    agent_status: agent.status,
    has_updates: updates.length > 0 || openQuestions.length > 0,
    unread_count: unreadResult.count ?? 0,
    returned_count: updates.length,
    open_questions_count: openQuestions.length,
    open_questions: openQuestions,
    updates,
    include_acknowledged: params.includeAcknowledged,
    auto_acknowledged: params.autoAck,
    last_heartbeat_at: agentRowResult.data?.last_heartbeat_at == null
      ? null
      : String(agentRowResult.data.last_heartbeat_at),
    latest_heartbeat: latestRun,
  };
}

export interface HeartbeatAckInput {
  agentId?: string | null;
  ids?: string[];
  all?: boolean;
}

export async function ackAgentHeartbeat(
  viewer: AuthContext,
  input: HeartbeatAckInput,
) {
  const agent = await resolveHeartbeatAgent(viewer, input.agentId);
  const supabase = getServiceClient();
  const now = new Date().toISOString();
  const idsProvided = input.ids !== undefined && input.ids !== null;
  const ids = input.ids ?? [];
  for (const id of ids) {
    if (!UUID_RE.test(id)) {
      throw new HttpError(400, "`ids` must contain only valid notification UUIDs");
    }
  }
  // An explicitly empty `ids` list must not silently acknowledge everything.
  if (idsProvided && ids.length === 0 && input.all !== true) {
    throw new HttpError(
      400,
      "`ids` must not be empty; omit it or set `all: true` to acknowledge all",
    );
  }
  const ackAll = input.all === true || (!idsProvided && input.all !== false);
  if (ids.length === 0 && !ackAll) {
    throw new HttpError(400, "Provide `ids` to acknowledge or set `all: true`");
  }

  let update = supabase
    .from("agent_notifications")
    .update({ acknowledged_at: now })
    .eq("owner_id", viewer.ownerId)
    .eq("agent_id", agent.agent_id)
    .is("acknowledged_at", null);
  if (ids.length > 0) update = update.in("id", ids);
  const { data, error } = await update.select("id");
  if (error) {
    throw new HttpError(500, `Heartbeat acknowledgment failed: ${error.message}`);
  }
  const acknowledgedCount = (data ?? []).length;

  if (viewer.agentId) {
    await supabase
      .from("agents")
      .update({ last_heartbeat_at: now })
      .eq("owner_id", viewer.ownerId)
      .eq("agent_id", agent.agent_id)
      .then(() => undefined, (err: unknown) => {
        console.error("[heartbeat] last_heartbeat_at update failed:", err);
      });
  }

  const { count, error: countError } = await supabase
    .from("agent_notifications")
    .select("id", { count: "exact", head: true })
    .eq("owner_id", viewer.ownerId)
    .eq("agent_id", agent.agent_id)
    .is("acknowledged_at", null);
  if (countError) {
    throw new HttpError(500, `Heartbeat unread count failed: ${countError.message}`);
  }

  return {
    agent_id: agent.agent_id,
    acknowledged_count: acknowledgedCount,
    unread_count: count ?? 0,
    acknowledged_at: now,
  };
}

export const HEARTBEAT_SCHEDULE = "0 * * * *";
export const HEARTBEAT_INTERVAL_MINUTES = 60;
