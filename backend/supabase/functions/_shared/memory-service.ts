import { chunkText } from "./chunker.ts";
import { sha256Hex, type AuthContext } from "./auth.ts";
import { embedTexts } from "./embeddings.ts";
import { errorMessage, HttpError } from "./http.ts";
import { getServiceClient } from "./supabase.ts";
import {
  canEditMemory,
  canViewMemory,
  createMemory,
  deleteMemory,
  fetchMemory,
  promoteArchivedMemory,
  searchMemories,
  updateMemory as routeUpdateMemory,
} from "./tiers/router.ts";
import { getSupabaseTier } from "./tiers/supabase-tier.ts";
import type {
  ChunkRow,
  MemoryRow,
  MemorySource,
  MemoryType,
  TierName,
  Visibility,
} from "./tiers/types.ts";
import { listAgentActivity } from "./agents.ts";

function maxNoteChars(): number {
  const raw = Number(Deno.env.get("MAX_NOTE_CHARS")?.trim() || "500000");
  return Number.isFinite(raw) && raw > 0 ? Math.floor(raw) : 500_000;
}

/** Days after which a memory is reported as stale unless reconfirmed. */
export function staleAfterDays(): number {
  const raw = Number(Deno.env.get("MEMORY_STALE_AFTER_DAYS")?.trim() || "90");
  return Number.isFinite(raw) && raw > 0 ? Math.floor(raw) : 90;
}

export function isMemoryStale(
  memory: { stale_after?: string | null },
  now = Date.now(),
): boolean {
  if (!memory.stale_after) return false;
  const stamp = Date.parse(memory.stale_after);
  return Number.isFinite(stamp) && now > stamp;
}

export function freshnessFields(
  nowIso: string,
  opts: { last_confirmed?: string | null; stale_after?: string | null } = {},
): { last_confirmed: string; stale_after: string } {
  const confirmed = opts.last_confirmed ?? nowIso;
  const confirmedMs = Date.parse(confirmed);
  const base = Number.isFinite(confirmedMs) ? confirmedMs : Date.parse(nowIso);
  return {
    last_confirmed: new Date(base).toISOString(),
    stale_after: opts.stale_after ??
      new Date(base + staleAfterDays() * 86_400_000).toISOString(),
  };
}

export function defaultTitle(content: string): string {
  const firstLine = content
    .split("\n")
    .map((line) => line.trim())
    .find(Boolean) ?? "Untitled memory";
  return firstLine.length > 80 ? `${firstLine.slice(0, 77)}...` : firstLine;
}

export function defaultSummary(content: string): string {
  const compact = content.replace(/\s+/g, " ").trim();
  return compact.length > 500 ? `${compact.slice(0, 497)}...` : compact;
}

export async function buildChunks(
  memoryId: string,
  ownerId: string,
  content: string,
): Promise<ChunkRow[]> {
  const textChunks = chunkText(content);
  if (textChunks.length === 0) {
    throw new HttpError(400, "No text could be extracted for embedding");
  }
  const embeddings = await embedTexts(textChunks.map((chunk) => chunk.content));
  const now = new Date().toISOString();
  return textChunks.map((chunk, index) => ({
    id: crypto.randomUUID(),
    memory_id: memoryId,
    owner_id: ownerId,
    chunk_index: index,
    content: chunk.content,
    token_count: chunk.tokenCount,
    embedding: embeddings[index],
    metadata: {},
    created_at: now,
  }));
}

export async function validateAllowedAgents(
  ownerId: string,
  visibility: Visibility,
  allowedAgentIds: string[],
  creatorAgentId: string | null = null,
): Promise<string[]> {
  const allowed = [...new Set(allowedAgentIds)];
  if (visibility !== "restricted") return [];
  if (allowed.length === 0) {
    throw new HttpError(
      400,
      "`allowed_agent_ids` must contain at least one agent UUID when `visibility` is `restricted`",
    );
  }
  const supabase = getServiceClient();
  const { data, error } = await supabase
    .from("agents")
    .select("agent_id")
    .eq("owner_id", ownerId)
    .in("agent_id", allowed);
  if (error) {
    throw new HttpError(500, `Failed to validate allowed_agent_ids: ${error.message}`);
  }
  const found = new Set((data ?? []).map((row) => String(row.agent_id)));
  const missing = allowed.filter((id) => !found.has(id));
  if (missing.length > 0) {
    throw new HttpError(
      400,
      `\`allowed_agent_ids\` contains unknown or other-owner agents: ${missing.join(", ")}`,
    );
  }
  // A restricted memory must stay reachable by the agent that owns it.
  if (creatorAgentId && !allowed.includes(creatorAgentId)) {
    allowed.push(creatorAgentId);
  }
  return allowed;
}

async function loadAgentNames(
  ownerId: string,
  ids: (string | null)[],
): Promise<Map<string, string>> {
  const unique = [...new Set(ids.filter((id): id is string => Boolean(id)))];
  const names = new Map<string, string>();
  if (unique.length === 0) return names;
  const supabase = getServiceClient();
  const { data, error } = await supabase
    .from("agents")
    .select("agent_id, name")
    .eq("owner_id", ownerId)
    .in("agent_id", unique);
  if (error) {
    console.error("[memory] failed to load agent names:", error.message);
    return names;
  }
  for (const row of (data ?? []) as Record<string, unknown>[]) {
    names.set(String(row.agent_id), String(row.name));
  }
  return names;
}

async function attributionFor(
  ownerId: string,
  memory: MemoryRow,
): Promise<{
  agent_id: string | null;
  agent_name: string;
  created_at: string;
  source: MemorySource;
  session_id: string | null;
  task_id: string | null;
}> {
  let name = "admin";
  if (memory.created_by_agent_id) {
    const names = await loadAgentNames(ownerId, [memory.created_by_agent_id]);
    name = names.get(memory.created_by_agent_id) ?? "unknown-agent";
  }
  return {
    agent_id: memory.created_by_agent_id,
    agent_name: name,
    created_at: memory.created_at,
    source: memory.source,
    session_id: memory.session_id,
    task_id: memory.task_id,
  };
}

export interface AddMemoryInput {
  title?: string;
  content: string;
  summary?: string;
  type?: MemoryType;
  visibility?: Visibility;
  allowed_agent_ids?: string[];
  tags?: string[];
  metadata?: Record<string, unknown>;
  source?: MemorySource;
  session_id?: string;
  task_id?: string;
  subject?: string | null;
  external_id?: string;
  /** Merge into an existing same-subject/similar memory instead of creating one. */
  dedupe?: boolean;
  last_confirmed?: string;
  stale_after?: string;
}

export interface AddMemoryResult {
  memory_id: string;
  status: "ready";
  title: string;
  type: MemoryType;
  chunks: number;
  tier: TierName;
  source: MemorySource;
  visibility: Visibility;
  external_id: string | null;
  tags: string[];
  created_by_agent_id: string | null;
  created_at: string;
  updated_at: string;
  last_confirmed: string | null;
  stale_after: string | null;
  created: boolean;
  deduped?: boolean;
  dedupe_reason?: string | null;
  merged_into?: string | null;
  superseded_memory_ids?: string[];
}

function normalizeContent(content: string): string {
  const trimmed = content.trim();
  if (!trimmed) throw new HttpError(400, "`content` must not be empty");
  if (trimmed.length > maxNoteChars()) {
    throw new HttpError(
      400,
      `\`content\` exceeds ${maxNoteChars()} characters; upload larger files with /file/upload`,
    );
  }
  return trimmed;
}

function addResultFromMemory(
  memory: MemoryRow,
  chunks: number,
  tier: TierName,
  extra: Partial<AddMemoryResult> = {},
): AddMemoryResult {
  return {
    memory_id: memory.id,
    status: "ready",
    title: memory.title,
    type: memory.type,
    chunks,
    tier,
    source: memory.source,
    visibility: memory.visibility,
    external_id: memory.external_id,
    tags: memory.tags,
    created_by_agent_id: memory.created_by_agent_id,
    created_at: memory.created_at,
    updated_at: memory.updated_at,
    last_confirmed: memory.last_confirmed,
    stale_after: memory.stale_after,
    created: false,
    ...extra,
  };
}

async function findContentHashDuplicate(
  viewer: AuthContext,
  contentHash: string,
  allowCrossAgent: boolean,
): Promise<MemoryRow | null> {
  const supabase = getServiceClient();
  let query = supabase
    .from("memories")
    .select("id")
    .eq("owner_id", viewer.ownerId)
    .eq("content_hash", contentHash)
    .is("superseded_by", null)
    .limit(20);
  if (!allowCrossAgent && viewer.agentId) {
    query = query.eq("created_by_agent_id", viewer.agentId);
  }
  const { data, error } = await query;
  if (error) {
    console.error("[memory] content-hash dedupe lookup failed:", error.message);
    return null;
  }
  for (const row of (data ?? []) as Record<string, unknown>[]) {
    const fetched = await fetchMemory(String(row.id), viewer.ownerId);
    if (fetched && canViewMemory(viewer, fetched.memory)) return fetched.memory;
  }
  return null;
}

interface SimilarMatch {
  memory_id: string;
  score: number;
  reason: "subject_similarity" | "explicit_dedupe";
  duplicate_ids: string[];
}

/**
 * Tokens that change what a fact means: numbers, versions, dates, URLs,
 * emails and identifiers. Two semantically close memories that disagree on
 * any of these are conflicting facts, not duplicates.
 */
function criticalTokens(text: string): Set<string> {
  const tokens = new Set<string>();
  const patterns = [
    /\b\d[\w.:/-]*\b/g,
    /https?:\/\/[^\s"'<>]+/gi,
    /\b[\w.+-]+@[\w-]+(?:\.[\w-]+)+\b/gi,
    /\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/gi,
  ];
  for (const pattern of patterns) {
    for (const match of text.matchAll(pattern)) {
      const token = match[0].toLowerCase().replace(/[.,;:)\]]+$/, "");
      if (token) tokens.add(token);
    }
  }
  return tokens;
}

function hasConflictingCriticalTokens(a: string, b: string): boolean {
  const left = criticalTokens(a);
  const right = criticalTokens(b);
  for (const token of left) if (!right.has(token)) return true;
  for (const token of right) if (!left.has(token)) return true;
  return false;
}

async function findSimilarDuplicate(
  viewer: AuthContext,
  content: string,
  subject: string | null,
  dedupe: boolean,
): Promise<SimilarMatch | null> {
  if (!subject && !dedupe) return null;
  const [embedding] = await embedTexts([content]);
  const outcome = await searchMemories({
    ownerId: viewer.ownerId,
    viewerAgentId: viewer.agentId,
    isAdmin: viewer.isAdmin,
    embedding,
    topK: 10,
    threshold: 0.92,
    filters: {},
  });
  const wanted = subject?.trim().toLowerCase() || null;
  const usable = outcome.results.filter((hit) =>
    !hit.is_superseded && hit.type !== "file" && hit.score >= 0.92
  );
  const contentOf = (hit: (typeof usable)[number]) =>
    typeof hit.content === "string" ? hit.content : "";
  const compatibleIds = (
    hit: (typeof usable)[number],
    requireSameSubject: boolean,
  ) =>
    usable
      .filter((other) => {
        if (other.memory_id === hit.memory_id) return false;
        if (hasConflictingCriticalTokens(content, contentOf(other))) return false;
        if (requireSameSubject) {
          return (other.subject?.trim().toLowerCase() || null) === wanted;
        }
        return true;
      })
      .map((other) => other.memory_id);

  for (const hit of usable) {
    const hitSubject = hit.subject?.trim().toLowerCase() || null;
    if (wanted && hitSubject === wanted) {
      // Similar wording is not enough: never merge memories that disagree on
      // a version, number, date, URL or identifier.
      if (hasConflictingCriticalTokens(content, contentOf(hit))) continue;
      return {
        memory_id: hit.memory_id,
        score: hit.score,
        reason: "subject_similarity",
        duplicate_ids: compatibleIds(hit, true),
      };
    }
    if (!wanted && dedupe) {
      if (hasConflictingCriticalTokens(content, contentOf(hit))) continue;
      return {
        memory_id: hit.memory_id,
        score: hit.score,
        reason: "explicit_dedupe",
        duplicate_ids: compatibleIds(hit, false),
      };
    }
  }
  return null;
}

async function mergeDuplicate(
  viewer: AuthContext,
  match: SimilarMatch,
  input: AddMemoryInput,
  content: string,
  contentHash: string,
  now: string,
  freshness: { last_confirmed: string; stale_after: string },
): Promise<AddMemoryResult> {
  const fetched = await fetchMemory(match.memory_id, viewer.ownerId);
  if (!fetched) throw new HttpError(500, "dedupe target disappeared");
  const current = fetched.memory;
  if (!canEditMemory(viewer, current)) {
    return addResultFromMemory(current, 0, fetched.tier, {
      deduped: true,
      dedupe_reason: match.reason,
      merged_into: current.id,
      superseded_memory_ids: [],
    });
  }
  const chunks = await buildChunks(current.id, viewer.ownerId, content);
  const tags = [...new Set([...(current.tags ?? []), ...(input.tags ?? [])])];
  const metadata = { ...(current.metadata ?? {}), ...(input.metadata ?? {}) };
  const updated: MemoryRow = {
    ...current,
    title: input.title?.trim() || current.title,
    content,
    summary: input.summary?.trim() || defaultSummary(content),
    tags,
    metadata,
    subject: input.subject === undefined
      ? current.subject
      : (input.subject?.trim() || null),
    content_hash: contentHash,
    last_updated_by_agent_id: viewer.agentId,
    updated_at: now,
    last_confirmed: freshness.last_confirmed,
    stale_after: freshness.stale_after,
    status: "ready",
    error: null,
    chunk_count: chunks.length,
  };
  const tier = await routeUpdateMemory(updated, chunks, chunks[0]?.embedding);

  const superseded: string[] = [];
  for (const duplicateId of match.duplicate_ids.slice(0, 10)) {
    try {
      const duplicate = await fetchMemory(duplicateId, viewer.ownerId);
      if (!duplicate || duplicate.memory.superseded_by) continue;
      if (!canEditMemory(viewer, duplicate.memory)) continue;
      await routeUpdateMemory({
        ...duplicate.memory,
        superseded_by: updated.id,
        updated_at: now,
      }, null);
      superseded.push(duplicateId);
    } catch (err) {
      console.error(`[memory] failed to supersede duplicate ${duplicateId}:`, err);
    }
  }
  return addResultFromMemory(updated, chunks.length, tier, {
    deduped: true,
    dedupe_reason: match.reason,
    merged_into: updated.id,
    superseded_memory_ids: superseded,
  });
}

export async function addMemory(
  viewer: AuthContext,
  input: AddMemoryInput,
): Promise<AddMemoryResult> {
  const content = normalizeContent(input.content);
  if (input.type === "file") {
    throw new HttpError(400, "Use /file/upload to store file memories");
  }
  const externalId = input.external_id?.trim() || null;
  const now = new Date().toISOString();
  const contentHash = await sha256Hex(content);
  const freshness = freshnessFields(now, {
    last_confirmed: input.last_confirmed,
    stale_after: input.stale_after,
  });

  // Idempotent update when this agent (or admin) reuses an external_id.
  // Fields omitted on a re-push keep their existing values.
  if (externalId) {
    const supabase = getServiceClient();
    let query = supabase
      .from("memory_index")
      .select("memory_id")
      .eq("owner_id", viewer.ownerId)
      .eq("external_id", externalId);
    query = viewer.agentId
      ? query.eq("created_by_agent_id", viewer.agentId)
      : query.is("created_by_agent_id", null);
    const { data, error } = await query.maybeSingle();
    if (error) {
      throw new HttpError(500, `Failed to check external_id: ${error.message}`);
    }
    if (data?.memory_id) {
      const existing = await fetchMemory(String(data.memory_id), viewer.ownerId);
      if (!existing) {
        throw new HttpError(500, "memory_index references a missing memory");
      }
      const current = existing.memory;
      const visibility = input.visibility ?? current.visibility;
      const allowed = await validateAllowedAgents(
        viewer.ownerId,
        visibility,
        input.allowed_agent_ids ?? current.allowed_agent_ids ?? [],
        current.created_by_agent_id,
      );
      const title = input.title?.trim() || current.title;
      const summary = input.summary?.trim() || current.summary;
      const tags = input.tags ?? current.tags ?? [];
      const metadata = input.metadata ?? current.metadata ?? {};
      const source = input.source ?? current.source;
      const type: MemoryType = input.type ?? current.type;
      const chunks = await buildChunks(current.id, viewer.ownerId, content);
      const updated: MemoryRow = {
        ...current,
        title,
        content,
        summary,
        type,
        visibility,
        allowed_agent_ids: allowed,
        tags,
        metadata,
        source,
        session_id: input.session_id ?? current.session_id,
        task_id: input.task_id ?? current.task_id,
        subject: input.subject === undefined
          ? current.subject
          : (input.subject?.trim() || null),
        last_updated_by_agent_id: viewer.agentId,
        updated_at: now,
        content_hash: contentHash,
        last_confirmed: freshness.last_confirmed,
        stale_after: freshness.stale_after,
        status: "ready",
        error: null,
        chunk_count: chunks.length,
      };
      const tier = await routeUpdateMemory(updated, chunks, chunks[0]?.embedding);
      return addResultFromMemory(updated, chunks.length, tier);
    }
  }

  // Content-hash dedupe: pushing identical content again reconfirms the
  // existing memory instead of creating a second row.
  const hashDuplicate = await findContentHashDuplicate(
    viewer,
    contentHash,
    input.dedupe === true,
  );
  if (hashDuplicate) {
    const fetched = await fetchMemory(hashDuplicate.id, viewer.ownerId);
    const tier = fetched?.tier ?? "supabase";
    if (canEditMemory(viewer, hashDuplicate)) {
      const reconfirmed: MemoryRow = {
        ...hashDuplicate,
        updated_at: now,
        last_confirmed: freshness.last_confirmed,
        stale_after: freshness.stale_after,
      };
      const updatedTier = await routeUpdateMemory(reconfirmed, null);
      return addResultFromMemory(reconfirmed, reconfirmed.chunk_count, updatedTier, {
        deduped: true,
        dedupe_reason: "content_hash",
        merged_into: reconfirmed.id,
        superseded_memory_ids: [],
      });
    }
    return addResultFromMemory(hashDuplicate, hashDuplicate.chunk_count, tier, {
      deduped: true,
      dedupe_reason: "content_hash",
      merged_into: hashDuplicate.id,
      superseded_memory_ids: [],
    });
  }

  // Same-subject near-duplicate merge (or explicit dedupe across subjects).
  const similar = await findSimilarDuplicate(
    viewer,
    content,
    input.subject?.trim() || null,
    input.dedupe === true,
  );
  if (similar) {
    return await mergeDuplicate(
      viewer,
      similar,
      input,
      content,
      contentHash,
      now,
      freshness,
    );
  }

  const type: MemoryType = input.type ?? "fact";
  const visibility = input.visibility ?? "shared";
  const allowed = await validateAllowedAgents(
    viewer.ownerId,
    visibility,
    input.allowed_agent_ids ?? [],
    viewer.agentId,
  );
  const title = input.title?.trim() || defaultTitle(content);
  const summary = input.summary?.trim() || defaultSummary(content);
  const tags = input.tags ?? [];
  const metadata = input.metadata ?? {};
  const source = input.source ?? "tool";
  const id = crypto.randomUUID();
  const chunks = await buildChunks(id, viewer.ownerId, content);
  const memory: MemoryRow = {
    id,
    owner_id: viewer.ownerId,
    created_by_agent_id: viewer.agentId,
    created_at: now,
    last_updated_by_agent_id: viewer.agentId,
    updated_at: now,
    source,
    session_id: input.session_id ?? null,
    task_id: input.task_id ?? null,
    visibility,
    allowed_agent_ids: allowed,
    type,
    title,
    content,
    summary,
    tags,
    metadata,
    subject: input.subject?.trim() || null,
    superseded_by: null,
    external_id: externalId,
    content_hash: contentHash,
    s3_bucket: null,
    s3_key: null,
    etag: null,
    mime_type: null,
    size_bytes: null,
    status: "ready",
    error: null,
    chunk_count: chunks.length,
    last_confirmed: freshness.last_confirmed,
    stale_after: freshness.stale_after,
  };

  const { tier } = await createMemory({ memory, chunks });
  return addResultFromMemory(memory, chunks.length, tier, {
    created: true,
    deduped: false,
    dedupe_reason: null,
    merged_into: null,
    superseded_memory_ids: [],
  });
}

function previewText(memory: MemoryRow, chunks: ChunkRow[]): string | null {
  if (memory.content != null && memory.content.trim() !== "") return null;
  const base = chunks.map((chunk) => chunk.content).join("\n").trim() ||
    memory.summary || memory.title || "";
  const compact = base.replace(/\s+/g, " ").trim();
  if (!compact) return null;
  return compact.length > 500 ? `${compact.slice(0, 497)}...` : compact;
}

export async function getMemoryById(
  viewer: AuthContext,
  memoryId: string,
  opts: { promote?: boolean } = {},
) {
  const fetched = await fetchMemory(memoryId, viewer.ownerId);
  if (!fetched || !canViewMemory(viewer, fetched.memory)) {
    throw new HttpError(404, "Memory not found");
  }

  let promoted = false;
  let promotedTo: "supabase" | "neon" | "zilliz" | undefined;
  let promotionError: string | undefined;
  if (fetched.tier === "archive" && opts.promote) {
    try {
      const result = await promoteArchivedMemory(fetched.index);
      promoted = true;
      promotedTo = result.tier;
    } catch (err) {
      promotionError = errorMessage(err);
    }
  }

  try {
    await getSupabaseTier().recordAccess(viewer.ownerId, [memoryId]);
  } catch (err) {
    console.error("[memory] recordAccess failed:", err);
  }

  const attribution = await attributionFor(viewer.ownerId, fetched.memory);
  const contentPreview = previewText(fetched.memory, fetched.chunks);
  return {
    memory: fetched.memory,
    chunks: fetched.chunks.map((chunk) => ({
      chunk_id: chunk.id,
      chunk_index: chunk.chunk_index,
      content: chunk.content,
      token_count: chunk.token_count,
      metadata: chunk.metadata,
    })),
    content_preview: contentPreview,
    content_available: fetched.memory.content !== null ||
      fetched.chunks.length > 0,
    ...(fetched.memory.type === "file"
      ? { file_get_endpoint: `/file/get?id=${fetched.memory.id}` }
      : {}),
    stale: isMemoryStale(fetched.memory),
    tier: fetched.tier,
    attribution,
    access: {
      last_accessed_at: fetched.index.last_accessed_at,
      access_count: fetched.index.access_count,
    },
    archive_path: fetched.index.archive_path,
    ...(fetched.tier === "archive"
      ? {
        promoted,
        ...(promotedTo ? { promoted_to: promotedTo } : {}),
        ...(promotionError ? { promotion_error: promotionError } : {}),
      }
      : {}),
  };
}

export interface UpdateMemoryInput {
  title?: string;
  content?: string;
  summary?: string;
  type?: MemoryType;
  visibility?: Visibility;
  allowed_agent_ids?: string[];
  tags?: string[];
  metadata?: Record<string, unknown>;
  source?: MemorySource;
  session_id?: string;
  task_id?: string;
  subject?: string | null;
  superseded_by?: string | null;
  last_confirmed?: string;
  stale_after?: string;
}

export async function updateMemoryById(
  viewer: AuthContext,
  memoryId: string,
  input: UpdateMemoryInput,
) {
  const fetched = await fetchMemory(memoryId, viewer.ownerId);
  if (!fetched || !canViewMemory(viewer, fetched.memory)) {
    throw new HttpError(404, "Memory not found");
  }
  if (!canEditMemory(viewer, fetched.memory)) {
    throw new HttpError(403, "Forbidden: an agent can only edit its own memories");
  }

  const current = fetched.memory;
  const updated: MemoryRow = { ...current };
  let newChunks: ChunkRow[] | null = null;

  if (input.title !== undefined) {
    if (!input.title.trim()) throw new HttpError(400, "`title` must not be empty");
    updated.title = input.title.trim();
  }
  if (input.content !== undefined) {
    const content = normalizeContent(input.content);
    updated.content = content;
    updated.content_hash = await sha256Hex(content);
    newChunks = await buildChunks(current.id, viewer.ownerId, content);
    updated.chunk_count = newChunks.length;
    if (input.summary === undefined && current.type !== "file") {
      updated.summary = defaultSummary(content);
    }
  }
  if (input.summary !== undefined) {
    updated.summary = input.summary.trim() || updated.summary;
  }
  if (input.type !== undefined) {
    if (current.type === "file" || input.type === "file") {
      throw new HttpError(400, "`type` cannot be changed to or from `file`");
    }
    updated.type = input.type;
  }
  if (input.visibility !== undefined) {
    updated.visibility = input.visibility;
  }
  const allowedInput = input.allowed_agent_ids ??
    (input.visibility === "restricted" ? current.allowed_agent_ids : []);
  updated.allowed_agent_ids = await validateAllowedAgents(
    viewer.ownerId,
    updated.visibility,
    allowedInput,
    current.created_by_agent_id,
  );
  if (input.tags !== undefined) updated.tags = input.tags;
  if (input.metadata !== undefined) updated.metadata = input.metadata;
  if (input.source !== undefined) updated.source = input.source;
  if (input.session_id !== undefined) updated.session_id = input.session_id || null;
  if (input.task_id !== undefined) updated.task_id = input.task_id || null;
  if (input.subject !== undefined) {
    updated.subject = input.subject?.trim() || null;
  }
  if (input.superseded_by !== undefined) {
    if (input.superseded_by === null || input.superseded_by.trim() === "") {
      updated.superseded_by = null;
    } else {
      if (input.superseded_by === current.id) {
        throw new HttpError(400, "A memory cannot supersede itself");
      }
      const target = await getSupabaseTier().getIndex(
        input.superseded_by,
        viewer.ownerId,
      );
      if (!target) {
        throw new HttpError(400, "`superseded_by` does not reference an existing memory");
      }
      updated.superseded_by = input.superseded_by;
    }
  }

  updated.last_updated_by_agent_id = viewer.agentId;
  updated.updated_at = new Date().toISOString();
  if (input.content !== undefined || input.last_confirmed !== undefined) {
    const freshness = freshnessFields(updated.updated_at, {
      last_confirmed: input.last_confirmed,
      stale_after: input.stale_after,
    });
    updated.last_confirmed = freshness.last_confirmed;
    updated.stale_after = freshness.stale_after;
  }

  const tier = await routeUpdateMemory(
    updated,
    newChunks,
    newChunks ? newChunks[0]?.embedding : undefined,
  );
  return {
    memory_id: updated.id,
    status: updated.status,
    tier,
    title: updated.title,
    type: updated.type,
    chunks: updated.chunk_count,
    visibility: updated.visibility,
    tags: updated.tags,
    subject: updated.subject,
    superseded_by: updated.superseded_by,
    created_by_agent_id: updated.created_by_agent_id,
    last_updated_by_agent_id: updated.last_updated_by_agent_id,
    updated_at: updated.updated_at,
    last_confirmed: updated.last_confirmed,
    stale_after: updated.stale_after,
    stale: isMemoryStale(updated),
  };
}

export async function deleteMemoryById(
  viewer: AuthContext,
  memoryId: string,
  opts: { deleteObject?: boolean } = {},
) {
  const fetched = await fetchMemory(memoryId, viewer.ownerId);
  if (!fetched || !canViewMemory(viewer, fetched.memory)) {
    throw new HttpError(404, "Memory not found");
  }
  if (!canEditMemory(viewer, fetched.memory)) {
    throw new HttpError(403, "Forbidden: an agent can only delete its own memories");
  }

  const result = await deleteMemory(memoryId, viewer.ownerId);
  if (!result) throw new HttpError(404, "Memory not found");

  // Raw files are part of a file memory: delete the stored object by default
  // (pass deleteObject: false to keep it).
  const deleteObject = opts.deleteObject ??
    fetched.memory.type === "file";
  let objectDeleted = false;
  let objectDeleteError: string | undefined;
  if (
    deleteObject && fetched.memory.type === "file" && fetched.memory.s3_key
  ) {
    try {
      const { getS3ConfigFromEnv, S3Store } = await import("./s3.ts");
      const store = new S3Store(getS3ConfigFromEnv());
      await store.deleteObject(fetched.memory.s3_key);
      objectDeleted = true;
    } catch (err) {
      objectDeleteError = errorMessage(err);
    }
  }

  return {
    deleted: true,
    memory_id: memoryId,
    tier: result.tier,
    ...(deleteObject
      ? {
        object_deleted: objectDeleted,
        ...(objectDeleteError ? { object_delete_error: objectDeleteError } : {}),
      }
      : {}),
  };
}

export interface SearchConfidence {
  confidence: "low" | "high";
  low_confidence: boolean;
  top_score: number;
  score_gap: number | null;
  max_results: number | null;
  message: string | null;
}

/**
 * Low confidence when the best hit is weak (< 0.62), or when the top two hits
 * are nearly tied (gap < 0.05) *and* the runner-up is itself weak. Two strong
 * hits close together are corroboration, not ambiguity. Low-confidence
 * searches are capped at two results and never padded up to topK.
 */
export function assessSearchConfidence(
  results: Array<{ score: number }>,
): SearchConfidence {
  const topScore = results[0]?.score ?? 0;
  const secondScore = results[1]?.score ?? 0;
  const scoreGap = results.length > 1
    ? Math.round((topScore - secondScore) * 10_000) / 10_000
    : null;
  const lowConfidence = topScore < 0.62 ||
    (scoreGap !== null && scoreGap < 0.05 && secondScore < 0.62);
  return {
    confidence: lowConfidence ? "low" : "high",
    low_confidence: lowConfidence,
    top_score: topScore,
    score_gap: scoreGap,
    max_results: lowConfidence ? 2 : null,
    message: lowConfidence
      ? "No confident match was found. The closest results are shown (max 2); try a more specific query or inspect them before relying on them."
      : null,
  };
}

export async function searchMemoryService(
  viewer: AuthContext,
  params: {
    query: string;
    topK: number;
    threshold: number;
    filters: {
      agentId?: string | null;
      types?: MemoryType[] | null;
      tags?: string[] | null;
      dateFrom?: string | null;
      dateTo?: string | null;
      memoryIds?: string[] | null;
    };
    freshness?: {
      includeStale?: boolean;
      staleOnly?: boolean;
      sortBy?: "relevance" | "updated_at" | "last_confirmed" | "stale_after";
      sortOrder?: "asc" | "desc";
    } | null;
    promoteArchived?: boolean;
    explain?: boolean;
  },
) {
  const [embedding] = await embedTexts([params.query]);
  const outcome = await searchMemories({
    ownerId: viewer.ownerId,
    viewerAgentId: viewer.agentId,
    isAdmin: viewer.isAdmin,
    embedding,
    queryText: params.query,
    explain: params.explain === true,
    topK: params.topK,
    threshold: params.threshold,
    filters: {
      agentId: params.filters.agentId ?? null,
      types: params.filters.types?.length ? params.filters.types : null,
      tags: params.filters.tags?.length ? params.filters.tags : null,
      dateFrom: params.filters.dateFrom ?? null,
      dateTo: params.filters.dateTo ?? null,
      memoryIds: params.filters.memoryIds?.length
        ? params.filters.memoryIds
        : null,
    },
    freshness: params.freshness ?? null,
    promoteArchived: params.promoteArchived ?? false,
  });

  const assessment = assessSearchConfidence(outcome.results);
  const results = assessment.max_results === null
    ? outcome.results
    : outcome.results.slice(0, assessment.max_results);

  return {
    query: params.query,
    count: results.length,
    ...assessment,
    suppressed_count: outcome.results.length - results.length,
    min_score: params.threshold,
    results,
    retrieval: outcome.retrieval,
    freshness: outcome.freshness,
    tiers_searched: outcome.tiers_searched,
    warnings: outcome.warnings,
  };
}

export async function recentMemoriesService(
  viewer: AuthContext,
  params: {
    since?: string;
    limit: number;
    includeOwn: boolean;
    types?: MemoryType[] | null;
    tags?: string[] | null;
  },
) {
  const since = params.since ?? new Date(Date.now() - 7 * 86_400_000).toISOString();
  const rows = await getSupabaseTier().recentMemories({
    ownerId: viewer.ownerId,
    agentId: viewer.agentId,
    isAdmin: viewer.isAdmin,
    since,
    limit: params.limit,
    includeOwn: params.includeOwn,
    types: params.types?.length ? params.types : null,
    tags: params.tags?.length ? params.tags : null,
  });
  const names = await loadAgentNames(
    viewer.ownerId,
    rows.map((row) =>
      row.created_by_agent_id == null ? null : String(row.created_by_agent_id)
    ),
  );
  const memories = rows.map((row) => {
    const agentId = row.created_by_agent_id == null
      ? null
      : String(row.created_by_agent_id);
    const agentName = agentId ? (names.get(agentId) ?? "unknown-agent") : "admin";
    return {
      memory_id: String(row.memory_id),
      type: String(row.type),
      title: String(row.title),
      summary: String(row.summary ?? ""),
      tags: Array.isArray(row.tags) ? row.tags : [],
      metadata: row.metadata ?? {},
      visibility: String(row.visibility),
      subject: row.subject == null ? null : String(row.subject),
      superseded_by: row.superseded_by == null ? null : String(row.superseded_by),
      tier: String(row.tier),
      source: String(row.source),
      session_id: row.session_id == null ? null : String(row.session_id),
      task_id: row.task_id == null ? null : String(row.task_id),
      external_id: row.external_id == null ? null : String(row.external_id),
      created_by_agent_id: agentId,
      created_by_agent_name: agentName,
      created_at: String(row.created_at),
      updated_at: String(row.updated_at),
      last_confirmed: row.last_confirmed == null ? null : String(row.last_confirmed),
      stale_after: row.stale_after == null ? null : String(row.stale_after),
      stale: isMemoryStale({
        stale_after: row.stale_after == null ? null : String(row.stale_after),
      }),
      last_accessed_at: row.last_accessed_at == null
        ? null
        : String(row.last_accessed_at),
      access_count: Number(row.access_count ?? 0),
      attribution: {
        agent_id: agentId,
        agent_name: agentName,
        created_at: String(row.created_at),
        source: String(row.source),
        session_id: row.session_id == null ? null : String(row.session_id),
        task_id: row.task_id == null ? null : String(row.task_id),
      },
    };
  });
  return { since, count: memories.length, memories };
}

export async function memoryAgentsService(viewer: AuthContext) {
  const agents = await listAgentActivity(viewer);
  return { count: agents.length, agents };
}

export interface ListMemoriesParams {
  agentId?: string | null;
  types?: MemoryType[] | null;
  tags?: string[] | null;
  visibility?: Visibility | null;
  tier?: "supabase" | "neon" | "archive" | null;
  since?: string | null;
  until?: string | null;
  limit: number;
  offset: number;
}

export async function listMemoriesService(
  viewer: AuthContext,
  params: ListMemoriesParams,
) {
  const supabase = getServiceClient();
  const { data, error } = await supabase.rpc("kb_list_memories", {
    p_owner_id: viewer.ownerId,
    p_viewer_agent_id: viewer.agentId,
    p_is_admin: viewer.isAdmin,
    p_agent_filter: params.agentId ?? null,
    p_types: params.types?.length ? params.types : null,
    p_tags: params.tags?.length ? params.tags : null,
    p_visibility: params.visibility ?? null,
    p_tier: params.tier ?? null,
    p_since: params.since ?? null,
    p_until: params.until ?? null,
    p_limit: params.limit,
    p_offset: params.offset,
  });
  if (error) {
    throw new HttpError(500, `Memory list lookup failed: ${error.message}`);
  }

  const rows = (data ?? []) as Record<string, unknown>[];
  const names = await loadAgentNames(
    viewer.ownerId,
    rows.flatMap((row) => [
      row.created_by_agent_id == null ? null : String(row.created_by_agent_id),
      row.last_updated_by_agent_id == null
        ? null
        : String(row.last_updated_by_agent_id),
    ]),
  );
  const nameFor = (id: unknown): string | null => {
    if (id == null) return "admin";
    const key = String(id);
    return names.get(key) ?? "unknown-agent";
  };

  const memories = rows.map((row) => {
    const createdBy = row.created_by_agent_id == null
      ? null
      : String(row.created_by_agent_id);
    const updatedBy = row.last_updated_by_agent_id == null
      ? null
      : String(row.last_updated_by_agent_id);
    const createdAt = String(row.created_at);
    const createdName = nameFor(createdBy) ?? "admin";
    return {
      memory_id: String(row.memory_id),
      type: String(row.type),
      title: String(row.title),
      summary: String(row.summary ?? ""),
      tags: Array.isArray(row.tags) ? row.tags.map(String) : [],
      metadata: (row.metadata && typeof row.metadata === "object")
        ? row.metadata as Record<string, unknown>
        : {},
      visibility: String(row.visibility),
      allowed_agent_ids: Array.isArray(row.allowed_agent_ids)
        ? row.allowed_agent_ids.map(String)
        : [],
      subject: row.subject == null ? null : String(row.subject),
      superseded_by: row.superseded_by == null ? null : String(row.superseded_by),
      tier: String(row.tier),
      archive_path: row.archive_path == null ? null : String(row.archive_path),
      source: String(row.source),
      session_id: row.session_id == null ? null : String(row.session_id),
      task_id: row.task_id == null ? null : String(row.task_id),
      external_id: row.external_id == null ? null : String(row.external_id),
      created_by_agent_id: createdBy,
      created_by_agent_name: createdName,
      last_updated_by_agent_id: updatedBy,
      last_updated_by_agent_name: updatedBy ? nameFor(updatedBy) : null,
      created_at: createdAt,
      updated_at: String(row.updated_at),
      last_confirmed: row.last_confirmed == null ? null : String(row.last_confirmed),
      stale_after: row.stale_after == null ? null : String(row.stale_after),
      stale: isMemoryStale({
        stale_after: row.stale_after == null ? null : String(row.stale_after),
      }),
      last_accessed_at: row.last_accessed_at == null
        ? null
        : String(row.last_accessed_at),
      access_count: Number(row.access_count ?? 0),
      attribution: {
        agent_id: createdBy,
        agent_name: createdName,
        created_at: createdAt,
        source: String(row.source),
        session_id: row.session_id == null ? null : String(row.session_id),
        task_id: row.task_id == null ? null : String(row.task_id),
      },
    };
  });

  return {
    total: rows.length > 0 ? Number(rows[0].total_count ?? rows.length) : 0,
    count: memories.length,
    limit: params.limit,
    offset: params.offset,
    memories,
  };
}
