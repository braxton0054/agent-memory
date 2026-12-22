import { getServiceClient } from "../supabase.ts";
import { embedTexts } from "../embeddings.ts";
import { errorMessage, HttpError } from "../http.ts";
import { getContaboFileUsage } from "../s3.ts";
import {
  analyzeQuery,
  scoreHybridCandidate,
  weightsFor,
  type HybridScoreDetails,
  type HybridWeights,
} from "../search-hybrid.ts";
import {
  bytesCapacity,
  emptyMemoryBreakdown,
  mergeMemoryBreakdowns,
} from "./usage.ts";
import {
  archivePathFor,
  getArchiveService,
  requireArchiveService,
} from "./archive.ts";
import { getNeonTier, isNeonConfigured } from "./neon-tier.ts";
import {
  isZillizConfigured,
  mirrorMemory,
  removeMirroredMemory,
  searchMirroredMemory,
} from "./zilliz.ts";
import {
  getSupabaseTier,
  memoryToIndexRow,
  normalizeIndexRow,
} from "./supabase-tier.ts";
import type {
  AgentUsage,
  ArchivedMemoryPayload,
  ChunkRow,
  MemoryIndexRow,
  MemoryRow,
  MemoryTier,
  MemoryType,
  RawSearchRow,
  SearchFilters,
  SearchQuery,
  StubSearchRow,
  TierName,
  TierRecord,
  UsageStats,
  Viewer,
} from "./types.ts";

export const SYSTEM_AGENT_NAME = "admin";

export interface TierSettings {
  hotMaxBytes: number;
  hotThreshold: number;
  warmMaxBytes: number;
  warmThreshold: number;
  archiveAfterDays: number;
  archiveBatchLimit: number;
}

function envNumber(name: string, fallback: number): number {
  const raw = Deno.env.get(name)?.trim();
  if (!raw) return fallback;
  const value = Number(raw);
  return Number.isFinite(value) && value >= 0 ? value : fallback;
}

export function getTierSettings(): TierSettings {
  return {
    hotMaxBytes: envNumber("HOT_TIER_MAX_BYTES", 500 * 1024 * 1024),
    hotThreshold: Math.min(1, envNumber("HOT_TIER_THRESHOLD", 0.8)),
    warmMaxBytes: envNumber("WARM_TIER_MAX_BYTES", 500 * 1024 * 1024),
    warmThreshold: Math.min(1, envNumber("WARM_TIER_THRESHOLD", 0.9)),
    archiveAfterDays: envNumber("ARCHIVE_AFTER_DAYS", 90),
    archiveBatchLimit: Math.max(
      1,
      Math.min(500, Math.floor(envNumber("ARCHIVE_BATCH_LIMIT", 100))),
    ),
  };
}

interface CachedValue<T> {
  value: T;
  expiresAt: number;
}

let hotUsageCache: CachedValue<UsageStats> | null = null;
let neonUsageCache: CachedValue<UsageStats> | null = null;
const USAGE_CACHE_MS = 15_000;

export async function getHotUsage(force = false) {
  if (!force && hotUsageCache && Date.now() < hotUsageCache.expiresAt) {
    return hotUsageCache.value;
  }
  const value = await getSupabaseTier().usageStats();
  hotUsageCache = { value, expiresAt: Date.now() + USAGE_CACHE_MS };
  return value;
}

export async function getNeonUsage(force = false) {
  const neon = getNeonTier();
  if (!neon) return null;
  if (!force && neonUsageCache && Date.now() < neonUsageCache.expiresAt) {
    return neonUsageCache.value;
  }
  const value = await neon.usageStats();
  neonUsageCache = { value, expiresAt: Date.now() + USAGE_CACHE_MS };
  return value;
}

export function clearUsageCache(): void {
  hotUsageCache = null;
  neonUsageCache = null;
}

export async function selectWriteTier(forceUsage = false): Promise<TierName> {
  const settings = getTierSettings();
  const hot = await getHotUsage(forceUsage);
  const hotLimit = settings.hotMaxBytes * settings.hotThreshold;
  if (hot.database_bytes < hotLimit) return "supabase";

  const neon = getNeonTier();
  if (neon) {
    const settingsWarmLimit = settings.warmMaxBytes * settings.warmThreshold;
    try {
      const warm = await getNeonUsage(forceUsage);
      if (warm && warm.database_bytes >= settingsWarmLimit) {
        console.warn(
          `[tier-router] Neon warm tier usage (${warm.database_bytes}) is above threshold (${settingsWarmLimit}); routing new writes to Neon anyway`,
        );
      }
    } catch (err) {
      console.error("[tier-router] Neon usage check failed:", err);
    }
    return "neon";
  }

  console.warn(
    `[tier-router] Supabase hot tier usage (${hot.database_bytes}) is above threshold (${hotLimit}) but NEON_DATABASE_URL is not configured; writing to Supabase`,
  );
  return "supabase";
}

export function tierAdapter(tier: "supabase" | "neon"): MemoryTier {
  if (tier === "neon") {
    const neon = getNeonTier();
    if (!neon) {
      throw new HttpError(
        500,
        "Server misconfigured: memory is stored in the Neon warm tier but NEON_DATABASE_URL is not set",
      );
    }
    return neon;
  }
  return getSupabaseTier();
}

function indexSnapshot(index: MemoryIndexRow): ArchivedMemoryPayload["index"] {
  const { stub_embedding: _stub, ...rest } = index;
  return rest;
}

function indexFieldsFromMemory(memory: MemoryRow): Record<string, unknown> {
  return {
    created_by_agent_id: memory.created_by_agent_id,
    created_at: memory.created_at,
    last_updated_by_agent_id: memory.last_updated_by_agent_id,
    updated_at: memory.updated_at,
    source: memory.source,
    session_id: memory.session_id,
    task_id: memory.task_id,
    visibility: memory.visibility,
    allowed_agent_ids: memory.allowed_agent_ids,
    type: memory.type,
    title: memory.title,
    tags: memory.tags,
    summary: memory.summary,
    metadata: memory.metadata,
    external_id: memory.external_id,
    subject: memory.subject,
    superseded_by: memory.superseded_by,
    last_confirmed: memory.last_confirmed,
    stale_after: memory.stale_after,
  };
}

export async function createMemory(
  record: TierRecord,
): Promise<{ tier: TierName }> {
  const tier = await selectWriteTier();
  const adapter = tierAdapter(tier as "supabase" | "neon");
  await adapter.insert(record);

  const indexRow = memoryToIndexRow(record.memory, tier as "supabase" | "neon");
  try {
    await getSupabaseTier().upsertIndex(indexRow);
  } catch (err) {
    await adapter.delete(record.memory.id, record.memory.owner_id).catch(() => {});
    throw err;
  }
  await mirrorMemory(record).catch((err) => {
    console.error("[tier-router] Zilliz mirror on create failed:", err);
  });
  return { tier };
}

export async function fetchMemory(
  memoryId: string,
  ownerId: string,
): Promise<{
  index: MemoryIndexRow;
  memory: MemoryRow;
  chunks: ChunkRow[];
  tier: TierName;
} | null> {
  const index = await getSupabaseTier().getIndex(memoryId, ownerId);
  if (!index) return null;

  if (index.tier === "archive") {
    const archive = requireArchiveService();
    if (!index.archive_path) {
      throw new HttpError(500, `Archived memory ${memoryId} has no archive_path in index`);
    }
    const payload = await archive.get(index.archive_path);
    return {
      index,
      memory: payload.memory,
      chunks: payload.chunks,
      tier: "archive",
    };
  }

  if (index.tier === "zilliz") {
    throw new HttpError(
      500,
      "Zilliz is a mirrored vector index, not a source tier for memories",
    );
  }

  const adapter = tierAdapter(index.tier);
  const record = await adapter.get(memoryId, ownerId);
  if (!record) return null;
  return { index, memory: record.memory, chunks: record.chunks, tier: index.tier };
}

export function canViewMemory(viewer: Viewer, memory: {
  visibility: string;
  created_by_agent_id: string | null;
  allowed_agent_ids: string[];
}): boolean {
  if (viewer.isAdmin) return true;
  // The agent that created a memory always keeps access to it, even when a
  // restricted visibility list omits it.
  if (viewer.agentId !== null && memory.created_by_agent_id === viewer.agentId) {
    return true;
  }
  if (memory.visibility === "shared") return true;
  if (viewer.agentId === null) return false;
  if (memory.visibility === "private") {
    return memory.created_by_agent_id === viewer.agentId;
  }
  if (memory.visibility === "restricted") {
    return memory.allowed_agent_ids.includes(viewer.agentId);
  }
  return false;
}

export function canEditMemory(viewer: Viewer, memory: {
  created_by_agent_id: string | null;
}): boolean {
  if (viewer.isAdmin) return true;
  return viewer.agentId !== null && memory.created_by_agent_id === viewer.agentId;
}

export async function updateMemory(
  memory: MemoryRow,
  chunks: ChunkRow[] | null,
  stubEmbedding?: number[] | null,
): Promise<TierName> {
  const supabaseTier = getSupabaseTier();
  const index = await supabaseTier.getIndex(memory.id, memory.owner_id);
  if (!index) {
    throw new HttpError(404, "Memory not found in routing index");
  }

  const sourceTier = index.tier;
  if (sourceTier === "archive") {
    const archive = requireArchiveService();
    if (!index.archive_path) {
      throw new HttpError(500, `Archived memory ${memory.id} has no archive_path`);
    }
    const payload = await archive.get(index.archive_path);
    const nextChunks = chunks !== null ? chunks : payload.chunks;
    const nextIndex: ArchivedMemoryPayload["index"] = {
      ...payload.index,
      ...indexFieldsFromMemory(memory),
      tier: "archive",
      archive_path: index.archive_path,
      last_accessed_at: index.last_accessed_at,
      access_count: index.access_count,
    };
    const nextPayload: ArchivedMemoryPayload = {
      version: 1,
      archived_at: new Date().toISOString(),
      memory,
      chunks: nextChunks,
      index: nextIndex,
    };
    await archive.put(index.archive_path, nextPayload);

    const fields: Record<string, unknown> = indexFieldsFromMemory(memory);
    if (chunks !== null) {
      fields.stub_embedding = stubEmbedding ?? chunks[0]?.embedding ?? null;
    }
    await supabaseTier.updateIndex(memory.id, memory.owner_id, fields);
    return "archive";
  }

  if (sourceTier === "zilliz") {
    throw new HttpError(
      500,
      "Zilliz is a mirrored vector index, not a source tier for memories",
    );
  }

  const adapter = tierAdapter(sourceTier);
  await adapter.update(memory, chunks);
  await supabaseTier.updateIndex(
    memory.id,
    memory.owner_id,
    indexFieldsFromMemory(memory),
  );
  const refreshed = await adapter.get(memory.id, memory.owner_id).catch(() =>
    null
  );
  if (refreshed) {
    await mirrorMemory(refreshed).catch((err) => {
      console.error("[tier-router] Zilliz mirror on update failed:", err);
    });
  }
  return sourceTier;
}

export async function deleteMemory(
  memoryId: string,
  ownerId: string,
): Promise<{ tier: TierName } | null> {
  const supabaseTier = getSupabaseTier();
  const index = await supabaseTier.getIndex(memoryId, ownerId);
  if (!index) return null;

  if (index.tier === "archive") {
    if (index.archive_path) {
      const archive = requireArchiveService();
      await archive.delete(index.archive_path);
    }
  } else if (index.tier === "zilliz") {
    throw new HttpError(
      500,
      "Zilliz is a mirrored vector index, not a source tier for memories",
    );
  } else {
    await tierAdapter(index.tier).delete(memoryId, ownerId);
  }
  await removeMirroredMemory(memoryId, ownerId).catch((err) => {
    console.error("[tier-router] Zilliz mirror delete failed:", err);
  });
  await supabaseTier.deleteIndex(memoryId, ownerId);
  return { tier: index.tier };
}

export async function promoteArchivedMemory(
  index: MemoryIndexRow,
  payload?: ArchivedMemoryPayload,
): Promise<{ tier: "supabase" | "neon"; payload: ArchivedMemoryPayload }> {
  if (index.tier !== "archive" || !index.archive_path) {
    throw new HttpError(400, "Memory is not archived");
  }
  const archive = requireArchiveService();
  const data = payload ?? await archive.get(index.archive_path);
  const selected = await selectWriteTier();
  if (selected === "archive" || selected === "zilliz") {
    throw new HttpError(500, "Cannot promote into archive tier");
  }
  const adapter = tierAdapter(selected);
  await adapter.insert({ memory: data.memory, chunks: data.chunks });
  try {
    await getSupabaseTier().updateIndex(index.memory_id, index.owner_id, {
      tier: selected,
      archive_path: null,
      stub_embedding: null,
    });
  } catch (err) {
    await adapter.delete(index.memory_id, index.owner_id).catch(() => {});
    throw err;
  }
  try {
    await archive.delete(index.archive_path);
  } catch (err) {
    console.error(
      `[tier-router] Promoted memory ${index.memory_id} but failed to delete archive object:`,
      err,
    );
  }
  return { tier: selected, payload: data };
}

interface AgentInfo {
  agent_id: string;
  name: string;
  status: string;
}

async function loadAgents(
  ownerId: string,
  ids: (string | null)[],
): Promise<Map<string, AgentInfo>> {
  const unique = [...new Set(ids.filter((id): id is string => Boolean(id)))];
  const map = new Map<string, AgentInfo>();
  if (unique.length === 0) return map;
  const supabase = getServiceClient();
  const { data, error } = await supabase
    .from("agents")
    .select("agent_id, name, status")
    .eq("owner_id", ownerId)
    .in("agent_id", unique);
  if (error) {
    console.error("[tier-router] Failed to load agent names:", error.message);
    return map;
  }
  for (const row of (data ?? []) as Record<string, unknown>[]) {
    const id = String(row.agent_id);
    map.set(id, {
      agent_id: id,
      name: String(row.name ?? ""),
      status: String(row.status ?? "active"),
    });
  }
  return map;
}

function agentName(map: Map<string, AgentInfo>, id: string | null): string {
  if (!id) return SYSTEM_AGENT_NAME;
  return map.get(id)?.name ?? "unknown-agent";
}

function cosineSimilarity(a: number[], b: number[]): number {
  const len = Math.min(a.length, b.length);
  let dot = 0;
  let na = 0;
  let nb = 0;
  for (let i = 0; i < len; i++) {
    const x = a[i];
    const y = b[i];
    dot += x * y;
    na += x * x;
    nb += y * y;
  }
  const denom = Math.sqrt(na) * Math.sqrt(nb);
  return denom === 0 ? 0 : dot / denom;
}

export interface SearchHit {
  score: number;
  tier: TierName;
  memory_id: string;
  chunk_id: string;
  chunk_index: number;
  content: string;
  title: string;
  type: MemoryType;
  source: string;
  summary: string;
  tags: string[];
  metadata: Record<string, unknown>;
  visibility: string;
  subject: string | null;
  superseded_by: string | null;
  is_superseded: boolean;
  created_by_agent_id: string | null;
  created_by_agent_name: string;
  created_at: string;
  updated_at: string;
  last_confirmed: string | null;
  stale_after: string | null;
  stale: boolean;
  last_updated_by_agent_id: string | null;
  last_updated_by_agent_name: string | null;
  external_id: string | null;
  s3_bucket: string | null;
  s3_key: string | null;
  mime_type: string | null;
  size_bytes: number | null;
  attribution: {
    agent_id: string | null;
    agent_name: string;
    created_at: string;
    source: string;
    session_id?: string | null;
    task_id?: string | null;
  };
  conflict: boolean;
  conflict_group_size: number;
  conflicting_memory_ids: string[];
  archive_path?: string | null;
  promoted?: boolean;
  promoted_to?: "supabase" | "neon";
  score_details?: HybridScoreDetails;
  rank_score: number;
}

export interface SearchRetrievalInfo {
  strategy: "hybrid" | "semantic";
  signals: string[];
  intent: "exact" | "temporal" | "semantic" | null;
  temporal_intent: boolean;
  terms: string[];
  identifiers: string[];
  weights: HybridWeights | null;
  keyword_available: boolean;
}

export interface SearchOutcome {
  results: SearchHit[];
  tiers_searched: TierName[];
  warnings: string[];
  retrieval: SearchRetrievalInfo;
  freshness: {
    candidates: number;
    stale: number;
    include_stale: boolean;
    stale_only: boolean;
    sort_by: string;
    sort_order: "asc" | "desc";
  };
}

interface CandidateHit {
  raw: RawSearchRow;
  archive_path?: string | null;
  promoted?: boolean;
  promoted_to?: "supabase" | "neon";
}

function rawFromArchive(
  stub: {
    memory_id: string;
    similarity: number;
    archive_path: string;
    access_count?: number;
    last_accessed_at?: string | null;
  },
  memory: MemoryRow,
  chunks: ChunkRow[],
  embedding: number[],
): { raw: RawSearchRow; bestChunk: ChunkRow | null } {
  let bestChunk: ChunkRow | null = null;
  let bestSim = -Infinity;
  for (const chunk of chunks) {
    const sim = cosineSimilarity(embedding, chunk.embedding);
    if (sim > bestSim) {
      bestSim = sim;
      bestChunk = chunk;
    }
  }
  const similarity = bestChunk ? Math.max(bestSim, stub.similarity) : stub.similarity;
  const raw: RawSearchRow = {
    chunk_id: bestChunk?.id ?? `${memory.id}-archive`,
    memory_id: memory.id,
    content: bestChunk?.content ?? memory.content ?? memory.summary,
    chunk_index: bestChunk?.chunk_index ?? 0,
    similarity,
    keyword_score: 0,
    title: memory.title,
    type: memory.type,
    source: memory.source,
    tags: memory.tags,
    metadata: memory.metadata,
    summary: memory.summary,
    visibility: memory.visibility,
    created_by_agent_id: memory.created_by_agent_id,
    created_at: memory.created_at,
    updated_at: memory.updated_at,
    last_updated_by_agent_id: memory.last_updated_by_agent_id,
    external_id: memory.external_id,
    s3_bucket: memory.s3_bucket,
    s3_key: memory.s3_key,
    mime_type: memory.mime_type,
    size_bytes: memory.size_bytes,
    subject: memory.subject,
    superseded_by: memory.superseded_by,
    content_hash: memory.content_hash,
    status: memory.status,
    error: memory.error,
    last_confirmed: memory.last_confirmed,
    stale_after: memory.stale_after,
    last_accessed_at: stub.last_accessed_at ?? null,
    access_count: stub.access_count ?? 0,
    tier: "archive",
  };
  return { raw, bestChunk };
}

export async function searchMemories(query: SearchQuery): Promise<SearchOutcome> {
  const supabaseTier = getSupabaseTier();
  const warnings: string[] = [];
  const tiersSearched: TierName[] = ["supabase"];
  const queryText = query.queryText?.trim() ?? "";
  const hybridEnabled = queryText.length > 0;
  const analysis = hybridEnabled ? analyzeQuery(queryText) : null;

  // Fetch a wider candidate pool than the requested topK so answers from other
  // agents about the same conflict `subject` can still be pulled in and marked
  // even when they fall just outside the requested count.
  const candidateQuery: SearchQuery = {
    ...query,
    // Hybrid scoring filters on the fused score, so semantic recall runs a
    // little wider than the caller's threshold. Semantic-only callers (e.g.
    // near-duplicate detection) keep their exact threshold.
    threshold: hybridEnabled
      ? Math.max(0.12, query.threshold - 0.2)
      : query.threshold,
    topK: Math.min(100, Math.max(query.topK * 5, 20)),
  };
  const keywordQuery: SearchQuery = {
    ...query,
    threshold: 0,
    topK: Math.min(100, Math.max(query.topK * 5, 40)),
  };

  const keywordCall = (
    fn: (q: SearchQuery) => Promise<RawSearchRow[]>,
    label: string,
  ) =>
    hybridEnabled
      ? fn(keywordQuery).then(
        (rows) => ({ rows, error: null as string | null }),
      ).catch((err) => {
        console.error(`[tier-router] ${label} keyword search failed:`, err);
        return { rows: [] as RawSearchRow[], error: errorMessage(err) };
      })
      : Promise.resolve({ rows: [] as RawSearchRow[], error: null as string | null });

  const hotPromise = supabaseTier.search(candidateQuery);
  const hotKeywordPromise = keywordCall(
    (q) => supabaseTier.searchKeyword(q),
    "Supabase",
  );

  const neonTier = getNeonTier();
  const neonPromise = neonTier
    ? neonTier.search(candidateQuery).then(
      (rows) => ({ rows, error: null as string | null }),
    ).catch((err) => ({ rows: [] as RawSearchRow[], error: errorMessage(err) }))
    : Promise.resolve({ rows: [] as RawSearchRow[], error: null as string | null });
  const neonKeywordPromise = neonTier && hybridEnabled && neonTier.searchKeyword
    ? keywordCall((q) => neonTier.searchKeyword!(q), "Neon")
    : Promise.resolve({ rows: [] as RawSearchRow[], error: null as string | null });
  if (neonTier) tiersSearched.push("neon");

  const archiveService = getArchiveService();
  const stubPromise = archiveService
    ? supabaseTier.searchStubs(candidateQuery).then(
      (rows) => ({ rows, error: null as string | null }),
    ).catch((err) => ({
      rows: [] as Awaited<ReturnType<typeof supabaseTier.searchStubs>>,
      error: errorMessage(err),
    }))
    : Promise.resolve({
      rows: [] as Awaited<ReturnType<typeof supabaseTier.searchStubs>>,
      error: null as string | null,
    });
  const stubKeywordPromise = archiveService && hybridEnabled
    ? supabaseTier.searchStubsKeyword(keywordQuery).then(
      (rows) => ({ rows, error: null as string | null }),
    ).catch((err) => ({
      rows: [] as Awaited<ReturnType<typeof supabaseTier.searchStubsKeyword>>,
      error: errorMessage(err),
    }))
    : Promise.resolve({
      rows: [] as Awaited<ReturnType<typeof supabaseTier.searchStubsKeyword>>,
      error: null as string | null,
    });
  if (archiveService) tiersSearched.push("archive");

  const zillizPromise = isZillizConfigured()
    ? searchMirroredMemory(candidateQuery).then(
      (rows) => ({ rows, error: null as string | null }),
    ).catch((err) => ({
      rows: [] as RawSearchRow[],
      error: errorMessage(err),
    }))
    : Promise.resolve({
      rows: [] as RawSearchRow[],
      error: null as string | null,
    });
  if (isZillizConfigured()) tiersSearched.push("zilliz");

  const [
    hotRows,
    hotKeyword,
    neonResult,
    neonKeyword,
    stubResult,
    stubKeyword,
    zillizResult,
  ] = await Promise.all([
    hotPromise,
    hotKeywordPromise,
    neonPromise,
    neonKeywordPromise,
    stubPromise,
    stubKeywordPromise,
    zillizPromise,
  ]);
  if (neonResult.error) {
    warnings.push(`Warm tier (Neon) search failed: ${neonResult.error}`);
    console.error("[tier-router] Neon search failed:", neonResult.error);
  }
  if (stubResult.error) {
    warnings.push(`Archive stub search failed: ${stubResult.error}`);
    console.error("[tier-router] Archive stub search failed:", stubResult.error);
  }
  if (zillizResult.error) {
    warnings.push(`Zilliz vector index search failed: ${zillizResult.error}`);
    console.error("[tier-router] Zilliz search failed:", zillizResult.error);
  }
  let keywordAvailable = hybridEnabled;
  for (
    const [label, result] of [
      ["hot tier", hotKeyword],
      ["warm tier (Neon)", neonKeyword],
      ["archive stubs", stubKeyword],
    ] as const
  ) {
    if (result.error) {
      keywordAvailable = false;
      warnings.push(`Hybrid keyword search failed (${label}): ${result.error}`);
    }
  }

  // Collect all candidate chunks (semantic + keyword, hot + warm). The same
  // chunk can arrive from both signals; keep the strongest signal values.
  const chunkCandidates = new Map<string, CandidateHit>();
  const considerChunk = (candidate: CandidateHit) => {
    const existing = chunkCandidates.get(candidate.raw.chunk_id);
    if (!existing) {
      chunkCandidates.set(candidate.raw.chunk_id, candidate);
      return;
    }
    existing.raw = {
      ...existing.raw,
      similarity: Math.max(existing.raw.similarity, candidate.raw.similarity),
      keyword_score: Math.max(
        existing.raw.keyword_score ?? 0,
        candidate.raw.keyword_score ?? 0,
      ),
    };
    existing.archive_path = existing.archive_path ?? candidate.archive_path;
    existing.promoted = existing.promoted || candidate.promoted;
    existing.promoted_to = existing.promoted_to ?? candidate.promoted_to;
  };
  for (
    const raw of [
      ...hotRows,
      ...hotKeyword.rows,
      ...neonResult.rows,
      ...neonKeyword.rows,
      ...zillizResult.rows,
    ]
  ) {
    considerChunk({ raw: { ...raw } });
  }

  // Merge archive stub signals (semantic + keyword) before hydration.
  const stubsByMemory = new Map<string, StubSearchRow>();
  for (const stub of [...stubResult.rows, ...stubKeyword.rows]) {
    const existing = stubsByMemory.get(stub.memory_id);
    if (!existing) {
      stubsByMemory.set(stub.memory_id, { ...stub });
      continue;
    }
    existing.similarity = Math.max(existing.similarity, stub.similarity);
    existing.keyword_score = Math.max(
      existing.keyword_score ?? 0,
      stub.keyword_score ?? 0,
    );
  }
  const stubs = [...stubsByMemory.values()]
    .sort((a, b) =>
      (b.similarity + (b.keyword_score ?? 0)) -
      (a.similarity + (a.keyword_score ?? 0))
    )
    .slice(0, Math.min(20, Math.max(query.topK * 2, 5)));

  // Hydrate archive stubs from cold storage.
  if (archiveService && stubs.length > 0) {
    const hydrated = await Promise.all(stubs.map(async (stub) => {
      try {
        const payload = await archiveService.get(stub.archive_path);
        const { raw } = rawFromArchive(
          stub,
          payload.memory,
          payload.chunks,
          query.embedding,
        );
        if (stub.keyword_score != null) raw.keyword_score = stub.keyword_score;
        const index = normalizeIndexRow({
          memory_id: stub.memory_id,
          owner_id: query.ownerId,
          created_by_agent_id: payload.memory.created_by_agent_id,
          created_at: payload.memory.created_at,
          last_updated_by_agent_id: payload.memory.last_updated_by_agent_id,
          updated_at: payload.memory.updated_at,
          source: payload.memory.source,
          session_id: payload.memory.session_id,
          task_id: payload.memory.task_id,
          visibility: payload.memory.visibility,
          allowed_agent_ids: payload.memory.allowed_agent_ids,
          type: payload.memory.type,
          title: payload.memory.title,
          tags: payload.memory.tags,
          summary: payload.memory.summary,
          metadata: payload.memory.metadata,
          external_id: payload.memory.external_id,
          subject: payload.memory.subject,
          superseded_by: payload.memory.superseded_by,
          last_confirmed: payload.memory.last_confirmed,
          stale_after: payload.memory.stale_after,
          tier: "archive",
          archive_path: stub.archive_path,
          last_accessed_at: stub.last_accessed_at,
          access_count: stub.access_count,
          stub_embedding: null,
        });
        let promoted = false;
        let promotedTo: "supabase" | "neon" | undefined;
        if (query.promoteArchived) {
          try {
            const result = await promoteArchivedMemory(index, payload);
            promoted = true;
            promotedTo = result.tier;
          } catch (err) {
            warnings.push(
              `Failed to promote archived memory ${stub.memory_id}: ${errorMessage(err)}`,
            );
          }
        }
        return {
          candidate: {
            raw,
            archive_path: stub.archive_path,
            promoted,
            promoted_to: promotedTo,
          } as CandidateHit,
          error: null as string | null,
        };
      } catch (err) {
        return { candidate: null, error: errorMessage(err) };
      }
    }));
    for (const item of hydrated) {
      if (item.error) {
        warnings.push(`Failed to restore archived memory: ${item.error}`);
        continue;
      }
      if (item.candidate) considerChunk(item.candidate);
    }
  }

  const now = Date.now();
  const isStale = (raw: RawSearchRow): boolean => {
    if (!raw.stale_after) return false;
    const stamp = Date.parse(raw.stale_after);
    return Number.isFinite(stamp) && now > stamp;
  };
  interface ScoredCandidate extends CandidateHit {
    rank_score: number;
    score_details?: HybridScoreDetails;
  }
  let scored: ScoredCandidate[] = [...chunkCandidates.values()].map((candidate) => {
    if (analysis) {
      const hybrid = scoreHybridCandidate({
        similarity: candidate.raw.similarity,
        keyword_score: candidate.raw.keyword_score ?? 0,
        title: candidate.raw.title,
        tags: candidate.raw.tags,
        subject: candidate.raw.subject,
        summary: candidate.raw.summary,
        content: candidate.raw.content,
        metadata: candidate.raw.metadata,
        external_id: candidate.raw.external_id,
        last_confirmed: candidate.raw.last_confirmed,
        updated_at: candidate.raw.updated_at,
        created_at: candidate.raw.created_at,
        stale_after: candidate.raw.stale_after,
        superseded_by: candidate.raw.superseded_by,
        access_count: candidate.raw.access_count,
        last_accessed_at: candidate.raw.last_accessed_at,
      }, analysis, { threshold: query.threshold, now });
      return {
        ...candidate,
        rank_score: hybrid.score,
        score_details: hybrid.details,
      };
    }
    const lastFresh = Date.parse(
      candidate.raw.last_confirmed ??
        candidate.raw.updated_at ??
        candidate.raw.created_at,
    );
    const ageDays = Number.isFinite(lastFresh)
      ? Math.max(0, (now - lastFresh) / 86_400_000)
      : 0;
    const recency = Math.max(0, 1 - ageDays / 180) * 0.02;
    return {
      ...candidate,
      rank_score: candidate.raw.similarity + recency,
    };
  });
  if (analysis) {
    scored = scored.filter((candidate) => candidate.rank_score >= query.threshold);
  }

  // Keep the best scoring chunk per memory across hot + warm tiers.
  const bestByMemory = new Map<string, ScoredCandidate>();
  for (const candidate of scored) {
    const existing = bestByMemory.get(candidate.raw.memory_id);
    if (
      !existing ||
      candidate.rank_score > existing.rank_score ||
      (candidate.rank_score === existing.rank_score &&
        candidate.raw.similarity > existing.raw.similarity)
    ) {
      bestByMemory.set(candidate.raw.memory_id, candidate);
    }
  }
  let candidates = [...bestByMemory.values()];

  const freshness = query.freshness ?? null;
  if (freshness) {
    if (freshness.staleOnly === true) {
      candidates = candidates.filter((candidate) => isStale(candidate.raw));
    } else if (freshness.includeStale === false) {
      candidates = candidates.filter((candidate) => !isStale(candidate.raw));
    }
  }
  const freshnessCount = {
    total: candidates.length,
    stale: candidates.filter((candidate) => isStale(candidate.raw)).length,
  };

  const compareHits = (
    a: { raw: RawSearchRow; rank_score: number },
    b: { raw: RawSearchRow; rank_score: number },
  ) => {
    const sameSubject = a.raw.subject && b.raw.subject &&
      a.raw.subject === b.raw.subject;
    if (sameSubject && Math.abs(a.rank_score - b.rank_score) <= 0.05) {
      return b.raw.created_at.localeCompare(a.raw.created_at);
    }
    const diff = b.rank_score - a.rank_score;
    if (Math.abs(diff) > 1e-9) return diff;
    return b.raw.created_at.localeCompare(a.raw.created_at);
  };

  const sortField = freshness?.sortBy ?? "relevance";
  const sortOrder = freshness?.sortOrder ?? "desc";
  const fieldValue = (
    raw: RawSearchRow,
    field: "updated_at" | "last_confirmed" | "stale_after",
  ): number => {
    const parsed = Date.parse(String(raw[field] ?? ""));
    return Number.isFinite(parsed) ? parsed : 0;
  };
  const compareSelected = (
    a: { raw: RawSearchRow; rank_score: number },
    b: { raw: RawSearchRow; rank_score: number },
  ) => {
    if (sortField === "relevance") {
      const base = compareHits(a, b);
      return sortOrder === "asc" ? -base : base;
    }
    const delta = fieldValue(a.raw, sortField) - fieldValue(b.raw, sortField);
    if (delta !== 0) return sortOrder === "asc" ? delta : -delta;
    return compareHits(a, b);
  };

  candidates.sort(compareSelected);
  const top = candidates.slice(0, query.topK);

  // Pull in other returned versions sharing a conflict subject so the reader
  // always sees all known facts about the subject.
  const topSubjects = new Set(
    top.map((c) => c.raw.subject).filter((s): s is string => Boolean(s)),
  );
  const expanded = [...top];
  const present = new Set(top.map((c) => c.raw.memory_id));
  for (const candidate of candidates) {
    if (present.has(candidate.raw.memory_id)) continue;
    if (candidate.raw.subject && topSubjects.has(candidate.raw.subject)) {
      expanded.push(candidate);
      present.add(candidate.raw.memory_id);
    }
  }
  const maxExpanded = Math.max(query.topK * 2, query.topK + 10);
  const selected = expanded.slice(0, maxExpanded).sort(compareSelected);

  // Conflict groups by subject.
  const subjectGroups = new Map<string, string[]>();
  for (const hit of selected) {
    const subject = hit.raw.subject;
    if (!subject) continue;
    const list = subjectGroups.get(subject) ?? [];
    list.push(hit.raw.memory_id);
    subjectGroups.set(subject, list);
  }

  const agents = await loadAgents(
    query.ownerId,
    selected.map((c) => c.raw.created_by_agent_id),
  );

  const results: SearchHit[] = selected.map((candidate) => {
    const raw = candidate.raw;
    const group = raw.subject ? subjectGroups.get(raw.subject) ?? [] : [];
    const isConflict = group.length > 1;
    const createdAt = raw.created_at;
    return {
      score: Number(analysis ? candidate.rank_score : raw.similarity),
      tier: raw.tier,
      memory_id: raw.memory_id,
      chunk_id: raw.chunk_id,
      chunk_index: raw.chunk_index,
      content: raw.content,
      title: raw.title,
      type: raw.type,
      source: raw.source,
      summary: raw.summary,
      tags: raw.tags,
      metadata: raw.metadata,
      visibility: raw.visibility,
      subject: raw.subject,
      superseded_by: raw.superseded_by,
      is_superseded: Boolean(raw.superseded_by),
      created_by_agent_id: raw.created_by_agent_id,
      created_by_agent_name: agentName(agents, raw.created_by_agent_id),
      created_at: createdAt,
      updated_at: raw.updated_at,
      last_confirmed: raw.last_confirmed,
      stale_after: raw.stale_after,
      stale: isStale(raw),
      last_updated_by_agent_id: raw.last_updated_by_agent_id,
      last_updated_by_agent_name: raw.last_updated_by_agent_id
        ? agentName(agents, raw.last_updated_by_agent_id)
        : null,
      external_id: raw.external_id,
      s3_bucket: raw.s3_bucket,
      s3_key: raw.s3_key,
      mime_type: raw.mime_type,
      size_bytes: raw.size_bytes,
      attribution: {
        agent_id: raw.created_by_agent_id,
        agent_name: agentName(agents, raw.created_by_agent_id),
        created_at: createdAt,
        source: raw.source,
      },
      conflict: isConflict,
      conflict_group_size: group.length,
      conflicting_memory_ids: isConflict
        ? group.filter((id) => id !== raw.memory_id)
        : [],
      ...(query.explain && candidate.score_details
        ? { score_details: candidate.score_details }
        : {}),
      ...(raw.tier === "archive"
        ? {
          archive_path: candidate.archive_path ?? null,
          promoted: candidate.promoted ?? false,
          ...(candidate.promoted_to ? { promoted_to: candidate.promoted_to } : {}),
        }
        : {}),
      rank_score: candidate.rank_score,
    };
  });

  // Update access tracking for every returned memory (best-effort).
  try {
    await supabaseTier.recordAccess(
      query.ownerId,
      results.map((r) => r.memory_id),
    );
  } catch (err) {
    console.error("[tier-router] record access failed:", err);
  }

  return {
    results,
    tiers_searched: tiersSearched,
    warnings,
    retrieval: analysis
      ? {
        strategy: "hybrid" as const,
        signals: [
          "semantic",
          "bm25_keyword",
          "entity",
          "recency",
          "access",
        ],
        intent: analysis.intent,
        temporal_intent: analysis.temporal_intent,
        terms: analysis.terms,
        identifiers: analysis.identifiers,
        weights: weightsFor(analysis),
        keyword_available: keywordAvailable,
      }
      : {
        strategy: "semantic" as const,
        signals: ["semantic", "recency", "access"],
        intent: null,
        temporal_intent: false,
        terms: [],
        identifiers: [],
        weights: null,
        keyword_available: false,
      },
    freshness: {
      candidates: freshnessCount.total,
      stale: freshnessCount.stale,
      include_stale: freshness?.includeStale ?? true,
      stale_only: freshness?.staleOnly ?? false,
      sort_by: sortField,
      sort_order: sortOrder,
    },
  };
}

export interface ArchiveRunResult {
  archived: number;
  failed: number;
  scanned: number;
  cutoff: string;
  older_than_days: number;
  results: Array<{
    memory_id: string;
    status: "archived" | "failed";
    tier_before?: TierName;
    archive_path?: string;
    bytes?: number;
    error?: string;
  }>;
}

export async function archiveOldMemories(opts: {
  ownerId: string;
  olderThanDays?: number;
  limit?: number;
}): Promise<ArchiveRunResult> {
  const settings = getTierSettings();
  const archive = requireArchiveService();
  const supabaseTier = getSupabaseTier();
  const days = opts.olderThanDays ?? settings.archiveAfterDays;
  const limit = Math.max(1, Math.min(500, Math.floor(opts.limit ?? settings.archiveBatchLimit)));
  const cutoff = new Date(Date.now() - days * 86_400_000).toISOString();

  const candidates = await supabaseTier.archiveCandidates(
    opts.ownerId,
    cutoff,
    limit,
  );
  const results: ArchiveRunResult["results"] = [];

  // Embed short summaries for stub vectors in one batch.
  let stubVectors: number[][] | null = null;
  if (candidates.length > 0) {
    try {
      stubVectors = await embedTexts(
        candidates.map((c) => `${c.title}\n${c.summary}`.trim().slice(0, 2000)),
      );
    } catch (err) {
      console.error(
        "[tier-router] Failed to embed archive stub summaries; falling back to first chunk embedding:",
        err,
      );
      stubVectors = null;
    }
  }

  for (let i = 0; i < candidates.length; i++) {
    const candidate = candidates[i];
    const sourceTier = candidate.tier;
    if (sourceTier !== "supabase" && sourceTier !== "neon") continue;
    const memoryId = candidate.memory_id;
    try {
      const record = await tierAdapter(sourceTier).get(memoryId, opts.ownerId);
      if (!record) {
        results.push({
          memory_id: memoryId,
          status: "failed",
          tier_before: sourceTier,
          error: "Source record not found in tier",
        });
        continue;
      }

      const archivePath = archivePathFor(opts.ownerId, memoryId);
      const payload: ArchivedMemoryPayload = {
        version: 1,
        archived_at: new Date().toISOString(),
        memory: record.memory,
        chunks: record.chunks,
        index: indexSnapshot(candidate),
      };
      const put = await archive.put(archivePath, payload);

      const stubEmbedding = stubVectors?.[i] ?? record.chunks[0]?.embedding ?? null;
      try {
        await supabaseTier.updateIndex(memoryId, opts.ownerId, {
          tier: "archive",
          archive_path: archivePath,
          stub_embedding: stubEmbedding,
        });
      } catch (err) {
        await archive.delete(archivePath).catch(() => {});
        throw err;
      }

      try {
        await tierAdapter(sourceTier).delete(memoryId, opts.ownerId);
      } catch (err) {
        // Roll back index and archive object so the memory stays consistent.
        await supabaseTier.updateIndex(memoryId, opts.ownerId, {
          tier: sourceTier,
          archive_path: null,
          stub_embedding: null,
        }).catch(() => {});
        await archive.delete(archivePath).catch(() => {});
        throw err;
      }

      results.push({
        memory_id: memoryId,
        status: "archived",
        tier_before: sourceTier,
        archive_path: archivePath,
        bytes: put.bytes,
      });
    } catch (err) {
      results.push({
        memory_id: memoryId,
        status: "failed",
        tier_before: sourceTier,
        error: errorMessage(err),
      });
    }
  }

  return {
    archived: results.filter((r) => r.status === "archived").length,
    failed: results.filter((r) => r.status === "failed").length,
    scanned: candidates.length,
    cutoff,
    older_than_days: days,
    results,
  };
}

export async function getUsageSnapshot(force = false) {
  const settings = getTierSettings();
  const [hotResult, neonResult, archiveResult, rawResult] = await Promise.allSettled([
    getHotUsage(force),
    getNeonUsage(force),
    (async () => {
      const archive = getArchiveService();
      if (!archive) return null;
      return await archive.usage();
    })(),
    getContaboFileUsage(),
  ]);

  const hotUsage = hotResult.status === "fulfilled" ? hotResult.value : null;
  const neonUsage = neonResult.status === "fulfilled" ? neonResult.value : null;
  const archiveUsage = archiveResult.status === "fulfilled" ? archiveResult.value : null;
  const rawUsage = rawResult.status === "fulfilled" ? rawResult.value : null;
  const tierCounts = (hotUsage?.tier_counts ?? {}) as Record<string, number>;

  const hotLimit = settings.hotMaxBytes * settings.hotThreshold;
  const warmLimit = settings.warmMaxBytes * settings.warmThreshold;

  const hotBreakdown = hotUsage?.memory_breakdown ??
    emptyMemoryBreakdown(hotUsage?.memories ?? 0);
  const neonBreakdown = neonUsage?.memory_breakdown ??
    emptyMemoryBreakdown(neonUsage?.memories ?? 0);
  const memoryBreakdown = mergeMemoryBreakdowns([hotBreakdown, neonBreakdown]);
  const byAgent: AgentUsage[] = hotUsage?.by_agent ?? [];
  const rawTracked = {
    count: memoryBreakdown.raw_file_count,
    bytes: memoryBreakdown.raw_file_bytes,
    by_status: memoryBreakdown.file_statuses,
  };
  const rawFileBytes = rawUsage?.configured && rawUsage.error === null
    ? rawUsage.bytes
    : rawTracked.bytes;
  const rawFileObjects = rawUsage?.configured && rawUsage.error === null
    ? rawUsage.objects
    : rawTracked.count;
  const databaseBytes = Number(hotUsage?.database_bytes ?? 0) +
    Number(neonUsage?.database_bytes ?? 0);
  const archiveBytes = Number(archiveUsage?.bytes ?? 0);
  const typeCount = (type: string): number =>
    Number(memoryBreakdown.by_type[type]?.count ?? 0);

  return {
    thresholds: {
      hot_tier_max_bytes: settings.hotMaxBytes,
      hot_tier_threshold: settings.hotThreshold,
      hot_tier_warn_at_bytes: hotLimit,
      warm_tier_max_bytes: settings.warmMaxBytes,
      warm_tier_threshold: settings.warmThreshold,
      warm_tier_warn_at_bytes: warmLimit,
      archive_after_days: settings.archiveAfterDays,
      archive_batch_limit: settings.archiveBatchLimit,
    },
    summary: {
      memories: memoryBreakdown.total,
      chunks: Number(hotUsage?.chunks ?? 0) + Number(neonUsage?.chunks ?? 0),
      agents: Number(hotUsage?.agents ?? 0),
      files: typeCount("file"),
      documents: typeCount("document"),
      facts: typeCount("fact"),
      raw_file_bytes: memoryBreakdown.raw_file_bytes,
      text_bytes: memoryBreakdown.text_bytes,
      summary_bytes: memoryBreakdown.summary_bytes,
      chunk_text_bytes: memoryBreakdown.chunk_text_bytes,
      vector_bytes: memoryBreakdown.vector_bytes,
      database_bytes: databaseBytes,
      file_storage_bytes: rawFileBytes,
      archive_bytes: archiveBytes,
      total_bytes: databaseBytes + rawFileBytes + archiveBytes,
      files_failed: Number(memoryBreakdown.file_statuses.failed ?? 0),
      files_pending: Number(memoryBreakdown.file_statuses.pending ?? 0) +
        Number(memoryBreakdown.file_statuses.processing ?? 0),
      files_ready: Number(memoryBreakdown.file_statuses.ready ?? 0),
    },
    memory: {
      total: memoryBreakdown.total,
      by_type: memoryBreakdown.by_type,
      by_status: memoryBreakdown.by_status,
      file_statuses: memoryBreakdown.file_statuses,
      raw_file_count: memoryBreakdown.raw_file_count,
      raw_file_bytes: memoryBreakdown.raw_file_bytes,
      text_bytes: memoryBreakdown.text_bytes,
      summary_bytes: memoryBreakdown.summary_bytes,
      chunk_text_bytes: memoryBreakdown.chunk_text_bytes,
      chunk_tokens: memoryBreakdown.chunk_tokens,
      vector_bytes: memoryBreakdown.vector_bytes,
      latest_memory_at: memoryBreakdown.latest_memory_at,
      latest_memory_updated_at: memoryBreakdown.latest_memory_updated_at,
      latest_chunk_at: memoryBreakdown.latest_chunk_at,
    },
    storage: {
      raw_files: {
        provider: "contabo_s3",
        configured: rawUsage?.configured === true,
        bucket: rawUsage?.bucket ?? null,
        prefix: rawUsage?.prefix ?? null,
        objects: rawFileObjects,
        bytes: rawFileBytes,
        live: rawUsage?.configured === true && rawUsage.error === null,
        tracked: rawTracked,
        error: rawUsage?.error ??
          (rawResult.status === "rejected"
            ? errorMessage(rawResult.reason)
            : null),
      },
      vectors: {
        chunks: Number(hotUsage?.chunks ?? 0) + Number(neonUsage?.chunks ?? 0),
        vector_bytes: memoryBreakdown.vector_bytes,
        chunk_text_bytes: memoryBreakdown.chunk_text_bytes,
        chunk_tokens: memoryBreakdown.chunk_tokens,
        embedding_model: Deno.env.get("EMBEDDING_MODEL")?.trim() ||
          "@cf/baai/bge-m3",
        embedding_dimensions: Number(
          Deno.env.get("EMBEDDING_DIMENSIONS")?.trim() || "1024",
        ),
        by_tier: {
          supabase: Number(hotUsage?.chunks ?? 0),
          neon: Number(neonUsage?.chunks ?? 0),
          archive: Number(tierCounts.archive ?? 0),
        },
      },
      databases: {
        supabase: {
          configured: true,
          ...bytesCapacity(
            Number(hotUsage?.database_bytes ?? 0),
            settings.hotMaxBytes,
          ),
          tables_bytes: Number(hotUsage?.tables_bytes ?? 0),
          limit_source: "HOT_TIER_MAX_BYTES",
          over_threshold: Number(hotUsage?.database_bytes ?? 0) >= hotLimit,
        },
        neon: {
          configured: isNeonConfigured(),
          ...bytesCapacity(
            Number(neonUsage?.database_bytes ?? 0),
            settings.warmMaxBytes,
          ),
          tables_bytes: Number(neonUsage?.tables_bytes ?? 0),
          limit_source: "WARM_TIER_MAX_BYTES",
          over_threshold: Number(neonUsage?.database_bytes ?? 0) >= warmLimit,
        },
      },
      archive: {
        configured: getArchiveService() !== null,
        objects: Number(archiveUsage?.objects ?? 0),
        bytes: archiveBytes,
      },
    },
    by_agent: byAgent,
    supabase: hotUsage
      ? {
        configured: true,
        ...hotUsage,
        limit_bytes: settings.hotMaxBytes,
        utilization: settings.hotMaxBytes > 0
          ? hotUsage.database_bytes / settings.hotMaxBytes
          : 0,
        over_threshold: hotUsage.database_bytes >= hotLimit,
      }
      : {
        configured: true,
        error: hotResult.status === "rejected"
          ? errorMessage(hotResult.reason)
          : "unknown error",
      },
    neon: neonUsage
      ? {
        configured: true,
        ...neonUsage,
        limit_bytes: settings.warmMaxBytes,
        utilization: settings.warmMaxBytes > 0
          ? neonUsage.database_bytes / settings.warmMaxBytes
          : 0,
        over_threshold: neonUsage.database_bytes >= warmLimit,
      }
      : {
        configured: isNeonConfigured(),
        ...(neonResult.status === "rejected"
          ? { error: errorMessage(neonResult.reason) }
          : {}),
      },
    archive: archiveUsage
      ? { configured: true, ...archiveUsage }
      : {
        configured: getArchiveService() !== null,
        ...(archiveResult.status === "rejected"
          ? { error: errorMessage(archiveResult.reason) }
          : { objects: 0, bytes: 0 }),
      },
    index: {
      total: Number(tierCounts.supabase ?? 0) + Number(tierCounts.neon ?? 0) +
        Number(tierCounts.archive ?? 0),
      hot_memories: Number(hotUsage?.memories ?? 0),
      hot_chunks: Number(hotUsage?.chunks ?? 0),
      agents: Number(hotUsage?.agents ?? 0),
      by_tier: {
        supabase: Number(tierCounts.supabase ?? 0),
        neon: Number(tierCounts.neon ?? 0),
        archive: Number(tierCounts.archive ?? 0),
      },
    },
    next_write_tier: await selectWriteTier(force).catch((err) => ({
      error: errorMessage(err),
    })),
  };
}
