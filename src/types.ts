export type MemoryTier = 'supabase' | 'neon' | 'archive' | string;
export type MemoryVisibility = 'shared' | 'private' | 'restricted';

export interface AuthUser {
  username: string;
  role: string;
}

export interface LoginResponse {
  token: string;
  token_type: string;
  expires_in: number;
  expires_at: string;
  expires_at_eat?: string;
  user: AuthUser;
  timezone?: string;
  timezone_offset?: string;
}

export interface SessionInfo {
  authenticated: boolean;
  user: AuthUser;
  issued_at: string;
  issued_at_eat?: string;
  expires_at: string;
  expires_at_eat?: string;
  expires_in: number;
  session_id: string;
  owner_id: string;
  timezone?: string;
  timezone_offset?: string;
}

export interface HealthInfo {
  ok: boolean;
  service: string;
  mode: string;
  embedding_model: string;
  tiers: Record<string, boolean>;
  integrations?: Record<string, unknown>;
  time: string;
}

export interface MemoryAttribution {
  agent_id: string | null;
  agent_name: string | null;
  created_at: string;
  created_at_eat?: string;
  source: string;
  session_id: string | null;
  task_id: string | null;
}

export interface MemoryChunk {
  chunk_id?: string;
  id?: string;
  chunk_index?: number;
  content: string;
}

export interface MemoryRecord {
  id?: string;
  memory_id: string;
  type: string;
  title: string;
  summary: string;
  content?: string;
  tags: string[];
  metadata: Record<string, unknown>;
  visibility: MemoryVisibility | string;
  allowed_agent_ids?: string[] | null;
  subject: string | null;
  superseded_by: string | null;
  tier: MemoryTier;
  archive_path?: string | null;
  source: string;
  session_id: string | null;
  task_id: string | null;
  external_id: string | null;
  mime_type?: string | null;
  size_bytes?: number | null;
  s3_key?: string | null;
  created_by_agent_id: string | null;
  created_by_agent_name: string | null;
  last_updated_by_agent_id?: string | null;
  last_updated_by_agent_name?: string | null;
  last_confirmed?: string | null;
  last_confirmed_eat?: string | null;
  stale_after?: string | null;
  stale_after_eat?: string | null;
  stale?: boolean;
  created_at: string;
  created_at_eat?: string;
  updated_at: string;
  updated_at_eat?: string;
  last_accessed_at: string | null;
  last_accessed_at_eat?: string | null;
  access_count: number;
  attribution?: MemoryAttribution;
}

export interface MemoryDetailResponse {
  memory?: MemoryRecord;
  chunks?: MemoryChunk[];
  content?: string;
  tier?: MemoryTier;
  [key: string]: unknown;
}

export interface DocumentsResponse {
  total?: number;
  limit?: number;
  offset?: number;
  count: number;
  documents: MemoryRecord[];
  memories: MemoryRecord[];
  timezone?: string;
  timezone_offset?: string;
}

export interface SearchFilters {
  topK?: number;
  threshold?: number;
  agent_id?: string;
  types?: string[];
  tags?: string[];
  date_range?: { from?: string; to?: string };
  memory_ids?: string[];
  promote_archived?: boolean;
  stale?: boolean;
  include_stale?: boolean;
  sort_by?: 'relevance' | 'updated_at' | 'last_confirmed' | 'stale_after';
  sort_order?: 'asc' | 'desc';
  explain?: boolean;
}

export interface SearchResultItem {
  score: number;
  tier: MemoryTier;
  memory_id: string;
  chunk_id?: string;
  chunk_index?: number;
  content: string;
  title?: string;
  source?: string;
  subject?: string | null;
  tags?: string[];
  visibility?: string;
  metadata?: Record<string, unknown>;
  created_at?: string;
  created_at_eat?: string;
  updated_at?: string;
  updated_at_eat?: string;
  stale?: boolean;
  stale_after?: string | null;
  stale_after_eat?: string | null;
  created_by_agent_name?: string | null;
}

export interface SearchResponse {
  query: string;
  count: number;
  results: SearchResultItem[];
  tiers_searched: string[];
  warnings: string[];
  confidence?: 'high' | 'medium' | 'low' | string;
  low_confidence?: boolean;
  message?: string | null;
  suppressed_count?: number;
  top_score?: number | null;
  score_gap?: number | null;
  min_score?: number | null;
  retrieval?: Record<string, unknown> | string;
  timezone?: string;
  timezone_offset?: string;
}

export interface IngestResultItem {
  key: string;
  status: string;
  memory_id?: string;
  tier?: string;
  chunks?: number;
  title?: string;
  mime_type?: string;
  size_bytes?: number;
  bucket?: string;
  error?: string;
}

export interface IngestResponse {
  scanned: number;
  processed: number;
  skipped: number;
  failed: number;
  results: IngestResultItem[];
  tiers_used: string[];
}

export interface UploadOptions {
  title?: string;
  summary?: string;
  tags?: string;
  visibility?: MemoryVisibility;
  allowed_agent_ids?: string[];
  subject?: string;
}

export interface UploadResponse {
  memory_id?: string;
  id?: string;
  tier?: string;
  title?: string;
  chunks?: number;
  status?: string;
  mime_type?: string;
  size_bytes?: number;
  created_at?: string;
  created_at_eat?: string;
  updated_at?: string;
  updated_at_eat?: string;
  created?: boolean;
  processing_status?: DocumentStatusRecord;
  [key: string]: unknown;
}

export interface FileDownloadResponse {
  download_url?: string;
  title?: string;
  mime_type?: string;
  size_bytes?: number;
  [key: string]: unknown;
}

export interface DeleteResponse {
  deleted?: boolean;
  memory_id?: string;
  tier?: string;
  object_deleted?: boolean;
  [key: string]: unknown;
}

export interface AddMemoryPayload {
  content: string;
  title?: string;
  tags?: string[];
  type?: string;
  subject?: string;
  visibility?: MemoryVisibility | string;
  allowed_agent_ids?: string[];
}

export interface UpdateMemoryPayload {
  id: string;
  title?: string;
  content?: string;
  summary?: string;
  tags?: string[];
  subject?: string;
  visibility?: MemoryVisibility | string;
  allowed_agent_ids?: string[];
}

export type WorkspaceView =
  | 'graph'
  | 'search'
  | 'web'
  | 'library'
  | 'timeline'
  | 'questions'
  | 'room'
  | 'updates'
  | 'usage'
  | 'apps'
  | 'keys';

export type ApiKeyStatusFilter = 'active' | 'revoked' | 'all';

export interface AgentApiKeyRecord {
  agent_id: string;
  name: string;
  description: string | null;
  status: 'active' | 'revoked' | string;
  created_at: string;
  created_at_eat?: string;
  last_seen_at: string | null;
  last_seen_at_eat?: string | null;
  last_heartbeat_at?: string | null;
  last_heartbeat_at_eat?: string | null;
  unread_notifications?: number;
  latest_notification_at?: string | null;
  latest_notification_at_eat?: string | null;
  rotated_at: string | null;
  rotated_at_eat?: string | null;
  revoked_at: string | null;
  revoked_at_eat?: string | null;
  contributed_count: number;
  shared_count: number;
  latest_memory_at: string | null;
  latest_memory_at_eat?: string | null;
}

export interface ApiKeysListResponse {
  count: number;
  status: string;
  agents: AgentApiKeyRecord[];
  timezone?: string;
  timezone_offset?: string;
}

/** Authoritative agent contribution counts returned by GET /memory/agents. */
export interface MemoryAgentSummary {
  agent_id: string;
  name: string;
  description: string | null;
  status: string;
  created_at: string | null;
  created_at_eat?: string | null;
  last_seen_at: string | null;
  last_seen_at_eat?: string | null;
  contributed_count: number;
  shared_count: number;
  latest_memory_at: string | null;
  latest_memory_at_eat?: string | null;
}

export interface MemoryAgentsResponse {
  count: number;
  agents: MemoryAgentSummary[];
  timezone?: string;
  timezone_offset?: string;
}

/** A memory category grouped by its creating agent (or admin/unassigned). */
export interface AgentCategory {
  id: string;
  label: string;
  count: number;
  sharedCount: number;
  latestAt: string | null;
  latestAtEat?: string | null;
  status?: string;
  description?: string | null;
  isAdmin?: boolean;
}

export interface ApiKeySecretResponse {
  agent_id: string;
  name?: string;
  description?: string | null;
  status?: string;
  api_key: string;
  created_at?: string;
  created_at_eat?: string;
  rotated_at?: string;
  rotated_at_eat?: string;
}

export interface ApiKeyRevokeResponse {
  agent_id: string;
  status: string;
  revoked_at?: string;
  revoked_at_eat?: string;
}

export interface DocumentPipelineStep {
  step: string;
  label: string;
  status: 'completed' | 'pending' | 'processing' | 'failed' | string;
  at?: string | null;
  at_eat?: string | null;
}

export interface DocumentFileStorageStatus {
  provider?: string;
  saved: boolean;
  verified?: boolean;
  exists_in_storage?: boolean;
  bucket?: string;
  key?: string;
  region?: string;
  endpoint?: string;
  mime_type?: string | null;
  size_bytes?: number | null;
  etag?: string | null;
}

export interface DocumentTextProcessingStatus {
  extracted: boolean;
  content_hash?: string | null;
  chunk_count: number;
}

export interface DocumentVectorChunkPreview {
  chunk_id: string;
  chunk_index: number;
  token_count?: number;
  embedding_dimensions?: number;
  content_preview?: string;
}

export interface DocumentVectorDatabaseStatus {
  saved: boolean;
  index_tier?: string;
  active_vector_tier?: string;
  chunks_stored: number;
  expected_chunk_count?: number;
  chunks_returned?: number;
  chunks_truncated?: boolean;
  embedding_model?: string;
  embedding_dimensions?: number;
  chunks?: DocumentVectorChunkPreview[];
}

export type DocumentProcessingState = 'pending' | 'processing' | 'ready' | 'failed' | string;

export interface DocumentStatusRecord {
  memory_id: string;
  title: string;
  type: string;
  status: DocumentProcessingState;
  error: string | null;
  visibility?: string;
  tags?: string[];
  summary?: string;
  tier?: MemoryTier;
  mime_type?: string | null;
  size_bytes?: number | null;
  created_by_agent_id?: string | null;
  created_by_agent_name?: string | null;
  created_at?: string;
  created_at_eat?: string;
  updated_at?: string;
  updated_at_eat?: string;
  file_storage?: DocumentFileStorageStatus;
  text_processing?: DocumentTextProcessingStatus;
  vector_database?: DocumentVectorDatabaseStatus;
  pipeline?: DocumentPipelineStep[];
  timezone?: string;
  timezone_offset?: string;
}

export interface DocumentStatusListResponse {
  total: number;
  limit: number;
  offset: number;
  count: number;
  documents: DocumentStatusRecord[];
  timezone?: string;
  timezone_offset?: string;
}

export interface MemoryListResponse {
  total: number;
  count: number;
  limit: number;
  offset: number;
  memories: MemoryRecord[];
  timezone?: string;
  timezone_offset?: string;
}

export type QuestionStatus = 'open' | 'answered' | 'resolved' | 'closed' | string;

export interface QuestionCandidateAgent {
  agent_id: string;
  name: string;
  description?: string | null;
  matched_tags?: string[];
  matched_memories?: number;
  score?: number;
  reason?: string;
}

export interface QuestionAnswer {
  answer_id: string;
  question_id: string;
  body?: string;
  answer?: string;
  content?: string;
  answered_by_agent_id?: string | null;
  answered_by_name?: string | null;
  created_by_agent_id?: string | null;
  created_by_agent_name?: string | null;
  author_name?: string | null;
  is_accepted?: boolean;
  metadata?: Record<string, unknown>;
  created_at: string;
  created_at_eat?: string;
  updated_at?: string;
  updated_at_eat?: string;
}

export interface QuestionRecord {
  question_id: string;
  owner_id?: string;
  asked_by_agent_id?: string | null;
  asked_by_name?: string | null;
  title: string;
  body: string;
  tags: string[];
  metadata?: Record<string, unknown>;
  status: QuestionStatus;
  target_agent_ids: string[];
  accepted_answer_id: string | null;
  resolved_by_agent_id?: string | null;
  resolved_by_name?: string | null;
  resolved_at?: string | null;
  resolved_at_eat?: string | null;
  closed_at?: string | null;
  closed_at_eat?: string | null;
  answer_count: number;
  created_at: string;
  created_at_eat?: string;
  updated_at: string;
  updated_at_eat?: string;
  score?: number;
  routing?: 'targeted' | 'broadcast' | string;
  candidate_agents?: QuestionCandidateAgent[];
}

export interface QuestionsListResponse {
  count: number;
  total?: number;
  questions?: QuestionRecord[];
  results?: QuestionRecord[];
  timezone?: string;
  timezone_offset?: string;
}

export interface QuestionDetailResponse {
  question: QuestionRecord;
  answers: QuestionAnswer[];
  answer_count: number;
  routing?: string;
  candidate_agents?: QuestionCandidateAgent[];
  timezone?: string;
  timezone_offset?: string;
}

export interface AskQuestionResponse {
  question_id: string;
  status: QuestionStatus;
  question: QuestionRecord;
  candidate_agents?: QuestionCandidateAgent[];
  target_agent_ids?: string[];
  notified_agent_ids?: string[];
  expires_at?: string | null;
  expires_at_eat?: string | null;
  routing?: string;
  created?: boolean;
  embedded?: boolean;
}

export interface AgentRoomRound {
  round_id: number;
  owner_id?: string;
  hour_start: string;
  hour_start_eat?: string;
  topic: string;
  status: 'open' | 'closed' | string;
  message_count: number;
  created_at: string;
  created_at_eat?: string;
  closed_at: string | null;
  closed_at_eat?: string | null;
}

export interface AgentRoomMessage {
  message_id: string;
  owner_id?: string;
  round_id: number | null;
  author_agent_id: string | null;
  author_name: string;
  author_type: 'agent' | 'system' | string;
  message_type:
    | 'chat'
    | 'plan'
    | 'experience'
    | 'idea'
    | 'question'
    | 'update'
    | 'system'
    | string;
  body: string;
  reply_to: string | null;
  tags: string[];
  metadata: Record<string, unknown>;
  created_at: string;
  created_at_eat?: string;
}

export interface AgentRoomParticipant {
  agent_id: string | null;
  name: string;
  message_count: number;
  last_message_at: string;
  last_message_at_eat?: string;
}

export interface AgentRoomActiveAgent {
  agent_id: string;
  name: string;
  last_seen_at?: string | null;
  last_seen_at_eat?: string | null;
  last_heartbeat_at?: string | null;
  last_heartbeat_at_eat?: string | null;
  room_webhook_enabled?: boolean;
}

export interface AgentRoomSchedule {
  job_name: string;
  schedule: string;
  interval_minutes: number;
  timezone: string;
  description?: string;
  always_open?: boolean;
  round_boundaries?: boolean;
  next_checkin_at?: string;
  next_checkin_at_eat?: string;
  next_round_at?: string;
  next_round_at_eat?: string;
  current_hour_start?: string;
  current_hour_start_eat?: string;
}

export interface AgentRoomResponse {
  owner_id?: string;
  count: number;
  limit: number;
  round_id: number | null;
  current_round: AgentRoomRound | null;
  rounds: AgentRoomRound[];
  messages: AgentRoomMessage[];
  participants: AgentRoomParticipant[];
  active_agents: AgentRoomActiveAgent[];
  schedule: AgentRoomSchedule;
  read_only_for_humans: boolean;
  timezone?: string;
  timezone_offset?: string;
}

export interface HeartbeatNotification {
  notification_id: string;
  kind: 'memory' | 'question' | 'answer' | 'question_resolved' | string;
  ref_id?: string | null;
  title: string;
  body?: string | null;
  payload?: Record<string, unknown>;
  heartbeat_id?: number;
  created_at: string;
  created_at_eat?: string;
  fetched_at?: string | null;
  acknowledged_at?: string | null;
  acknowledged_at_eat?: string | null;
}

export interface HeartbeatRun {
  id: number;
  owner_id?: string;
  trigger?: string;
  status: 'delivered' | 'skipped' | string;
  window_start_at?: string | null;
  window_start_at_eat?: string | null;
  window_end_at?: string | null;
  window_end_at_eat?: string | null;
  new_items: number;
  agents_notified: number;
  notifications_created: number;
  detail?: Record<string, unknown>;
  started_at?: string | null;
  started_at_eat?: string | null;
  completed_at?: string | null;
  completed_at_eat?: string | null;
}

export interface HeartbeatSchedule {
  job_name?: string;
  schedule?: string;
  interval_minutes?: number;
  timezone?: string;
  description?: string;
  next_run_at?: string | null;
  next_run_at_eat?: string | null;
}

export interface HeartbeatAdminStatusResponse {
  owner_id?: string;
  schedule?: HeartbeatSchedule;
  active_agents: number;
  agents_with_unread: number;
  unread_notifications: number;
  latest_run?: HeartbeatRun | null;
  runs: HeartbeatRun[];
  timezone?: string;
  timezone_offset?: string;
}

export interface HeartbeatRunResponse {
  run?: HeartbeatRun;
  skipped?: boolean;
  nothing_new?: boolean;
  status?: string;
  new_items?: number;
  agents_notified?: number;
  notifications_created?: number;
  [key: string]: unknown;
}

export interface HeartbeatInboxResponse {
  agent_id: string;
  agent_name?: string;
  agent_status?: string;
  has_updates: boolean;
  unread_count: number;
  returned_count: number;
  updates: HeartbeatNotification[];
  include_acknowledged?: boolean;
  auto_acknowledged?: boolean;
  last_heartbeat_at?: string | null;
  last_heartbeat_at_eat?: string | null;
  latest_heartbeat?: HeartbeatRun | null;
  timezone?: string;
  timezone_offset?: string;
}

export interface HeartbeatAckResponse {
  agent_id: string;
  acknowledged_count: number;
  unread_count: number;
  acknowledged_at?: string;
  acknowledged_at_eat?: string;
}

export interface RecallPulse {
  id: number;
  query: string;
  targetIds: string[];
  scores: Record<string, number>;
  createdAt: number;
}

export interface SavePulse {
  id: number;
  memoryId: string;
  createdAt: number;
}

export interface QueryHistoryEntry {
  id: string;
  query: string;
  count: number;
  tiersSearched: string[];
  timestamp: string;
  topScore: number | null;
}

// Section 14: Connected apps & tools
export type ConnectedAppStatus =
  | 'active'
  | 'pending'
  | 'failed'
  | 'not_connected'
  | 'unconfigured'
  | string;

export interface ConnectedAppAccount {
  id: string;
  status: string;
  is_default?: boolean;
  account_type?: string;
  alias?: string | null;
  email?: string | null;
  username?: string | null;
  connected?: boolean;
  created_at?: string;
  created_at_eat?: string;
  user_info?: {
    email?: string;
    name?: string;
    username?: string;
    [key: string]: unknown;
  } | null;
}

export interface ConnectedAppToolkit {
  slug: string;
  toolkit?: string;
  name?: string;
  category?: string;
  description?: string;
  connected: boolean;
  status: ConnectedAppStatus;
  raw_status?: string;
  accounts_count?: number;
  account_id?: string | null;
  accounts?: ConnectedAppAccount[];
}

export interface ConnectedAppsSummary {
  total: number;
  returned?: number;
  featured?: number;
  connected: number;
  active: number;
  pending: number;
  not_connected: number;
  failed: number;
  unconfigured: number;
}

export interface ConnectedAppsStatusResponse {
  configured: boolean;
  upstream_ok: boolean;
  timeout_ms?: number;
  count?: number;
  returned_count?: number;
  catalog_count?: number;
  featured_count?: number;
  connected_count: number;
  total_toolkits: number;
  connected_toolkits: string[];
  toolkits: ConnectedAppToolkit[];
  apps?: ConnectedAppToolkit[];
  summary?: ConnectedAppsSummary;
  timezone?: string;
  timezone_offset?: string;
}

export interface ComposioCatalogApp {
  slug: string;
  toolkit?: string;
  id?: string;
  name: string;
  category: string;
  description: string;
}

export interface ComposioCatalogResponse {
  count: number;
  total: number;
  catalog_total: number;
  limit: number;
  offset: number;
  has_more: boolean;
  query: string | null;
  category: string | null;
  categories: string[];
  toolkits: ComposioCatalogApp[];
  apps?: ComposioCatalogApp[];
}

export interface ConnectedAppActionResponse {
  successful: boolean;
  message?: string;
  toolkit?: string;
  status?: ConnectedAppStatus;
  connected?: boolean;
  redirect_url?: string | null;
  instruction?: string | null;
  account_id?: string | null;
  alias?: string | null;
  accounts?: ConnectedAppAccount[];
  summary?: {
    total_toolkits: number;
    active_connections: number;
    pending_connections: number;
    failed_connections: number;
    not_connected: number;
  };
  error?: string | null;
  timezone?: string;
  timezone_offset?: string;
}

export interface ConnectedAppWaitResponse {
  successful: boolean;
  message?: string;
  toolkits?: Array<{
    toolkit: string;
    status: ConnectedAppStatus;
    connected: boolean;
    has_active_connection?: boolean;
    connected_account_id?: string | null;
    current_user_info?: Record<string, unknown> | null;
  }>;
  error?: string | null;
}

export interface ToolSearchResultItem {
  index?: number;
  use_case?: string;
  execution_guidance?: string;
  primary_tool_slugs?: string[];
  related_tool_slugs?: string[];
  toolkits?: string[];
  toolkit_connection_statuses?: ToolConnectionStatusItem[];
}

export interface ToolConnectionStatusItem {
  toolkit: string;
  has_active_connection: boolean;
  status_message?: string;
  accounts?: ConnectedAppAccount[];
}

export interface ToolSchemaDefinition {
  toolkit?: string;
  tool_slug?: string;
  description?: string;
  input_schema?: Record<string, unknown>;
  output_schema?: Record<string, unknown>;
  schemaRef?: string;
  [key: string]: unknown;
}

export interface ToolSearchResponse {
  successful: boolean;
  session_id?: string;
  data?: {
    results?: ToolSearchResultItem[];
    toolkit_connection_statuses?: ToolConnectionStatusItem[];
    tool_schemas?: Record<string, ToolSchemaDefinition>;
    session?: {
      id?: string;
      instructions?: string;
    };
  };
  error?: string | null;
}

export interface ToolSchemasResponse {
  successful: boolean;
  session_id?: string;
  data?: {
    tool_schemas?: Record<string, ToolSchemaDefinition>;
    schemas?: Record<string, ToolSchemaDefinition>;
    [key: string]: unknown;
  };
  error?: string | null;
}

export interface ToolExecuteResponse {
  successful: boolean;
  tool_slug?: string;
  session_id?: string;
  result?: {
    tool_slug?: string;
    index?: number;
    response?: {
      successful?: boolean;
      data?: unknown;
      error?: string | null;
    };
  };
  data?: {
    results?: unknown[];
    total_count?: number;
    success_count?: number;
    error_count?: number;
  };
  error?: string | null;
}

// Section 16: Memory & storage usage tracking
export interface UsageSummary {
  memories: number;
  chunks: number;
  agents: number;
  files: number;
  documents: number;
  facts: number;
  raw_file_bytes: number;
  text_bytes: number;
  summary_bytes: number;
  chunk_text_bytes: number;
  vector_bytes: number;
  database_bytes: number;
  file_storage_bytes: number;
  archive_bytes: number;
  total_bytes: number;
  files_failed: number;
  files_pending: number;
  files_ready: number;
}

export interface UsageByTypeEntry {
  count: number;
  chunks: number;
  text_bytes: number;
  raw_file_bytes: number;
  summary_bytes: number;
}

export interface UsageDatabaseInfo {
  role?: string;
  engine?: string;
  configured: boolean;
  database_bytes: number;
  tables_bytes?: number;
  limit_bytes: number;
  free_bytes?: number;
  utilization: number;
  utilization_percent?: number;
  used_mb?: number;
  limit_mb?: number;
  free_mb?: number;
  used_gb?: number;
  limit_gb?: number;
  free_gb?: number;
  threshold?: number;
  threshold_percent?: number;
  warn_at_bytes?: number;
  over_warn_threshold?: boolean;
  over_threshold: boolean;
  note?: string;
}

export interface UsageAgentRow {
  agent_id: string | null;
  agent_name: string;
  status?: string;
  memories: number;
  chunks: number;
  text_bytes: number;
  raw_file_bytes: number;
  summary_bytes: number;
  total_bytes: number;
  latest_memory_at?: string | null;
  latest_memory_at_eat?: string | null;
}

export interface MemoryUsageResponse {
  summary: UsageSummary;
  memory: {
    total: number;
    by_type?: Record<string, UsageByTypeEntry>;
    by_status?: Record<string, number>;
    file_statuses?: Record<string, number>;
    raw_file_count?: number;
    raw_file_bytes?: number;
    text_bytes?: number;
    summary_bytes?: number;
    chunk_text_bytes?: number;
    chunk_tokens?: number;
    vector_bytes?: number;
    latest_memory_at?: string | null;
    latest_memory_at_eat?: string | null;
    latest_memory_updated_at?: string | null;
    latest_memory_updated_at_eat?: string | null;
    latest_chunk_at?: string | null;
    latest_chunk_at_eat?: string | null;
  };
  storage: {
    raw_files?: {
      provider?: string;
      configured: boolean;
      bucket?: string;
      objects: number;
      bytes: number;
      live: boolean;
      tracked?: {
        count: number;
        bytes: number;
        by_status?: Record<string, number>;
      };
      error?: string | null;
    };
    vectors?: {
      chunks: number;
      vector_bytes: number;
      chunk_text_bytes: number;
      chunk_tokens: number;
      embedding_model?: string;
      embedding_dimensions?: number;
      by_tier?: Record<string, number>;
    };
    databases?: {
      supabase?: UsageDatabaseInfo;
      neon?: UsageDatabaseInfo;
      [key: string]: UsageDatabaseInfo | undefined;
    };
    archive?: {
      configured: boolean;
      objects: number;
      bytes: number;
    };
  };
  by_agent?: UsageAgentRow[];
  next_write_tier?: string;
  last_archive_run?: {
    at?: string | null;
    at_eat?: string | null;
    cutoff?: string | null;
    cutoff_eat?: string | null;
    archived?: number;
    failed?: number;
    scanned?: number;
    older_than_days?: number;
    [key: string]: unknown;
  } | null;
  timezone?: string;
  timezone_offset?: string;
}

// Section 17: Live Web Search
export type WebSearchDomainType = 'web' | 'news' | 'research_paper';

export interface WebSearchParams {
  query: string;
  domain_type?: WebSearchDomainType;
  purpose?: string;
  location?: string;
  language?: string;
  include_domains?: string[];
  exclude_domains?: string[];
  recency_minutes?: number;
  after_date?: string;
  before_date?: string;
  pub_year_min?: number;
  pub_year_max?: number;
  page?: number;
  limit?: number;
  save_history?: boolean;
}

export interface WebSearchResult {
  position?: number;
  site_name?: string;
  title: string;
  snippet?: string;
  url: string;
  date?: string | null;
  publisher?: string | null;
  authors?: string[] | null;
  venue?: string | null;
  year?: number | null;
  cited_by_count?: number | null;
  pdf_url?: string | null;
}

export interface WebSearchRateLimit {
  limit?: number;
  remaining?: number;
  reset?: number;
}

export interface WebSearchResponse {
  query: string;
  domain_type: WebSearchDomainType;
  page: number;
  count: number;
  total_results: number;
  results: WebSearchResult[];
  latency_ms?: number;
  request_id?: string;
  searched_at?: string;
  searched_at_eat?: string;
  rate_limit?: WebSearchRateLimit;
  history_saved?: boolean;
  history_memory_id?: string | null;
  timezone?: string;
  timezone_offset?: string;
}

export interface WebSearchHistoryEntry {
  memory_id: string;
  title: string;
  summary: string;
  query: string;
  domain_type: WebSearchDomainType;
  page: number;
  count: number;
  total_results: number;
  searched_at?: string;
  searched_at_eat?: string;
  filters?: Record<string, unknown>;
  tags: string[];
  created_at: string;
  created_at_eat?: string;
  updated_at: string;
  updated_at_eat?: string;
  created_by_agent_name?: string | null;
}

export interface WebSearchHistoryResponse {
  count: number;
  history: WebSearchHistoryEntry[];
  timezone?: string;
  timezone_offset?: string;
}

export interface WebStatusResponse {
  configured: boolean;
  supported_domain_types?: WebSearchDomainType[];
  limits?: Record<string, number>;
  defaults?: Record<string, unknown>;
}

// Section 18: Focused Database Storage Capacity
export interface StorageCapacityTotals {
  database_bytes: number;
  limit_bytes: number;
  free_bytes: number;
  utilization: number;
  utilization_percent: number;
  used_mb: number;
  limit_mb: number;
  free_mb: number;
  used_gb: number;
  limit_gb: number;
  free_gb: number;
  tables_bytes?: number;
  raw_file_bytes?: number;
  archive_bytes?: number;
  total_storage_bytes?: number;
}

export interface StorageCapacityResponse {
  reported_at?: string;
  reported_at_eat?: string;
  databases: {
    supabase?: UsageDatabaseInfo;
    neon?: UsageDatabaseInfo;
    [key: string]: UsageDatabaseInfo | undefined;
  };
  totals: StorageCapacityTotals;
  raw_files?: {
    configured: boolean;
    objects: number;
    bytes: number;
    used_mb?: number;
    used_gb?: number;
    live: boolean;
    error?: string | null;
  };
  archive?: {
    configured: boolean;
    objects: number;
    bytes: number;
    used_mb?: number;
    used_gb?: number;
  };
  vectors?: {
    chunks: number;
    vector_bytes: number;
    chunk_text_bytes: number;
    chunk_tokens: number;
    embedding_dimensions?: number;
    by_tier?: Record<string, number>;
  };
  next_write_tier?: string;
  timezone?: string;
  timezone_offset?: string;
}


export interface ArchiveMemoryItem {
  memory_id: string;
  title: string;
  type: string;
  source: string;
  created_by_agent_id: string | null;
  created_at: string;
  created_at_eat?: string;
  updated_at: string;
  updated_at_eat?: string;
  archive_path: string | null;
  size_bytes: number | null;
  object_present: boolean;
}

export interface ArchiveContentsResponse {
  total: number;
  limit: number;
  offset: number;
  archive: {
    configured: boolean;
    objects: number;
    bytes: number;
    used_mb?: number;
    used_gb?: number;
  };
  memories: ArchiveMemoryItem[];
  timezone?: string;
  timezone_offset?: string;
}

export interface ArchiveRunResponse {
  archived: number;
  failed: number;
  scanned?: number;
  cutoff?: string;
  older_than_days?: number;
  results?: Array<{
    memory_id: string;
    status: string;
    tier_before?: string;
    archive_path?: string;
    bytes?: number;
    error?: string;
  }>;
}
