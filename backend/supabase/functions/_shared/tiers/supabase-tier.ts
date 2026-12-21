import { getServiceClient } from "../supabase.ts";
import { HttpError } from "../http.ts";
import {
  normalizeAgentUsage,
  normalizeMemoryBreakdown,
} from "./usage.ts";
import type {
  ChunkRow,
  MemoryIndexRow,
  MemoryRow,
  MemoryTier,
  RawSearchRow,
  SearchQuery,
  StubSearchRow,
  TierRecord,
  UsageStats,
} from "./types.ts";

const CHUNK_INSERT_BATCH = 100;

function toIsoTimestamp(value: unknown): string {
  if (value instanceof Date) return value.toISOString();
  return String(value);
}

function toIsoTimestampOrNull(value: unknown): string | null {
  return value == null ? null : toIsoTimestamp(value);
}

export function parseVector(value: unknown): number[] {
  if (Array.isArray(value)) {
    const nums = value.map((v) => Number(v));
    if (nums.every((n) => Number.isFinite(n))) return nums;
  }
  if (typeof value === "string") {
    const text = value.trim();
    try {
      const parsed = JSON.parse(text);
      if (Array.isArray(parsed)) return parsed.map((v) => Number(v));
    } catch {
      // Fall through to the malformed-vector error below.
    }
  }
  throw new Error("Invalid vector value returned by the database");
}

export function normalizeMemoryRow(row: Record<string, unknown>): MemoryRow {
  return {
    id: String(row.id),
    owner_id: String(row.owner_id),
    created_by_agent_id: row.created_by_agent_id == null ? null : String(row.created_by_agent_id),
    created_at: toIsoTimestamp(row.created_at),
    last_updated_by_agent_id: row.last_updated_by_agent_id == null
      ? null
      : String(row.last_updated_by_agent_id),
    updated_at: toIsoTimestamp(row.updated_at),
    source: row.source as MemoryRow["source"],
    session_id: row.session_id == null ? null : String(row.session_id),
    task_id: row.task_id == null ? null : String(row.task_id),
    visibility: row.visibility as MemoryRow["visibility"],
    allowed_agent_ids: Array.isArray(row.allowed_agent_ids)
      ? row.allowed_agent_ids.map(String)
      : [],
    type: row.type as MemoryRow["type"],
    title: String(row.title),
    content: row.content == null ? null : String(row.content),
    summary: String(row.summary ?? ""),
    tags: Array.isArray(row.tags) ? row.tags.map(String) : [],
    metadata: (row.metadata && typeof row.metadata === "object")
      ? row.metadata as Record<string, unknown>
      : {},
    subject: row.subject == null ? null : String(row.subject),
    superseded_by: row.superseded_by == null ? null : String(row.superseded_by),
    external_id: row.external_id == null ? null : String(row.external_id),
    content_hash: row.content_hash == null ? null : String(row.content_hash),
    s3_bucket: row.s3_bucket == null ? null : String(row.s3_bucket),
    s3_key: row.s3_key == null ? null : String(row.s3_key),
    etag: row.etag == null ? null : String(row.etag),
    mime_type: row.mime_type == null ? null : String(row.mime_type),
    size_bytes: row.size_bytes == null ? null : Number(row.size_bytes),
    status: row.status as MemoryRow["status"],
    error: row.error == null ? null : String(row.error),
    chunk_count: Number(row.chunk_count ?? 0),
    last_confirmed: toIsoTimestampOrNull(row.last_confirmed),
    stale_after: toIsoTimestampOrNull(row.stale_after),
  };
}

export function normalizeChunkRow(row: Record<string, unknown>): ChunkRow {
  return {
    id: String(row.id),
    memory_id: String(row.memory_id),
    owner_id: String(row.owner_id),
    chunk_index: Number(row.chunk_index),
    content: String(row.content),
    token_count: Number(row.token_count ?? 0),
    embedding: parseVector(row.embedding),
    metadata: (row.metadata && typeof row.metadata === "object")
      ? row.metadata as Record<string, unknown>
      : {},
    created_at: toIsoTimestamp(row.created_at),
  };
}

export function normalizeRawSearchRow(
  row: Record<string, unknown>,
): Omit<RawSearchRow, "tier"> {
  return {
    chunk_id: String(row.chunk_id),
    memory_id: String(row.memory_id),
    content: String(row.content),
    chunk_index: Number(row.chunk_index),
    similarity: Number(row.similarity),
    keyword_score: row.keyword_score == null
      ? 0
      : Number(row.keyword_score),
    title: String(row.title),
    type: row.type as RawSearchRow["type"],
    source: row.source as RawSearchRow["source"],
    tags: Array.isArray(row.tags) ? row.tags.map(String) : [],
    metadata: (row.metadata && typeof row.metadata === "object")
      ? row.metadata as Record<string, unknown>
      : {},
    summary: String(row.summary ?? ""),
    visibility: row.visibility as RawSearchRow["visibility"],
    created_by_agent_id: row.created_by_agent_id == null ? null : String(row.created_by_agent_id),
    created_at: toIsoTimestamp(row.created_at),
    updated_at: toIsoTimestamp(row.updated_at),
    last_updated_by_agent_id: row.last_updated_by_agent_id == null
      ? null
      : String(row.last_updated_by_agent_id),
    external_id: row.external_id == null ? null : String(row.external_id),
    s3_bucket: row.s3_bucket == null ? null : String(row.s3_bucket),
    s3_key: row.s3_key == null ? null : String(row.s3_key),
    mime_type: row.mime_type == null ? null : String(row.mime_type),
    size_bytes: row.size_bytes == null ? null : Number(row.size_bytes),
    subject: row.subject == null ? null : String(row.subject),
    superseded_by: row.superseded_by == null ? null : String(row.superseded_by),
    content_hash: row.content_hash == null ? null : String(row.content_hash),
    status: row.status as RawSearchRow["status"],
    error: row.error == null ? null : String(row.error),
    last_confirmed: toIsoTimestampOrNull(row.last_confirmed),
    stale_after: toIsoTimestampOrNull(row.stale_after),
    last_accessed_at: toIsoTimestampOrNull(row.last_accessed_at),
    access_count: Number(row.access_count ?? 0) || 0,
  };
}

export function normalizeStubRow(row: Record<string, unknown>): StubSearchRow {
  return {
    memory_id: String(row.memory_id),
    similarity: Number(row.similarity),
    keyword_score: row.keyword_score == null
      ? 0
      : Number(row.keyword_score),
    archive_path: String(row.archive_path),
    title: String(row.title),
    type: row.type as StubSearchRow["type"],
    source: row.source as StubSearchRow["source"],
    tags: Array.isArray(row.tags) ? row.tags.map(String) : [],
    summary: String(row.summary ?? ""),
    metadata: (row.metadata && typeof row.metadata === "object")
      ? row.metadata as Record<string, unknown>
      : {},
    visibility: row.visibility as StubSearchRow["visibility"],
    created_by_agent_id: row.created_by_agent_id == null ? null : String(row.created_by_agent_id),
    created_at: toIsoTimestamp(row.created_at),
    updated_at: toIsoTimestamp(row.updated_at),
    last_updated_by_agent_id: row.last_updated_by_agent_id == null
      ? null
      : String(row.last_updated_by_agent_id),
    external_id: row.external_id == null ? null : String(row.external_id),
    subject: row.subject == null ? null : String(row.subject),
    superseded_by: row.superseded_by == null ? null : String(row.superseded_by),
    last_confirmed: toIsoTimestampOrNull(row.last_confirmed),
    stale_after: toIsoTimestampOrNull(row.stale_after),
    session_id: row.session_id == null ? null : String(row.session_id),
    task_id: row.task_id == null ? null : String(row.task_id),
    allowed_agent_ids: Array.isArray(row.allowed_agent_ids)
      ? row.allowed_agent_ids.map(String)
      : [],
    last_accessed_at: toIsoTimestampOrNull(row.last_accessed_at),
    access_count: Number(row.access_count ?? 0),
  };
}

export function normalizeIndexRow(row: Record<string, unknown>): MemoryIndexRow {
  return {
    memory_id: String(row.memory_id),
    owner_id: String(row.owner_id),
    created_by_agent_id: row.created_by_agent_id == null ? null : String(row.created_by_agent_id),
    created_at: toIsoTimestamp(row.created_at),
    last_updated_by_agent_id: row.last_updated_by_agent_id == null
      ? null
      : String(row.last_updated_by_agent_id),
    updated_at: toIsoTimestamp(row.updated_at),
    source: row.source as MemoryIndexRow["source"],
    session_id: row.session_id == null ? null : String(row.session_id),
    task_id: row.task_id == null ? null : String(row.task_id),
    visibility: row.visibility as MemoryIndexRow["visibility"],
    allowed_agent_ids: Array.isArray(row.allowed_agent_ids)
      ? row.allowed_agent_ids.map(String)
      : [],
    type: row.type as MemoryIndexRow["type"],
    title: String(row.title),
    tags: Array.isArray(row.tags) ? row.tags.map(String) : [],
    summary: String(row.summary ?? ""),
    metadata: (row.metadata && typeof row.metadata === "object")
      ? row.metadata as Record<string, unknown>
      : {},
    external_id: row.external_id == null ? null : String(row.external_id),
    subject: row.subject == null ? null : String(row.subject),
    superseded_by: row.superseded_by == null ? null : String(row.superseded_by),
    last_confirmed: toIsoTimestampOrNull(row.last_confirmed),
    stale_after: toIsoTimestampOrNull(row.stale_after),
    tier: row.tier as MemoryIndexRow["tier"],
    archive_path: row.archive_path == null ? null : String(row.archive_path),
    last_accessed_at: toIsoTimestampOrNull(row.last_accessed_at),
    access_count: Number(row.access_count ?? 0),
    stub_embedding: row.stub_embedding == null
      ? null
      : parseVector(row.stub_embedding),
  };
}

export function memoryToIndexRow(
  memory: MemoryRow,
  tier: "supabase" | "neon",
): MemoryIndexRow {
  return {
    memory_id: memory.id,
    owner_id: memory.owner_id,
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
    tier,
    archive_path: null,
    last_accessed_at: null,
    access_count: 0,
    stub_embedding: null,
  };
}

export class SupabaseTier implements MemoryTier {
  readonly name = "supabase" as const;

  async insert(record: TierRecord): Promise<void> {
    const supabase = getServiceClient();
    const { error: memoryError } = await supabase
      .from("memories")
      .insert(record.memory);
    if (memoryError) {
      throw new HttpError(500, `Supabase insert memory failed: ${memoryError.message}`);
    }

    for (let start = 0; start < record.chunks.length; start += CHUNK_INSERT_BATCH) {
      const batch = record.chunks.slice(start, start + CHUNK_INSERT_BATCH);
      const { error } = await supabase.from("memory_chunks").insert(batch);
      if (error) {
        await supabase
          .from("memories")
          .delete()
          .eq("id", record.memory.id)
          .eq("owner_id", record.memory.owner_id);
        throw new HttpError(500, `Supabase insert chunks failed: ${error.message}`);
      }
    }
  }

  async get(memoryId: string, ownerId: string): Promise<TierRecord | null> {
    const supabase = getServiceClient();
    const { data: memoryRow, error: memoryError } = await supabase
      .from("memories")
      .select("*")
      .eq("id", memoryId)
      .eq("owner_id", ownerId)
      .maybeSingle();
    if (memoryError) {
      throw new HttpError(500, `Supabase get memory failed: ${memoryError.message}`);
    }
    if (!memoryRow) return null;

    const { data: chunkRows, error: chunkError } = await supabase
      .from("memory_chunks")
      .select("id, memory_id, owner_id, chunk_index, content, token_count, embedding, metadata, created_at")
      .eq("memory_id", memoryId)
      .eq("owner_id", ownerId)
      .order("chunk_index", { ascending: true });
    if (chunkError) {
      throw new HttpError(500, `Supabase get chunks failed: ${chunkError.message}`);
    }

    return {
      memory: normalizeMemoryRow(memoryRow as Record<string, unknown>),
      chunks: ((chunkRows ?? []) as Record<string, unknown>[]).map(normalizeChunkRow),
    };
  }

  async update(memory: MemoryRow, chunks: ChunkRow[] | null): Promise<void> {
    const supabase = getServiceClient();
    const { id: _id, ...fields } = memory;
    const { error: updateError } = await supabase
      .from("memories")
      .update(fields)
      .eq("id", memory.id)
      .eq("owner_id", memory.owner_id);
    if (updateError) {
      throw new HttpError(500, `Supabase update memory failed: ${updateError.message}`);
    }

    if (chunks !== null) {
      const { error: deleteError } = await supabase
        .from("memory_chunks")
        .delete()
        .eq("memory_id", memory.id)
        .eq("owner_id", memory.owner_id);
      if (deleteError) {
        throw new HttpError(500, `Supabase clear chunks failed: ${deleteError.message}`);
      }
      for (let start = 0; start < chunks.length; start += CHUNK_INSERT_BATCH) {
        const batch = chunks.slice(start, start + CHUNK_INSERT_BATCH);
        const { error } = await supabase.from("memory_chunks").insert(batch);
        if (error) {
          throw new HttpError(500, `Supabase insert chunks failed: ${error.message}`);
        }
      }
    }
  }

  async delete(memoryId: string, ownerId: string): Promise<void> {
    const supabase = getServiceClient();
    const { error } = await supabase
      .from("memories")
      .delete()
      .eq("id", memoryId)
      .eq("owner_id", ownerId);
    if (error) {
      throw new HttpError(500, `Supabase delete memory failed: ${error.message}`);
    }
  }

  async search(query: SearchQuery): Promise<RawSearchRow[]> {
    const supabase = getServiceClient();
    const { data, error } = await supabase.rpc("match_memory_chunks", {
      p_query_embedding: query.embedding,
      p_query_text: query.queryText ?? null,
      p_owner_id: query.ownerId,
      p_agent_id: query.viewerAgentId,
      p_is_admin: query.isAdmin,
      p_match_count: query.topK,
      p_match_threshold: query.threshold,
      p_agent_filter: query.filters.agentId ?? null,
      p_types: query.filters.types?.length ? query.filters.types : null,
      p_tags: query.filters.tags?.length ? query.filters.tags : null,
      p_date_from: query.filters.dateFrom ?? null,
      p_date_to: query.filters.dateTo ?? null,
      p_memory_ids: query.filters.memoryIds?.length ? query.filters.memoryIds : null,
    });
    if (error) {
      throw new HttpError(500, `Supabase memory search failed: ${error.message}`);
    }
    return ((data ?? []) as Record<string, unknown>[]).map((row) => ({
      ...normalizeRawSearchRow(row),
      tier: "supabase" as const,
    }));
  }

  async searchKeyword(query: SearchQuery): Promise<RawSearchRow[]> {
    const supabase = getServiceClient();
    const { data, error } = await supabase.rpc("match_memory_chunks_keyword", {
      p_query_embedding: query.embedding,
      p_query_text: query.queryText ?? "",
      p_owner_id: query.ownerId,
      p_agent_id: query.viewerAgentId,
      p_is_admin: query.isAdmin,
      p_match_count: query.topK,
      p_agent_filter: query.filters.agentId ?? null,
      p_types: query.filters.types?.length ? query.filters.types : null,
      p_tags: query.filters.tags?.length ? query.filters.tags : null,
      p_date_from: query.filters.dateFrom ?? null,
      p_date_to: query.filters.dateTo ?? null,
      p_memory_ids: query.filters.memoryIds?.length ? query.filters.memoryIds : null,
    });
    if (error) {
      throw new HttpError(500, `Supabase keyword search failed: ${error.message}`);
    }
    return ((data ?? []) as Record<string, unknown>[]).map((row) => ({
      ...normalizeRawSearchRow(row),
      tier: "supabase" as const,
    }));
  }

  async searchStubs(query: SearchQuery): Promise<StubSearchRow[]> {
    const supabase = getServiceClient();
    const { data, error } = await supabase.rpc("match_memory_stubs", {
      p_query_embedding: query.embedding,
      p_query_text: query.queryText ?? null,
      p_owner_id: query.ownerId,
      p_agent_id: query.viewerAgentId,
      p_is_admin: query.isAdmin,
      p_match_count: query.topK,
      p_match_threshold: query.threshold,
      p_agent_filter: query.filters.agentId ?? null,
      p_types: query.filters.types?.length ? query.filters.types : null,
      p_tags: query.filters.tags?.length ? query.filters.tags : null,
      p_date_from: query.filters.dateFrom ?? null,
      p_date_to: query.filters.dateTo ?? null,
    });
    if (error) {
      throw new HttpError(500, `Archive stub search failed: ${error.message}`);
    }
    return ((data ?? []) as Record<string, unknown>[]).map(normalizeStubRow);
  }

  async searchStubsKeyword(query: SearchQuery): Promise<StubSearchRow[]> {
    const supabase = getServiceClient();
    const { data, error } = await supabase.rpc("match_memory_stubs_keyword", {
      p_query_embedding: query.embedding,
      p_query_text: query.queryText ?? "",
      p_owner_id: query.ownerId,
      p_agent_id: query.viewerAgentId,
      p_is_admin: query.isAdmin,
      p_match_count: query.topK,
      p_agent_filter: query.filters.agentId ?? null,
      p_types: query.filters.types?.length ? query.filters.types : null,
      p_tags: query.filters.tags?.length ? query.filters.tags : null,
      p_date_from: query.filters.dateFrom ?? null,
      p_date_to: query.filters.dateTo ?? null,
    });
    if (error) {
      throw new HttpError(500, `Archive keyword search failed: ${error.message}`);
    }
    return ((data ?? []) as Record<string, unknown>[]).map(normalizeStubRow);
  }

  async recordAccess(ownerId: string, memoryIds: string[]): Promise<void> {
    if (memoryIds.length === 0) return;
    const supabase = getServiceClient();
    const { error } = await supabase.rpc("record_memory_access", {
      p_owner_id: ownerId,
      p_memory_ids: memoryIds,
    });
    if (error) console.error("record_memory_access failed:", error.message);
  }

  async getIndex(memoryId: string, ownerId: string): Promise<MemoryIndexRow | null> {
    const supabase = getServiceClient();
    const { data, error } = await supabase
      .from("memory_index")
      .select("*")
      .eq("memory_id", memoryId)
      .eq("owner_id", ownerId)
      .maybeSingle();
    if (error) {
      throw new HttpError(500, `Routing index lookup failed: ${error.message}`);
    }
    return data ? normalizeIndexRow(data as Record<string, unknown>) : null;
  }

  async upsertIndex(row: MemoryIndexRow): Promise<void> {
    const supabase = getServiceClient();
    const payload: Record<string, unknown> = { ...row };
    if (row.stub_embedding == null) delete payload.stub_embedding;
    const { error } = await supabase
      .from("memory_index")
      .upsert(payload, { onConflict: "memory_id" });
    if (error) {
      throw new HttpError(500, `Routing index upsert failed: ${error.message}`);
    }
  }

  async updateIndex(
    memoryId: string,
    ownerId: string,
    fields: Record<string, unknown>,
  ): Promise<void> {
    const supabase = getServiceClient();
    const { error } = await supabase
      .from("memory_index")
      .update(fields)
      .eq("memory_id", memoryId)
      .eq("owner_id", ownerId);
    if (error) {
      throw new HttpError(500, `Routing index update failed: ${error.message}`);
    }
  }

  async deleteIndex(memoryId: string, ownerId: string): Promise<void> {
    const supabase = getServiceClient();
    const { error } = await supabase
      .from("memory_index")
      .delete()
      .eq("memory_id", memoryId)
      .eq("owner_id", ownerId);
    if (error) {
      throw new HttpError(500, `Routing index delete failed: ${error.message}`);
    }
  }

  async listIndex(filter: {
    ownerId: string;
    tier?: "supabase" | "neon" | "archive";
    limit?: number;
    olderThan?: string;
    order?: "oldest" | "newest";
  }): Promise<MemoryIndexRow[]> {
    const supabase = getServiceClient();
    let query = supabase
      .from("memory_index")
      .select("*")
      .eq("owner_id", filter.ownerId)
      .limit(filter.limit ?? 100);

    if (filter.tier) query = query.eq("tier", filter.tier);
    if (filter.olderThan) {
      // Archive candidates: never accessed (use created_at) or stale last_accessed_at.
      query = query.or(
        `last_accessed_at.lt.${filter.olderThan},and(last_accessed_at.is.null,created_at.lt.${filter.olderThan})`,
      );
    }
    if (filter.order === "newest") {
      query = query.order("created_at", { ascending: false });
    } else {
      query = query.order("created_at", { ascending: true });
    }

    const { data, error } = await query;
    if (error) {
      throw new HttpError(500, `Routing index list failed: ${error.message}`);
    }
    return ((data ?? []) as Record<string, unknown>[]).map(normalizeIndexRow);
  }

  async archiveCandidates(
    ownerId: string,
    cutoffIso: string,
    limit: number,
  ): Promise<MemoryIndexRow[]> {
    const supabase = getServiceClient();
    const { data, error } = await supabase.rpc("kb_archive_candidates", {
      p_owner_id: ownerId,
      p_cutoff: cutoffIso,
      p_limit: limit,
    });
    if (error) {
      throw new HttpError(500, `Archive candidate lookup failed: ${error.message}`);
    }
    return ((data ?? []) as Record<string, unknown>[]).map(normalizeIndexRow);
  }

  async recentMemories(params: {
    ownerId: string;
    agentId: string | null;
    isAdmin: boolean;
    since: string;
    limit: number;
    includeOwn: boolean;
    types?: string[] | null;
    tags?: string[] | null;
  }): Promise<Record<string, unknown>[]> {
    const supabase = getServiceClient();
    const { data, error } = await supabase.rpc("recent_memories", {
      p_owner_id: params.ownerId,
      p_agent_id: params.agentId,
      p_is_admin: params.isAdmin,
      p_since: params.since,
      p_limit: params.limit,
      p_include_own: params.includeOwn,
      p_types: params.types?.length ? params.types : null,
      p_tags: params.tags?.length ? params.tags : null,
    });
    if (error) {
      throw new HttpError(500, `Recent memory lookup failed: ${error.message}`);
    }
    return (data ?? []) as Record<string, unknown>[];
  }

  async agentActivity(
    ownerId: string,
    viewerAgentId: string | null,
    isAdmin: boolean,
  ): Promise<Record<string, unknown>[]> {
    const supabase = getServiceClient();
    const { data, error } = await supabase.rpc("memory_agent_activity", {
      p_owner_id: ownerId,
      p_viewer_agent_id: viewerAgentId,
      p_is_admin: isAdmin,
    });
    if (error) {
      throw new HttpError(500, `Agent activity lookup failed: ${error.message}`);
    }
    return (data ?? []) as Record<string, unknown>[];
  }

  async usageStats(): Promise<UsageStats> {
    const supabase = getServiceClient();
    const { data, error } = await supabase.rpc("kb_usage_stats");
    if (error) {
      throw new HttpError(500, `Usage stats failed: ${error.message}`);
    }
    const row = (data ?? {}) as Record<string, unknown>;
    const memories = Number(row.memories ?? 0);
    return {
      database_bytes: Number(row.database_bytes ?? 0),
      tables_bytes: Number(row.tables_bytes ?? 0),
      memories,
      chunks: Number(row.chunks ?? 0),
      agents: Number(row.agents ?? 0),
      tier_counts: (row.tier_counts && typeof row.tier_counts === "object")
        ? row.tier_counts as Record<string, number>
        : {},
      memory_breakdown: normalizeMemoryBreakdown(
        row.memory_breakdown,
        memories,
      ),
      by_agent: normalizeAgentUsage(row.by_agent),
    };
  }
}

let supabaseTierInstance: SupabaseTier | null = null;

export function getSupabaseTier(): SupabaseTier {
  if (!supabaseTierInstance) supabaseTierInstance = new SupabaseTier();
  return supabaseTierInstance;
}
