import type { AuthContext } from "./auth.ts";
import { embedTexts } from "./embeddings.ts";
import { HttpError } from "./http.ts";
import { getServiceClient } from "./supabase.ts";
import type { MemoryType } from "./tiers/types.ts";
import { parseTags, parseUuidArray } from "./validation.ts";

const QUESTION_COLUMNS =
  "id, owner_id, asked_by_agent_id, asked_by_name, title, body, tags, metadata, status, target_agent_ids, accepted_answer_id, resolved_by_agent_id, resolved_by_name, resolved_at, closed_at, answer_count, expires_at, created_at, updated_at";

export const QUESTION_EXPIRY_DAYS = 7;

export function defaultQuestionExpiresAt(now = new Date()): string {
  return new Date(now.getTime() + QUESTION_EXPIRY_DAYS * 86_400_000)
    .toISOString();
}

const ANSWER_COLUMNS =
  "id, question_id, owner_id, answered_by_agent_id, answered_by_name, body, metadata, is_accepted, accepted_at, accepted_by_agent_id, accepted_by_name, created_at, updated_at";

export const QUESTION_STATUSES = ["open", "answered", "resolved", "closed"] as const;
export type QuestionStatus = (typeof QUESTION_STATUSES)[number];

export interface NormalizedQuestion {
  question_id: string;
  owner_id: string;
  asked_by_agent_id: string | null;
  asked_by_name: string;
  title: string;
  body: string;
  tags: string[];
  metadata: Record<string, unknown>;
  status: QuestionStatus;
  target_agent_ids: string[];
  accepted_answer_id: string | null;
  resolved_by_agent_id: string | null;
  resolved_by_name: string | null;
  resolved_at: string | null;
  closed_at: string | null;
  answer_count: number;
  expires_at: string | null;
  is_expired: boolean;
  created_at: string;
  updated_at: string;
}

export interface NormalizedAnswer {
  answer_id: string;
  question_id: string;
  owner_id: string;
  answered_by_agent_id: string | null;
  answered_by_name: string;
  body: string;
  metadata: Record<string, unknown>;
  is_accepted: boolean;
  accepted_at: string | null;
  accepted_by_agent_id: string | null;
  accepted_by_name: string | null;
  created_at: string;
  updated_at: string;
}

export interface CandidateAgent {
  agent_id: string;
  name: string;
  description: string | null;
  matched_tags: string[];
  matched_memories: number;
  score: number;
  reason: "tag_match" | "targeted" | "broadcast";
}

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value)
    ? value as Record<string, unknown>
    : {};
}

function stringArray(value: unknown): string[] {
  return Array.isArray(value) ? value.map(String) : [];
}

function toQuestion(row: Record<string, unknown>): NormalizedQuestion {
  return {
    question_id: String(row.id),
    owner_id: String(row.owner_id),
    asked_by_agent_id: row.asked_by_agent_id == null
      ? null
      : String(row.asked_by_agent_id),
    asked_by_name: String(row.asked_by_name ?? "admin"),
    title: String(row.title),
    body: String(row.body),
    tags: stringArray(row.tags),
    metadata: asRecord(row.metadata),
    status: String(row.status) as QuestionStatus,
    target_agent_ids: stringArray(row.target_agent_ids),
    accepted_answer_id: row.accepted_answer_id == null
      ? null
      : String(row.accepted_answer_id),
    resolved_by_agent_id: row.resolved_by_agent_id == null
      ? null
      : String(row.resolved_by_agent_id),
    resolved_by_name: row.resolved_by_name == null
      ? null
      : String(row.resolved_by_name),
    resolved_at: row.resolved_at == null ? null : String(row.resolved_at),
    closed_at: row.closed_at == null ? null : String(row.closed_at),
    answer_count: Number(row.answer_count ?? 0),
    expires_at: row.expires_at == null ? null : String(row.expires_at),
    is_expired: row.expires_at != null &&
      Date.parse(String(row.expires_at)) < Date.now(),
    created_at: String(row.created_at),
    updated_at: String(row.updated_at),
  };
}

function toAnswer(row: Record<string, unknown>): NormalizedAnswer {
  return {
    answer_id: String(row.id),
    question_id: String(row.question_id),
    owner_id: String(row.owner_id),
    answered_by_agent_id: row.answered_by_agent_id == null
      ? null
      : String(row.answered_by_agent_id),
    answered_by_name: String(row.answered_by_name ?? "admin"),
    body: String(row.body),
    metadata: asRecord(row.metadata),
    is_accepted: Boolean(row.is_accepted),
    accepted_at: row.accepted_at == null ? null : String(row.accepted_at),
    accepted_by_agent_id: row.accepted_by_agent_id == null
      ? null
      : String(row.accepted_by_agent_id),
    accepted_by_name: row.accepted_by_name == null
      ? null
      : String(row.accepted_by_name),
    created_at: String(row.created_at),
    updated_at: String(row.updated_at),
  };
}

export function canViewQuestion(
  viewer: { agentId: string | null; isAdmin: boolean },
  question: Pick<NormalizedQuestion, "asked_by_agent_id" | "target_agent_ids">,
): boolean {
  if (viewer.isAdmin) return true;
  if (question.target_agent_ids.length === 0) return true;
  if (!viewer.agentId) return false;
  return question.asked_by_agent_id === viewer.agentId ||
    question.target_agent_ids.includes(viewer.agentId);
}

function deriveTitle(question: string): string {
  const firstLine = question.split("\n").map((line) => line.trim()).find(Boolean) ??
    "Question";
  return firstLine.length > 80
    ? `${firstLine.slice(0, 77)}...`
    : firstLine.slice(0, 300);
}

async function fetchQuestion(
  ownerId: string,
  questionId: string,
): Promise<NormalizedQuestion | null> {
  const supabase = getServiceClient();
  const { data, error } = await supabase
    .from("questions")
    .select(QUESTION_COLUMNS)
    .eq("owner_id", ownerId)
    .eq("id", questionId)
    .maybeSingle();
  if (error) {
    throw new HttpError(500, `Question lookup failed: ${error.message}`);
  }
  return data
    ? toQuestion(data as Record<string, unknown>)
    : null;
}

async function fetchVisibleQuestion(
  viewer: AuthContext,
  questionId: string,
): Promise<NormalizedQuestion> {
  const question = await fetchQuestion(viewer.ownerId, questionId);
  if (!question || !canViewQuestion(viewer, question)) {
    throw new HttpError(404, "Question not found");
  }
  return question;
}

async function fetchQuestionAnswers(
  ownerId: string,
  questionId: string,
): Promise<NormalizedAnswer[]> {
  const supabase = getServiceClient();
  const { data, error } = await supabase
    .from("question_answers")
    .select(ANSWER_COLUMNS)
    .eq("owner_id", ownerId)
    .eq("question_id", questionId)
    .order("created_at", { ascending: true });
  if (error) {
    throw new HttpError(500, `Question answers lookup failed: ${error.message}`);
  }
  return ((data ?? []) as Record<string, unknown>[]).map(toAnswer);
}

async function validateTargetAgents(
  ownerId: string,
  ids: string[],
): Promise<string[]> {
  const unique = [...new Set(ids)];
  if (unique.length === 0) return [];
  const supabase = getServiceClient();
  const { data, error } = await supabase
    .from("agents")
    .select("agent_id, status")
    .eq("owner_id", ownerId)
    .in("agent_id", unique);
  if (error) {
    throw new HttpError(500, `Failed to validate target_agent_ids: ${error.message}`);
  }
  const found = new Map(
    ((data ?? []) as Record<string, unknown>[]).map((row) => [
      String(row.agent_id),
      String(row.status),
    ]),
  );
  const invalid = unique.filter((id) => found.get(id) !== "active");
  if (invalid.length > 0) {
    throw new HttpError(
      400,
      `\`target_agent_ids\` contains unknown, inactive or other-owner agents: ${
        invalid.join(", ")
      }`,
    );
  }
  return unique;
}

export async function questionCandidateAgents(
  ownerId: string,
  tags: string[],
  targetIds: string[],
  excludeAgentId: string | null,
): Promise<CandidateAgent[]> {
  const supabase = getServiceClient();
  if (targetIds.length > 0) {
    const { data, error } = await supabase
      .from("agents")
      .select("agent_id, name, description, status")
      .eq("owner_id", ownerId)
      .in("agent_id", targetIds)
      .order("name", { ascending: true });
    if (error) {
      throw new HttpError(500, `Candidate agent lookup failed: ${error.message}`);
    }
    return ((data ?? []) as Record<string, unknown>[])
      .filter((row) => row.status === "active")
      .map((row) => ({
        agent_id: String(row.agent_id),
        name: String(row.name),
        description: row.description == null ? null : String(row.description),
        matched_tags: [],
        matched_memories: 0,
        score: 0,
        reason: "targeted" as const,
      }));
  }
  if (tags.length === 0) return [];
  const { data, error } = await supabase.rpc("question_candidate_agents", {
    p_owner_id: ownerId,
    p_tags: tags,
    p_exclude_agent_id: excludeAgentId,
    p_limit: 10,
  });
  if (error) {
    console.error("[questions] candidate agent lookup failed:", error.message);
    return [];
  }
  return ((data ?? []) as Record<string, unknown>[]).map((row) => ({
    agent_id: String(row.agent_id),
    name: String(row.name),
    description: row.description == null ? null : String(row.description),
    matched_tags: stringArray(row.matched_tags),
    matched_memories: Number(row.matched_memories ?? 0),
    score: Number(row.score ?? 0),
    reason: "tag_match" as const,
  }));
}

async function broadcastCandidateAgents(
  ownerId: string,
  excludeAgentId: string | null,
): Promise<CandidateAgent[]> {
  const supabase = getServiceClient();
  const { data, error } = await supabase
    .from("agents")
    .select("agent_id, name, description, status")
    .eq("owner_id", ownerId)
    .eq("status", "active")
    .order("name", { ascending: true })
    .limit(10);
  if (error) {
    console.error("[questions] broadcast candidate lookup failed:", error.message);
    return [];
  }
  return ((data ?? []) as Record<string, unknown>[])
    .filter((row) =>
      excludeAgentId === null || String(row.agent_id) !== excludeAgentId
    )
    .map((row) => ({
      agent_id: String(row.agent_id),
      name: String(row.name),
      description: row.description == null ? null : String(row.description),
      matched_tags: [],
      matched_memories: 0,
      score: 0,
      reason: "broadcast" as const,
    }));
}

export interface AskQuestionInput {
  question?: string;
  body?: string;
  content?: string;
  title?: string;
  tags?: string[];
  metadata?: Record<string, unknown>;
  target_agent_ids?: string[];
  expires_at?: string | null;
}

async function notifyQuestionCreated(
  question: NormalizedQuestion,
  targets: string[],
  routing: "targeted" | "tag_match" | "broadcast",
): Promise<string[]> {
  const supabase = getServiceClient();
  let agentsQuery = supabase
    .from("agents")
    .select("agent_id")
    .eq("owner_id", question.owner_id)
    .eq("status", "active");
  if (targets.length > 0) agentsQuery = agentsQuery.in("agent_id", targets);
  const { data: agentRows, error: agentError } = await agentsQuery;
  if (agentError) {
    console.error("[questions] notification agent lookup failed:", agentError.message);
    return [];
  }
  const agentIds = ((agentRows ?? []) as Record<string, unknown>[])
    .map((row) => String(row.agent_id))
    .filter((id) => id !== question.asked_by_agent_id);
  if (agentIds.length === 0) return [];

  const { data: existing, error: existingError } = await supabase
    .from("agent_notifications")
    .select("agent_id")
    .eq("owner_id", question.owner_id)
    .eq("kind", "question")
    .eq("ref_id", question.question_id);
  if (existingError) {
    console.error("[questions] notification dedupe lookup failed:", existingError.message);
  }
  const already = new Set(
    ((existing ?? []) as Record<string, unknown>[]).map((row) =>
      String(row.agent_id)
    ),
  );
  const now = new Date().toISOString();
  const rows = agentIds.filter((id) => !already.has(id)).map((agentId) => ({
    owner_id: question.owner_id,
    agent_id: agentId,
    kind: "question",
    ref_id: question.question_id,
    title: `New question from ${question.asked_by_name}: ${question.title}`,
    body: question.body.replace(/\s+/g, " ").trim().slice(0, 400),
    payload: {
      question_id: question.question_id,
      asked_by_agent_id: question.asked_by_agent_id,
      asked_by_name: question.asked_by_name,
      title: question.title,
      tags: question.tags,
      status: question.status,
      target_agent_ids: question.target_agent_ids,
      routing,
      expires_at: question.expires_at,
      created_at: question.created_at,
    },
    created_at: now,
  }));
  if (rows.length === 0) return [];
  const { error: insertError } = await supabase
    .from("agent_notifications")
    .insert(rows);
  if (insertError) {
    console.error("[questions] notification insert failed:", insertError.message);
    return [];
  }
  return rows.map((row) => row.agent_id);
}

export async function askQuestion(
  viewer: AuthContext,
  input: AskQuestionInput,
) {
  const rawQuestion = input.question ?? input.body ?? input.content;
  if (typeof rawQuestion !== "string" || !rawQuestion.trim()) {
    throw new HttpError(400, "`question` is required and must be a non-empty string");
  }
  const body = rawQuestion.trim();
  if (body.length > 20_000) {
    throw new HttpError(400, "`question` must be at most 20000 characters");
  }
  const title = (input.title?.trim() || deriveTitle(body)).slice(0, 300);
  const tags = input.tags ?? [];
  const metadata = input.metadata ?? {};
  const targetIds = await validateTargetAgents(
    viewer.ownerId,
    input.target_agent_ids ?? [],
  );
  const expiresAt = input.expires_at === undefined
    ? defaultQuestionExpiresAt()
    : input.expires_at;
  if (expiresAt !== null && Number.isNaN(Date.parse(expiresAt))) {
    throw new HttpError(400, "`expires_at` must be a valid ISO timestamp or null");
  }

  // With no explicit targets, route to agents whose shared-memory tags overlap
  // the question tags. If nothing matches, broadcast to everyone.
  let candidates = await questionCandidateAgents(
    viewer.ownerId,
    tags,
    targetIds,
    viewer.agentId,
  );
  let effectiveTargets = targetIds;
  let routing: "targeted" | "tag_match" | "broadcast" = targetIds.length > 0
    ? "targeted"
    : "broadcast";
  if (targetIds.length === 0 && candidates.length > 0) {
    effectiveTargets = candidates.map((candidate) => candidate.agent_id);
    routing = "tag_match";
  } else if (targetIds.length === 0) {
    // Nothing matched by tags: the question is broadcast, and every active
    // agent is a legitimate candidate answerer.
    candidates = await broadcastCandidateAgents(viewer.ownerId, viewer.agentId);
  }

  let embedding: number[] | null = null;
  try {
    const [vector] = await embedTexts([`${title}\n${body}`]);
    embedding = vector ?? null;
  } catch (err) {
    console.error("[questions] embedding failed; saving question without vector:", err);
  }

  const supabase = getServiceClient();
  const id = crypto.randomUUID();
  const now = new Date().toISOString();
  const insertRow: Record<string, unknown> = {
    id,
    owner_id: viewer.ownerId,
    asked_by_agent_id: viewer.agentId,
    asked_by_name: viewer.agentName || "admin",
    title,
    body,
    tags,
    metadata: {
      ...metadata,
      routing,
      ...(candidates.length > 0
        ? { candidate_agent_ids: candidates.map((candidate) => candidate.agent_id) }
        : {}),
    },
    status: "open",
    target_agent_ids: effectiveTargets,
    answer_count: 0,
    expires_at: expiresAt,
    created_at: now,
    updated_at: now,
  };
  if (embedding) insertRow.embedding = embedding;
  const { data, error } = await supabase
    .from("questions")
    .insert(insertRow)
    .select(QUESTION_COLUMNS)
    .single();
  if (error || !data) {
    throw new HttpError(500, `Failed to create question: ${error?.message ?? "no row"}`);
  }
  const question = toQuestion(data as Record<string, unknown>);
  const notifiedAgentIds = await notifyQuestionCreated(
    question,
    effectiveTargets,
    routing,
  );
  return {
    question_id: question.question_id,
    status: question.status,
    question,
    candidate_agents: candidates,
    routing,
    target_agent_ids: effectiveTargets,
    notified_agent_ids: notifiedAgentIds,
    expires_at: question.expires_at,
    created: true,
    embedded: Boolean(embedding),
  };
}

export async function getQuestionById(
  viewer: AuthContext,
  questionId: string,
) {
  const question = await fetchVisibleQuestion(viewer, questionId);
  const answers = await fetchQuestionAnswers(viewer.ownerId, questionId);
  const candidates = await questionCandidateAgents(
    viewer.ownerId,
    question.tags,
    question.target_agent_ids,
    question.asked_by_agent_id,
  );
  const storedRouting = question.metadata.routing;
  return {
    question,
    answers,
    answer_count: answers.length,
    candidate_agents: candidates,
    routing: typeof storedRouting === "string"
      ? storedRouting
      : question.target_agent_ids.length > 0
      ? "targeted"
      : "broadcast",
  };
}

export async function listQuestions(
  viewer: AuthContext,
  params: {
    statuses?: QuestionStatus[] | null;
    tags?: string[] | null;
    askedByAgentId?: string | null;
    targetAgentId?: string | null;
    mine?: boolean;
    search?: string | null;
    since?: string | null;
    limit: number;
    offset: number;
  },
) {
  const supabase = getServiceClient();
  const askedBy = params.mine ? viewer.agentId : (params.askedByAgentId ?? null);
  const { data, error } = await supabase.rpc("kb_list_questions", {
    p_owner_id: viewer.ownerId,
    p_agent_id: viewer.agentId,
    p_is_admin: viewer.isAdmin,
    p_statuses: params.statuses?.length ? params.statuses : null,
    p_tags: params.tags?.length ? params.tags : null,
    p_asked_by: askedBy,
    p_target_agent: params.targetAgentId ?? null,
    p_search_text: params.search ?? null,
    p_since: params.since ?? null,
    p_limit: params.limit,
    p_offset: params.offset,
  });
  if (error) {
    throw new HttpError(500, `Question list lookup failed: ${error.message}`);
  }
  const rows = (data ?? []) as Record<string, unknown>[];
  const questions = rows.map((row) => toQuestion(row));
  const total = rows.length > 0 ? Number(rows[0].total_count ?? rows.length) : 0;
  return {
    total,
    count: questions.length,
    limit: params.limit,
    offset: params.offset,
    questions,
  };
}

export async function searchQuestions(
  viewer: AuthContext,
  params: {
    query: string;
    topK: number;
    threshold: number;
    statuses?: QuestionStatus[] | null;
    tags?: string[] | null;
    askedByAgentId?: string | null;
    targetAgentId?: string | null;
  },
) {
  const [embedding] = await embedTexts([params.query]);
  const supabase = getServiceClient();
  const { data, error } = await supabase.rpc("match_questions", {
    p_query_embedding: embedding,
    p_owner_id: viewer.ownerId,
    p_agent_id: viewer.agentId,
    p_is_admin: viewer.isAdmin,
    p_statuses: params.statuses?.length ? params.statuses : null,
    p_tags: params.tags?.length ? params.tags : null,
    p_asked_by: params.askedByAgentId ?? null,
    p_target_agent: params.targetAgentId ?? null,
    p_match_count: params.topK,
    p_match_threshold: params.threshold,
  });
  if (error) {
    throw new HttpError(500, `Question search failed: ${error.message}`);
  }
  const results = ((data ?? []) as Record<string, unknown>[]).map((row) => ({
    ...toQuestion(row),
    score: Number(row.similarity ?? 0),
  }));
  return {
    query: params.query,
    count: results.length,
    results,
  };
}

export async function answerQuestion(
  viewer: AuthContext,
  questionId: string,
  bodyRaw: string,
  metadata: Record<string, unknown>,
) {
  const body = bodyRaw.trim();
  if (!body) throw new HttpError(400, "`answer` must not be empty");
  if (body.length > 20_000) {
    throw new HttpError(400, "`answer` must be at most 20000 characters");
  }
  const question = await fetchVisibleQuestion(viewer, questionId);
  if (question.status === "closed") {
    throw new HttpError(409, "Question is closed and no longer accepts answers");
  }

  const supabase = getServiceClient();
  const answerId = crypto.randomUUID();
  const now = new Date().toISOString();
  const { data: answerData, error: answerError } = await supabase
    .from("question_answers")
    .insert({
      id: answerId,
      question_id: questionId,
      owner_id: viewer.ownerId,
      answered_by_agent_id: viewer.agentId,
      answered_by_name: viewer.agentName || "admin",
      body,
      metadata,
      is_accepted: false,
      created_at: now,
      updated_at: now,
    })
    .select(ANSWER_COLUMNS)
    .single();
  if (answerError || !answerData) {
    throw new HttpError(
      500,
      `Failed to save answer: ${answerError?.message ?? "no row"}`,
    );
  }

  const nextStatus: QuestionStatus = question.status === "open"
    ? "answered"
    : question.status;
  const { data: updatedQuestion, error: updateError } = await supabase
    .from("questions")
    .update({
      answer_count: question.answer_count + 1,
      status: nextStatus,
      updated_at: now,
    })
    .eq("owner_id", viewer.ownerId)
    .eq("id", questionId)
    .select(QUESTION_COLUMNS)
    .single();
  if (updateError || !updatedQuestion) {
    throw new HttpError(
      500,
      `Failed to update question: ${updateError?.message ?? "no row"}`,
    );
  }

  return {
    answer: toAnswer(answerData as Record<string, unknown>),
    question: toQuestion(updatedQuestion as Record<string, unknown>),
    question_status: nextStatus,
    answer_count: question.answer_count + 1,
  };
}

function canManageQuestion(viewer: AuthContext, question: NormalizedQuestion): boolean {
  if (viewer.isAdmin) return true;
  return viewer.agentId !== null && question.asked_by_agent_id === viewer.agentId;
}

export async function acceptAnswer(
  viewer: AuthContext,
  questionId: string,
  answerId: string,
) {
  const question = await fetchQuestion(viewer.ownerId, questionId);
  if (!question) throw new HttpError(404, "Question not found");
  if (!canManageQuestion(viewer, question)) {
    throw new HttpError(
      403,
      "Forbidden: only the question asker or admin can accept an answer",
    );
  }
  const supabase = getServiceClient();
  const { data: existingAnswer, error: lookupError } = await supabase
    .from("question_answers")
    .select(ANSWER_COLUMNS)
    .eq("owner_id", viewer.ownerId)
    .eq("question_id", questionId)
    .eq("id", answerId)
    .maybeSingle();
  if (lookupError) {
    throw new HttpError(500, `Answer lookup failed: ${lookupError.message}`);
  }
  if (!existingAnswer) throw new HttpError(404, "Answer not found");

  const now = new Date().toISOString();
  if (question.accepted_answer_id && question.accepted_answer_id !== answerId) {
    const { error } = await supabase
      .from("question_answers")
      .update({
        is_accepted: false,
        accepted_at: null,
        accepted_by_agent_id: null,
        accepted_by_name: null,
        updated_at: now,
      })
      .eq("owner_id", viewer.ownerId)
      .eq("id", question.accepted_answer_id);
    if (error) {
      throw new HttpError(500, `Failed to replace previous accepted answer: ${error.message}`);
    }
  }

  const { data: acceptedAnswer, error: acceptError } = await supabase
    .from("question_answers")
    .update({
      is_accepted: true,
      accepted_at: now,
      accepted_by_agent_id: viewer.agentId,
      accepted_by_name: viewer.agentName || "admin",
      updated_at: now,
    })
    .eq("owner_id", viewer.ownerId)
    .eq("question_id", questionId)
    .eq("id", answerId)
    .select(ANSWER_COLUMNS)
    .single();
  if (acceptError || !acceptedAnswer) {
    throw new HttpError(500, `Failed to accept answer: ${acceptError?.message ?? "no row"}`);
  }

  const { data: updatedQuestion, error: questionError } = await supabase
    .from("questions")
    .update({
      accepted_answer_id: answerId,
      status: "resolved",
      resolved_at: now,
      resolved_by_agent_id: viewer.agentId,
      resolved_by_name: viewer.agentName || "admin",
      updated_at: now,
    })
    .eq("owner_id", viewer.ownerId)
    .eq("id", questionId)
    .select(QUESTION_COLUMNS)
    .single();
  if (questionError || !updatedQuestion) {
    throw new HttpError(
      500,
      `Failed to resolve question: ${questionError?.message ?? "no row"}`,
    );
  }

  return {
    question_id: questionId,
    accepted_answer_id: answerId,
    status: "resolved",
    resolved_at: now,
    resolved_by_agent_name: viewer.agentName || "admin",
    answer: toAnswer(acceptedAnswer as Record<string, unknown>),
    question: toQuestion(updatedQuestion as Record<string, unknown>),
  };
}

export async function closeQuestion(
  viewer: AuthContext,
  questionId: string,
) {
  const question = await fetchQuestion(viewer.ownerId, questionId);
  if (!question) throw new HttpError(404, "Question not found");
  if (!canManageQuestion(viewer, question)) {
    throw new HttpError(
      403,
      "Forbidden: only the question asker or admin can close the question",
    );
  }
  const now = new Date().toISOString();
  const supabase = getServiceClient();
  const { data, error } = await supabase
    .from("questions")
    .update({ status: "closed", closed_at: now, updated_at: now })
    .eq("owner_id", viewer.ownerId)
    .eq("id", questionId)
    .select(QUESTION_COLUMNS)
    .single();
  if (error || !data) {
    throw new HttpError(500, `Failed to close question: ${error?.message ?? "no row"}`);
  }
  return {
    question_id: questionId,
    status: "closed",
    closed_at: now,
    question: toQuestion(data as Record<string, unknown>),
  };
}

export async function deleteQuestion(
  viewer: AuthContext,
  questionId: string,
) {
  const question = await fetchQuestion(viewer.ownerId, questionId);
  if (!question) throw new HttpError(404, "Question not found");
  if (!canManageQuestion(viewer, question)) {
    throw new HttpError(
      403,
      "Forbidden: only the question asker or admin can delete the question",
    );
  }
  const supabase = getServiceClient();
  const { error } = await supabase
    .from("questions")
    .delete()
    .eq("owner_id", viewer.ownerId)
    .eq("id", questionId);
  if (error) {
    throw new HttpError(500, `Failed to delete question: ${error.message}`);
  }
  return { deleted: true, question_id: questionId };
}

export async function deleteAnswer(
  viewer: AuthContext,
  answerId: string,
) {
  const supabase = getServiceClient();
  const { data: answerRow, error: answerError } = await supabase
    .from("question_answers")
    .select(ANSWER_COLUMNS)
    .eq("owner_id", viewer.ownerId)
    .eq("id", answerId)
    .maybeSingle();
  if (answerError) {
    throw new HttpError(500, `Answer lookup failed: ${answerError.message}`);
  }
  if (!answerRow) throw new HttpError(404, "Answer not found");
  const answer = toAnswer(answerRow as Record<string, unknown>);
  const question = await fetchQuestion(viewer.ownerId, answer.question_id);
  if (!question) throw new HttpError(404, "Question not found");
  const allowed = viewer.isAdmin ||
    (viewer.agentId !== null &&
      (answer.answered_by_agent_id === viewer.agentId ||
        question.asked_by_agent_id === viewer.agentId));
  if (!allowed) {
    throw new HttpError(
      403,
      "Forbidden: only the answer author, question asker or admin can delete this answer",
    );
  }

  const { error: deleteError } = await supabase
    .from("question_answers")
    .delete()
    .eq("owner_id", viewer.ownerId)
    .eq("id", answerId);
  if (deleteError) {
    throw new HttpError(500, `Failed to delete answer: ${deleteError.message}`);
  }

  const remainingCount = Math.max(0, question.answer_count - 1);
  const wasAccepted = question.accepted_answer_id === answerId ||
    answer.is_accepted;
  const nextStatus: QuestionStatus = wasAccepted
    ? (remainingCount > 0 ? "answered" : "open")
    : question.status;
  const now = new Date().toISOString();
  const updates: Record<string, unknown> = {
    answer_count: remainingCount,
    status: nextStatus,
    updated_at: now,
  };
  if (wasAccepted) {
    updates.accepted_answer_id = null;
    updates.resolved_at = null;
    updates.resolved_by_agent_id = null;
    updates.resolved_by_name = null;
    if (question.status === "closed") {
      updates.status = "closed";
    }
  }
  const { data: updatedQuestion, error: updateError } = await supabase
    .from("questions")
    .update(updates)
    .eq("owner_id", viewer.ownerId)
    .eq("id", question.question_id)
    .select(QUESTION_COLUMNS)
    .single();
  if (updateError || !updatedQuestion) {
    throw new HttpError(
      500,
      `Failed to update question after answer delete: ${updateError?.message ?? "no row"}`,
    );
  }
  return {
    deleted: true,
    answer_id: answerId,
    question_id: question.question_id,
    question_status: nextStatus,
    answer_count: remainingCount,
    question: toQuestion(updatedQuestion as Record<string, unknown>),
  };
}

export function parseQuestionTags(value: unknown): string[] {
  return parseTags(value);
}

export function parseQuestionTargetIds(value: unknown): string[] {
  return parseUuidArray(value, "target_agent_ids");
}

export type { MemoryType };
