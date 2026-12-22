export type TierName = "supabase" | "neon" | "archive" | "zilliz";
export type MemoryType = "fact" | "document" | "file";
export type Visibility = "shared" | "private" | "restricted";
export type MemorySource = "chat" | "upload" | "tool" | "import";
export type MemoryStatus = "pending" | "processing" | "ready" | "failed";

export interface MemoryRow {
  id: string;
  owner_id: string;
  created_by_agent_id: string | null;
  created_at: string;
  last_updated_by_agent_id: string | null;
  updated_at: string;
  source: MemorySource;
  session_id: string | null;
  task_id: string | null;
  visibility: Visibility;
  allowed_agent_ids: string[];
  type: MemoryType;
  title: string;
  content: string | null;
  summary: string;
  tags: string[];
  metadata: Record<string, unknown>;
  subject: string | null;
  superseded_by: string | null;
  external_id: string | null;
  content_hash: string | null;
  s3_bucket: string | null;
  s3_key: string | null;
  etag: string | null;
  mime_type: string | null;
  size_bytes: number | null;
  status: MemoryStatus;
  error: string | null;
  chunk_count: number;
  /** Last time the content was written or explicitly reconfirmed. */
  last_confirmed: string | null;
  /** After this timestamp the memory is reported as stale (but still usable). */
  stale_after: string | null;
}

export interface ChunkRow {
  id: string;
  memory_id: string;
  owner_id: string;
  chunk_index: number;
  content: string;
  token_count: number;
  embedding: number[];
  metadata: Record<string, unknown>;
  created_at: string;
}

export interface MemoryIndexRow {
  memory_id: string;
  owner_id: string;
  created_by_agent_id: string | null;
  created_at: string;
  last_updated_by_agent_id: string | null;
  updated_at: string;
  source: MemorySource;
  session_id: string | null;
  task_id: string | null;
  visibility: Visibility;
  allowed_agent_ids: string[];
  type: MemoryType;
  title: string;
  tags: string[];
  summary: string;
  metadata: Record<string, unknown>;
  external_id: string | null;
  subject: string | null;
  superseded_by: string | null;
  last_confirmed: string | null;
  stale_after: string | null;
  tier: TierName;
  archive_path: string | null;
  last_accessed_at: string | null;
  access_count: number;
  stub_embedding?: number[] | null;
}

export interface TierRecord {
  memory: MemoryRow;
  chunks: ChunkRow[];
}

export interface SearchFilters {
  agentId?: string | null;
  types?: string[] | null;
  tags?: string[] | null;
  dateFrom?: string | null;
  dateTo?: string | null;
  memoryIds?: string[] | null;
}

export type SearchSortField =
  | "relevance"
  | "updated_at"
  | "last_confirmed"
  | "stale_after";

export interface SearchFreshness {
  /** Include memories past `stale_after` (default true). */
  includeStale?: boolean;
  /** Only return memories past `stale_after`. */
  staleOnly?: boolean;
  sortBy?: SearchSortField;
  sortOrder?: "asc" | "desc";
}

export interface SearchQuery {
  ownerId: string;
  viewerAgentId: string | null;
  isAdmin: boolean;
  embedding: number[];
  /** Original query text for BM25 keyword and entity matching. */
  queryText?: string | null;
  /** Include per-hit hybrid score_details (semantic/BM25/entity/recency). */
  explain?: boolean;
  topK: number;
  threshold: number;
  filters: SearchFilters;
  freshness?: SearchFreshness | null;
  /** Promote archive hits back into a hot/warm tier when found. */
  promoteArchived?: boolean;
}

export interface RawSearchRow {
  chunk_id: string;
  memory_id: string;
  content: string;
  chunk_index: number;
  similarity: number;
  /** Raw normalized BM25/tsvector keyword rank in [0, 1]. */
  keyword_score?: number;
  title: string;
  type: MemoryType;
  source: MemorySource;
  tags: string[];
  metadata: Record<string, unknown>;
  summary: string;
  visibility: Visibility;
  created_by_agent_id: string | null;
  created_at: string;
  updated_at: string;
  last_updated_by_agent_id: string | null;
  external_id: string | null;
  s3_bucket: string | null;
  s3_key: string | null;
  mime_type: string | null;
  size_bytes: number | null;
  subject: string | null;
  superseded_by: string | null;
  content_hash: string | null;
  status: MemoryStatus;
  error: string | null;
  last_confirmed: string | null;
  stale_after: string | null;
  last_accessed_at?: string | null;
  access_count?: number;
  tier: TierName;
}

export interface StubSearchRow {
  memory_id: string;
  similarity: number;
  keyword_score?: number;
  archive_path: string;
  title: string;
  type: MemoryType;
  source: MemorySource;
  tags: string[];
  summary: string;
  metadata: Record<string, unknown>;
  visibility: Visibility;
  created_by_agent_id: string | null;
  created_at: string;
  updated_at: string;
  last_updated_by_agent_id: string | null;
  external_id: string | null;
  subject: string | null;
  superseded_by: string | null;
  last_confirmed: string | null;
  stale_after: string | null;
  session_id: string | null;
  task_id: string | null;
  allowed_agent_ids: string[];
  last_accessed_at: string | null;
  access_count: number;
}

export interface ArchivedMemoryPayload {
  version: 1;
  archived_at: string;
  memory: MemoryRow;
  chunks: ChunkRow[];
  index: Omit<MemoryIndexRow, "stub_embedding">;
}

export interface MemoryTier {
  readonly name: TierName;
  insert(record: TierRecord): Promise<void>;
  get(memoryId: string, ownerId: string): Promise<TierRecord | null>;
  /** Update memory row; replace chunks only when `chunks` is not null. */
  update(memory: MemoryRow, chunks: ChunkRow[] | null): Promise<void>;
  delete(memoryId: string, ownerId: string): Promise<void>;
  search(query: SearchQuery): Promise<RawSearchRow[]>;
  /** BM25/full-text recall, including chunks below the semantic threshold. */
  searchKeyword?(query: SearchQuery): Promise<RawSearchRow[]>;
}

export interface ArchiveService {
  readonly name: "archive";
  put(archivePath: string, payload: ArchivedMemoryPayload): Promise<{ bytes: number }>;
  get(archivePath: string): Promise<ArchivedMemoryPayload>;
  delete(archivePath: string): Promise<void>;
  usage(prefix?: string): Promise<{ objects: number; bytes: number }>;
}

export interface Viewer {
  ownerId: string;
  agentId: string | null;
  isAdmin: boolean;
}

export interface UsageTypeBreakdown {
  count: number;
  chunks: number;
  text_bytes: number;
  raw_file_bytes: number;
  summary_bytes: number;
}

export interface MemoryUsageBreakdown {
  total: number;
  by_type: Record<string, UsageTypeBreakdown>;
  by_status: Record<string, number>;
  file_statuses: Record<string, number>;
  raw_file_count: number;
  raw_file_bytes: number;
  text_bytes: number;
  summary_bytes: number;
  chunk_text_bytes: number;
  chunk_tokens: number;
  vector_bytes: number;
  latest_memory_at: string | null;
  latest_memory_updated_at: string | null;
  latest_chunk_at: string | null;
}

export interface AgentUsage {
  agent_id: string | null;
  agent_name: string;
  status: string;
  memories: number;
  chunks: number;
  text_bytes: number;
  raw_file_bytes: number;
  summary_bytes: number;
  total_bytes: number;
  latest_memory_at: string | null;
}

export interface UsageStats {
  database_bytes: number;
  tables_bytes: number;
  memories: number;
  chunks: number;
  agents: number;
  tier_counts: Record<string, number>;
  memory_breakdown: MemoryUsageBreakdown;
  by_agent: AgentUsage[];
}
