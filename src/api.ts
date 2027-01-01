import type {
  AddMemoryPayload,
  AgentRoomResponse,
  ApiKeyRevokeResponse,
  ApiKeySecretResponse,
  ApiKeyStatusFilter,
  ApiKeysListResponse,
  ArchiveContentsResponse,
  ArchiveRunResponse,
  AskQuestionResponse,
  ConnectedAppActionResponse,
  ConnectedAppsStatusResponse,
  ConnectedAppWaitResponse,
  ComposioCatalogResponse,
  DeleteResponse,
  DocumentStatusListResponse,
  DocumentStatusRecord,
  DocumentsResponse,
  FileDownloadResponse,
  HealthInfo,
  HeartbeatAckResponse,
  HeartbeatAdminStatusResponse,
  HeartbeatInboxResponse,
  HeartbeatRunResponse,
  IngestResponse,
  LoginResponse,
  MemoryAgentsResponse,
  MemoryDetailResponse,
  MemoryListResponse,
  MemoryUsageResponse,
  QuestionDetailResponse,
  QuestionsListResponse,
  SearchFilters,
  SearchResponse,
  SessionInfo,
  StorageCapacityResponse,
  ToolExecuteResponse,
  ToolSchemasResponse,
  ToolSearchResponse,
  UpdateMemoryPayload,
  UploadOptions,
  UploadResponse,
  WebSearchHistoryResponse,
  WebSearchParams,
  WebSearchResponse,
  WebStatusResponse,
} from './types';

export const API_BASE_URL =
  import.meta.env.VITE_API_BASE_URL?.replace(/\/+$/, '') ||
  'https://kmslwsdgndwdeknwjnuo.supabase.co/functions/v1/api';

export const MAX_UPLOAD_BYTES = 30 * 1024 * 1024; // 30 MB

export class ApiError extends Error {
  status: number;
  data: Record<string, unknown> | null;
  constructor(
    message: string,
    status: number,
    data: Record<string, unknown> | null = null,
  ) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.data = data;
  }
}

async function parseResponse<T>(res: Response): Promise<T> {
  const text = await res.text();
  let data: Record<string, unknown> | null = null;
  if (text) {
    try {
      data = JSON.parse(text) as Record<string, unknown>;
    } catch {
      data = null;
    }
  }

  if (!res.ok) {
    const serverMessage =
      (data && typeof data.error === 'string' && data.error) ||
      (data && typeof data.message === 'string' && data.message) ||
      `Request failed (${res.status})`;
    throw new ApiError(serverMessage, res.status, data);
  }

  return (data ?? {}) as T;
}

function authHeaders(token: string, includeJson = false): HeadersInit {
  const headers: Record<string, string> = {
    Authorization: `Bearer ${token}`,
  };
  if (includeJson) {
    headers['Content-Type'] = 'application/json';
  }
  return headers;
}

export async function fetchHealth(): Promise<HealthInfo> {
  const res = await fetch(`${API_BASE_URL}/health`, {
    method: 'GET',
  });
  return parseResponse<HealthInfo>(res);
}

export async function login(
  username: string,
  password: string,
): Promise<LoginResponse> {
  const res = await fetch(`${API_BASE_URL}/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username: username.trim(), password }),
  });
  return parseResponse<LoginResponse>(res);
}

export async function fetchSession(token: string): Promise<SessionInfo> {
  const res = await fetch(`${API_BASE_URL}/auth/session`, {
    method: 'GET',
    headers: authHeaders(token),
  });
  return parseResponse<SessionInfo>(res);
}

export async function logout(token: string): Promise<{ ok: boolean }> {
  const res = await fetch(`${API_BASE_URL}/auth/logout`, {
    method: 'POST',
    headers: authHeaders(token),
  });
  return parseResponse<{ ok: boolean }>(res);
}

export async function fetchDocuments(
  token: string,
  limit = 200,
): Promise<DocumentsResponse> {
  const params = new URLSearchParams({
    limit: String(Math.min(200, Math.max(1, Math.floor(limit)))),
  });
  const res = await fetch(`${API_BASE_URL}/documents?${params.toString()}`, {
    method: 'GET',
    headers: authHeaders(token),
  });
  return parseResponse<DocumentsResponse>(res);
}

export async function fetchMemoryDetail(
  token: string,
  id: string,
): Promise<MemoryDetailResponse> {
  const res = await fetch(
    `${API_BASE_URL}/memory/get?id=${encodeURIComponent(id)}`,
    {
      method: 'GET',
      headers: authHeaders(token),
    },
  );
  const data = await parseResponse<MemoryDetailResponse>(res);
  // /memory/get may return `memory.id` instead of `memory.memory_id`; normalize both
  if (data.memory && !data.memory.memory_id && data.memory.id) {
    data.memory = { ...data.memory, memory_id: data.memory.id };
  }
  return data;
}

export async function getFileDownloadUrl(
  token: string,
  id: string,
  expiresIn = 300,
): Promise<FileDownloadResponse> {
  const res = await fetch(`${API_BASE_URL}/file/get`, {
    method: 'POST',
    headers: authHeaders(token, true),
    body: JSON.stringify({ id, expires_in: expiresIn }),
  });
  return parseResponse<FileDownloadResponse>(res);
}

export async function searchMemories(
  token: string,
  query: string,
  filters?: SearchFilters,
): Promise<SearchResponse> {
  const payload: Record<string, unknown> = { query: query.trim() };
  if (filters) {
    if (typeof filters.topK === 'number' && Number.isFinite(filters.topK)) {
      payload.topK = Math.min(50, Math.max(1, Math.floor(filters.topK)));
    }
    if (
      typeof filters.threshold === 'number' &&
      Number.isFinite(filters.threshold)
    ) {
      payload.threshold = filters.threshold;
    }
    if (filters.agent_id) {
      payload.agent_id = filters.agent_id;
    }
    if (filters.types && filters.types.length > 0) {
      payload.types = filters.types;
    }
    if (filters.tags && filters.tags.length > 0) {
      payload.tags = filters.tags;
    }
    if (filters.date_range && (filters.date_range.from || filters.date_range.to)) {
      payload.date_range = filters.date_range;
    }
    if (filters.memory_ids && filters.memory_ids.length > 0) {
      payload.memory_ids = filters.memory_ids;
    }
    if (typeof filters.promote_archived === 'boolean') {
      payload.promote_archived = filters.promote_archived;
    }
    if (filters.stale === true) {
      payload.stale = true;
    } else if (typeof filters.include_stale === 'boolean') {
      payload.include_stale = filters.include_stale;
    }
    const allowedSorts = new Set([
      'relevance',
      'updated_at',
      'last_confirmed',
      'stale_after',
    ]);
    if (filters.sort_by && allowedSorts.has(filters.sort_by)) {
      payload.sort_by = filters.sort_by;
    }
    if (filters.sort_order === 'asc' || filters.sort_order === 'desc') {
      payload.sort_order = filters.sort_order;
    }
    if (typeof filters.explain === 'boolean') {
      payload.explain = filters.explain;
    }
  }
  const res = await fetch(`${API_BASE_URL}/memory/search`, {
    method: 'POST',
    headers: authHeaders(token, true),
    body: JSON.stringify(payload),
  });
  return parseResponse<SearchResponse>(res);
}

export async function uploadDocument(
  token: string,
  file: File,
  options: UploadOptions = {},
): Promise<UploadResponse> {
  const formData = new FormData();
  formData.append('file', file);
  if (options.title?.trim()) {
    formData.append('title', options.title.trim());
  }
  if (options.summary?.trim()) {
    formData.append('summary', options.summary.trim());
  }
  if (options.tags?.trim()) {
    formData.append('tags', options.tags.trim());
  }
  if (options.visibility) {
    formData.append('visibility', options.visibility);
  }
  if (
    options.visibility === 'restricted' &&
    options.allowed_agent_ids &&
    options.allowed_agent_ids.length > 0
  ) {
    formData.append('allowed_agent_ids', JSON.stringify(options.allowed_agent_ids));
  }
  if (options.subject?.trim()) {
    formData.append('subject', options.subject.trim());
  }
  const res = await fetch(`${API_BASE_URL}/documents/upload`, {
    method: 'POST',
    headers: authHeaders(token),
    body: formData,
  });
  return parseResponse<UploadResponse>(res);
}

export async function ingestStorageDocuments(
  token: string,
): Promise<IngestResponse> {
  const res = await fetch(`${API_BASE_URL}/documents/ingest`, {
    method: 'POST',
    headers: authHeaders(token, true),
    body: JSON.stringify({}),
  });
  return parseResponse<IngestResponse>(res);
}

export async function addMemory(
  token: string,
  payload: AddMemoryPayload,
): Promise<Record<string, unknown>> {
  const body: Record<string, unknown> = {
    content: payload.content.trim(),
  };
  if (payload.title?.trim()) body.title = payload.title.trim();
  if (payload.tags && payload.tags.length > 0) body.tags = payload.tags;
  if (payload.type?.trim()) body.type = payload.type.trim();
  if (payload.subject?.trim()) body.subject = payload.subject.trim();
  if (payload.visibility?.trim()) body.visibility = payload.visibility.trim();
  if (
    payload.visibility === 'restricted' &&
    payload.allowed_agent_ids &&
    payload.allowed_agent_ids.length > 0
  ) {
    body.allowed_agent_ids = payload.allowed_agent_ids;
  }

  const res = await fetch(`${API_BASE_URL}/memory/add`, {
    method: 'POST',
    headers: authHeaders(token, true),
    body: JSON.stringify(body),
  });
  return parseResponse<Record<string, unknown>>(res);
}

export async function updateMemory(
  token: string,
  payload: UpdateMemoryPayload,
): Promise<Record<string, unknown>> {
  const body: Record<string, unknown> = { id: payload.id };
  if (payload.title !== undefined && payload.title.trim()) {
    body.title = payload.title.trim();
  }
  if (payload.content !== undefined && payload.content.trim()) {
    body.content = payload.content.trim();
  }
  if (payload.summary !== undefined) body.summary = payload.summary.trim();
  if (payload.tags !== undefined) body.tags = payload.tags;
  if (payload.subject !== undefined) body.subject = payload.subject.trim() || null;
  if (payload.visibility !== undefined) body.visibility = payload.visibility;
  if (payload.visibility === 'restricted' && payload.allowed_agent_ids !== undefined) {
    body.allowed_agent_ids = payload.allowed_agent_ids;
  } else if (payload.visibility && payload.visibility !== 'restricted') {
    body.allowed_agent_ids = [];
  }

  const res = await fetch(`${API_BASE_URL}/memory/update`, {
    method: 'POST',
    headers: authHeaders(token, true),
    body: JSON.stringify(body),
  });
  return parseResponse<Record<string, unknown>>(res);
}

export async function deleteMemory(
  token: string,
  id: string,
  deleteObject = true,
): Promise<DeleteResponse> {
  const query = deleteObject ? '?delete_object=true' : '';
  const res = await fetch(
    `${API_BASE_URL}/documents/${encodeURIComponent(id)}${query}`,
    {
      method: 'DELETE',
      headers: authHeaders(token),
    },
  );
  return parseResponse<DeleteResponse>(res);
}

export async function fetchMemoryAgents(
  token: string,
): Promise<MemoryAgentsResponse> {
  const res = await fetch(`${API_BASE_URL}/memory/agents`, {
    method: 'GET',
    headers: authHeaders(token),
  });
  const data = await parseResponse<MemoryAgentsResponse>(res);
  return {
    ...data,
    count: data.count ?? (Array.isArray(data.agents) ? data.agents.length : 0),
    agents: Array.isArray(data.agents) ? data.agents : [],
  };
}

export async function fetchApiKeys(
  token: string,
  status: ApiKeyStatusFilter = 'active',
): Promise<ApiKeysListResponse> {
  const res = await fetch(
    `${API_BASE_URL}/api-keys?status=${encodeURIComponent(status)}`,
    {
      method: 'GET',
      headers: authHeaders(token),
    },
  );
  return parseResponse<ApiKeysListResponse>(res);
}

export async function createApiKey(
  token: string,
  name: string,
  description?: string,
): Promise<ApiKeySecretResponse> {
  const body: Record<string, string> = { name: name.trim() };
  if (description?.trim()) {
    body.description = description.trim();
  }
  const res = await fetch(`${API_BASE_URL}/api-keys`, {
    method: 'POST',
    headers: authHeaders(token, true),
    body: JSON.stringify(body),
  });
  return parseResponse<ApiKeySecretResponse>(res);
}

export async function rotateApiKey(
  token: string,
  agentId: string,
): Promise<ApiKeySecretResponse> {
  const res = await fetch(`${API_BASE_URL}/api-keys/rotate`, {
    method: 'POST',
    headers: authHeaders(token, true),
    body: JSON.stringify({ agent_id: agentId }),
  });
  return parseResponse<ApiKeySecretResponse>(res);
}

export async function revokeApiKey(
  token: string,
  agentId: string,
): Promise<ApiKeyRevokeResponse> {
  const res = await fetch(`${API_BASE_URL}/api-keys/revoke`, {
    method: 'POST',
    headers: authHeaders(token, true),
    body: JSON.stringify({ agent_id: agentId }),
  });
  return parseResponse<ApiKeyRevokeResponse>(res);
}

// Section 10: File processing, storage & index status
export async function fetchDocumentStatus(
  token: string,
  id: string,
  options: { verifyStorage?: boolean; includeChunks?: boolean } = {},
): Promise<DocumentStatusRecord> {
  const params = new URLSearchParams({
    id,
    verify_storage: String(Boolean(options.verifyStorage)),
    include_chunks: String(options.includeChunks ?? true),
  });
  const res = await fetch(`${API_BASE_URL}/documents/status?${params.toString()}`, {
    method: 'GET',
    headers: authHeaders(token),
  });
  return parseResponse<DocumentStatusRecord>(res);
}

export async function fetchDocumentStatuses(
  token: string,
  options: { status?: string; agentId?: string; limit?: number; offset?: number } = {},
): Promise<DocumentStatusListResponse> {
  const params = new URLSearchParams({
    limit: String(Math.min(200, Math.max(1, options.limit ?? 100))),
    offset: String(Math.max(0, options.offset ?? 0)),
  });
  if (options.status && options.status !== 'all') {
    params.set('status', options.status);
  }
  if (options.agentId) {
    params.set('agent_id', options.agentId);
  }
  const res = await fetch(`${API_BASE_URL}/documents/status?${params.toString()}`, {
    method: 'GET',
    headers: authHeaders(token),
  });
  return parseResponse<DocumentStatusListResponse>(res);
}

export async function fetchAllDocumentStatuses(
  token: string,
  options: { status?: string; agentId?: string; pageSize?: number } = {},
): Promise<{ documents: DocumentStatusRecord[]; total: number }> {
  const pageSize = Math.min(200, Math.max(1, options.pageSize ?? 200));
  const documents: DocumentStatusRecord[] = [];
  let offset = 0;
  let total = 0;
  const maxPages = 25;

  for (let page = 0; page < maxPages; page++) {
    const res = await fetchDocumentStatuses(token, {
      status: options.status,
      agentId: options.agentId,
      limit: pageSize,
      offset,
    });
    const pageItems = Array.isArray(res.documents) ? res.documents : [];
    documents.push(...pageItems);

    if (typeof res.total === 'number' && Number.isFinite(res.total)) {
      total = res.total;
      offset += pageSize;
      if (offset >= total) break;
    } else {
      if (pageItems.length < pageSize) break;
      offset += pageItems.length;
    }
    if (pageItems.length === 0) break;
  }

  return { documents, total: total || documents.length };
}

// Section 11: Per-agent memory listing
export async function fetchMemoriesByAgent(
  token: string,
  agentId?: string,
  limit = 200,
  offset = 0,
): Promise<MemoryListResponse> {
  const params = new URLSearchParams({
    limit: String(Math.min(200, Math.max(1, limit))),
    offset: String(Math.max(0, Math.floor(offset))),
  });
  if (agentId) {
    params.set('agent_id', agentId);
  }
  const res = await fetch(`${API_BASE_URL}/memory/list?${params.toString()}`, {
    method: 'GET',
    headers: authHeaders(token),
  });
  return parseResponse<MemoryListResponse>(res);
}

export async function fetchAllMemories(
  token: string,
  agentId?: string,
  pageSize = 200,
): Promise<{ memories: MemoryListResponse['memories']; total: number }> {
  const clamped = Math.min(200, Math.max(1, Math.floor(pageSize)));
  const memories: MemoryListResponse['memories'] = [];
  let offset = 0;
  let total = 0;
  const maxPages = 25;

  for (let page = 0; page < maxPages; page++) {
    const res = await fetchMemoriesByAgent(token, agentId, clamped, offset);
    const pageItems = Array.isArray(res.memories) ? res.memories : [];
    memories.push(...pageItems);

    if (typeof res.total === 'number' && Number.isFinite(res.total)) {
      total = res.total;
      offset += clamped;
      if (offset >= total) break;
    } else {
      if (pageItems.length < clamped) break;
      offset += pageItems.length;
    }
    if (pageItems.length === 0) break;
  }

  return { memories, total: total || memories.length };
}

// Section 12: Agent questions & answers
export async function fetchQuestions(
  token: string,
  options: {
    status?: string;
    search?: string;
    tags?: string[];
    limit?: number;
  } = {},
): Promise<QuestionsListResponse> {
  const params = new URLSearchParams({
    limit: String(Math.min(200, Math.max(1, options.limit ?? 100))),
  });
  if (options.status && options.status !== 'all') {
    params.set('status', options.status);
  }
  if (options.search?.trim()) {
    params.set('search', options.search.trim());
  }
  if (options.tags && options.tags.length > 0) {
    params.set('tags', options.tags.join(','));
  }
  const res = await fetch(`${API_BASE_URL}/questions?${params.toString()}`, {
    method: 'GET',
    headers: authHeaders(token),
  });
  return parseResponse<QuestionsListResponse>(res);
}

export async function searchQuestions(
  token: string,
  query: string,
  options: { status?: string; tags?: string[]; topK?: number; threshold?: number } = {},
): Promise<QuestionsListResponse> {
  const body: Record<string, unknown> = {
    query: query.trim(),
    topK: options.topK ?? 12,
    threshold: options.threshold ?? 0.35,
  };
  if (options.status && options.status !== 'all') {
    body.status = options.status;
  }
  if (options.tags && options.tags.length > 0) {
    body.tags = options.tags;
  }
  const res = await fetch(`${API_BASE_URL}/questions/search`, {
    method: 'POST',
    headers: authHeaders(token, true),
    body: JSON.stringify(body),
  });
  return parseResponse<QuestionsListResponse>(res);
}

export async function fetchQuestionDetail(
  token: string,
  questionId: string,
): Promise<QuestionDetailResponse> {
  const res = await fetch(
    `${API_BASE_URL}/questions/${encodeURIComponent(questionId)}`,
    {
      method: 'GET',
      headers: authHeaders(token),
    },
  );
  return parseResponse<QuestionDetailResponse>(res);
}

export async function askQuestion(
  token: string,
  payload: {
    title?: string;
    question: string;
    tags?: string[];
    target_agent_ids?: string[];
  },
): Promise<AskQuestionResponse> {
  const body: Record<string, unknown> = {
    question: payload.question.trim(),
  };
  if (payload.title?.trim()) {
    body.title = payload.title.trim();
  }
  if (payload.tags && payload.tags.length > 0) {
    body.tags = payload.tags;
  }
  if (payload.target_agent_ids && payload.target_agent_ids.length > 0) {
    body.target_agent_ids = payload.target_agent_ids;
  }
  const res = await fetch(`${API_BASE_URL}/questions`, {
    method: 'POST',
    headers: authHeaders(token, true),
    body: JSON.stringify(body),
  });
  return parseResponse<AskQuestionResponse>(res);
}

export async function submitQuestionAnswer(
  token: string,
  questionId: string,
  answer: string,
): Promise<Record<string, unknown>> {
  const res = await fetch(
    `${API_BASE_URL}/questions/${encodeURIComponent(questionId)}/answers`,
    {
      method: 'POST',
      headers: authHeaders(token, true),
      body: JSON.stringify({ answer: answer.trim() }),
    },
  );
  return parseResponse<Record<string, unknown>>(res);
}

export async function acceptQuestionAnswer(
  token: string,
  questionId: string,
  answerId: string,
): Promise<Record<string, unknown>> {
  const res = await fetch(
    `${API_BASE_URL}/questions/${encodeURIComponent(questionId)}/accept`,
    {
      method: 'POST',
      headers: authHeaders(token, true),
      body: JSON.stringify({ answer_id: answerId }),
    },
  );
  return parseResponse<Record<string, unknown>>(res);
}

export async function closeQuestion(
  token: string,
  questionId: string,
): Promise<Record<string, unknown>> {
  const res = await fetch(
    `${API_BASE_URL}/questions/${encodeURIComponent(questionId)}/close`,
    {
      method: 'POST',
      headers: authHeaders(token, true),
      body: JSON.stringify({}),
    },
  );
  return parseResponse<Record<string, unknown>>(res);
}

export async function deleteQuestion(
  token: string,
  questionId: string,
): Promise<Record<string, unknown>> {
  const res = await fetch(
    `${API_BASE_URL}/questions/${encodeURIComponent(questionId)}`,
    {
      method: 'DELETE',
      headers: authHeaders(token),
    },
  );
  return parseResponse<Record<string, unknown>>(res);
}

export async function deleteAnswer(
  token: string,
  answerId: string,
): Promise<Record<string, unknown>> {
  const res = await fetch(
    `${API_BASE_URL}/answers/${encodeURIComponent(answerId)}`,
    {
      method: 'DELETE',
      headers: authHeaders(token),
    },
  );
  return parseResponse<Record<string, unknown>>(res);
}

// Section 13: Scheduled updates (heartbeat) & agent inboxes
export async function fetchAgentRoom(
  token: string,
  options: {
    limit?: number;
    since?: string;
    roundId?: number | null;
  } = {},
): Promise<AgentRoomResponse> {
  const params = new URLSearchParams({
    limit: String(Math.min(200, Math.max(1, options.limit ?? 100))),
  });
  if (options.since) params.set('since', options.since);
  if (options.roundId !== undefined && options.roundId !== null) {
    params.set('round_id', String(options.roundId));
  }
  const res = await fetch(`${API_BASE_URL}/room?${params.toString()}`, {
    method: 'GET',
    headers: authHeaders(token),
  });
  return parseResponse<AgentRoomResponse>(res);
}

export async function fetchHeartbeatStatus(
  token: string,
  limit = 20,
): Promise<HeartbeatAdminStatusResponse> {
  const res = await fetch(
    `${API_BASE_URL}/admin/heartbeat?limit=${Math.min(100, Math.max(1, limit))}`,
    {
      method: 'GET',
      headers: authHeaders(token),
    },
  );
  return parseResponse<HeartbeatAdminStatusResponse>(res);
}

export async function triggerHeartbeatRun(
  token: string,
): Promise<HeartbeatRunResponse> {
  const res = await fetch(`${API_BASE_URL}/admin/heartbeat`, {
    method: 'POST',
    headers: authHeaders(token, true),
    body: JSON.stringify({ trigger: 'manual' }),
  });
  return parseResponse<HeartbeatRunResponse>(res);
}

export async function fetchAgentInbox(
  token: string,
  agentId: string,
  includeAcknowledged = true,
  limit = 50,
): Promise<HeartbeatInboxResponse> {
  const params = new URLSearchParams({
    agent_id: agentId,
    include_acknowledged: String(includeAcknowledged),
    limit: String(Math.min(200, Math.max(1, limit))),
  });
  const res = await fetch(`${API_BASE_URL}/heartbeat?${params.toString()}`, {
    method: 'GET',
    headers: authHeaders(token),
  });
  return parseResponse<HeartbeatInboxResponse>(res);
}

export async function acknowledgeNotifications(
  token: string,
  agentId: string,
  ids?: string[],
): Promise<HeartbeatAckResponse> {
  const body: Record<string, unknown> = { agent_id: agentId };
  if (ids && ids.length > 0) {
    body.ids = ids;
  } else {
    body.all = true;
  }
  const res = await fetch(`${API_BASE_URL}/heartbeat/ack`, {
    method: 'POST',
    headers: authHeaders(token, true),
    body: JSON.stringify(body),
  });
  return parseResponse<HeartbeatAckResponse>(res);
}

// Lightweight in-memory TTL caches recommended by the backend guide
let appsCache: { key: string; at: number; data: ConnectedAppsStatusResponse } | null = null;
const APPS_CACHE_TTL_MS = 20_000;

let usageCache: { token: string; at: number; data: MemoryUsageResponse } | null = null;
const USAGE_CACHE_TTL_MS = 45_000;

let capacityCache: { token: string; at: number; data: StorageCapacityResponse } | null = null;
const CAPACITY_CACHE_TTL_MS = 45_000;

export function clearAppsCache() {
  appsCache = null;
}

export function clearUsageCache() {
  usageCache = null;
  capacityCache = null;
}

// Section 14: Connected apps & tools (uses /composio/apps?verbose=true for full catalog metadata)
export async function fetchAppsStatus(
  token: string,
  extraToolkits?: string[],
  options?: { forceRefresh?: boolean; verbose?: boolean },
): Promise<ConnectedAppsStatusResponse> {
  const params = new URLSearchParams();
  if (options?.verbose ?? true) {
    params.set('verbose', 'true');
  }
  if (extraToolkits && extraToolkits.length > 0) {
    params.set('toolkits', extraToolkits.join(','));
  }
  const qs = params.toString() ? `?${params.toString()}` : '';
  const cacheKey = `${token.slice(-12)}:${qs}`;
  if (
    !options?.forceRefresh &&
    appsCache &&
    appsCache.key === cacheKey &&
    Date.now() - appsCache.at < APPS_CACHE_TTL_MS
  ) {
    return appsCache.data;
  }
  const res = await fetch(`${API_BASE_URL}/composio/apps${qs}`, {
    method: 'GET',
    headers: authHeaders(token),
  });
  const data = await parseResponse<ConnectedAppsStatusResponse>(res);
  appsCache = { key: cacheKey, at: Date.now(), data };
  return data;
}

export async function fetchAppCatalog(
  token: string,
  options?: {
    query?: string;
    category?: string;
    limit?: number;
    offset?: number;
  },
): Promise<ComposioCatalogResponse> {
  const params = new URLSearchParams();
  if (options?.query?.trim()) params.set('q', options.query.trim());
  if (options?.category && options.category !== 'All') {
    params.set('category', options.category);
  }
  if (typeof options?.limit === 'number') {
    params.set('limit', String(options.limit));
  }
  if (typeof options?.offset === 'number') {
    params.set('offset', String(options.offset));
  }
  const qs = params.toString() ? `?${params.toString()}` : '';
  const res = await fetch(`${API_BASE_URL}/composio/toolkits${qs}`, {
    method: 'GET',
    headers: authHeaders(token),
  });
  return parseResponse<ComposioCatalogResponse>(res);
}

export async function connectAppToolkit(
  token: string,
  toolkit: string,
  alias?: string,
): Promise<ConnectedAppActionResponse> {
  const body: Record<string, unknown> = { toolkit: toolkit.trim().toLowerCase() };
  if (alias && alias.trim()) body.alias = alias.trim();
  const res = await fetch(`${API_BASE_URL}/composio/connect`, {
    method: 'POST',
    headers: authHeaders(token, true),
    body: JSON.stringify(body),
  });
  return parseResponse<ConnectedAppActionResponse>(res);
}

export async function waitAppConnection(
  token: string,
  toolkit: string,
  mode: 'any' | 'all' = 'any',
): Promise<ConnectedAppWaitResponse> {
  const res = await fetch(`${API_BASE_URL}/composio/connections/wait`, {
    method: 'POST',
    headers: authHeaders(token, true),
    body: JSON.stringify({ toolkits: [toolkit.trim().toLowerCase()], mode }),
  });
  return parseResponse<ConnectedAppWaitResponse>(res);
}

export async function renameAppConnection(
  token: string,
  toolkit: string,
  accountId: string,
  alias: string,
): Promise<ConnectedAppActionResponse> {
  const res = await fetch(`${API_BASE_URL}/composio/connections/rename`, {
    method: 'POST',
    headers: authHeaders(token, true),
    body: JSON.stringify({
      toolkit: toolkit.trim().toLowerCase(),
      account_id: accountId,
      alias: alias.trim(),
    }),
  });
  return parseResponse<ConnectedAppActionResponse>(res);
}

export async function removeAppConnection(
  token: string,
  toolkit: string,
  accountId: string,
): Promise<ConnectedAppActionResponse> {
  const res = await fetch(`${API_BASE_URL}/composio/connections/remove`, {
    method: 'POST',
    headers: authHeaders(token, true),
    body: JSON.stringify({
      toolkit: toolkit.trim().toLowerCase(),
      account_id: accountId,
    }),
  });
  return parseResponse<ConnectedAppActionResponse>(res);
}

export async function searchAppTools(
  token: string,
  query: string,
  options?: { knownFields?: string; sessionId?: string },
): Promise<ToolSearchResponse> {
  const body: Record<string, unknown> = { query: query.trim() };
  if (options?.knownFields?.trim()) {
    body.known_fields = options.knownFields.trim();
  }
  if (options?.sessionId?.trim()) {
    body.session_id = options.sessionId.trim();
  }
  const res = await fetch(`${API_BASE_URL}/composio/search`, {
    method: 'POST',
    headers: authHeaders(token, true),
    body: JSON.stringify(body),
  });
  return parseResponse<ToolSearchResponse>(res);
}

export async function fetchToolSchemas(
  token: string,
  toolSlugs: string[],
  sessionId?: string,
): Promise<ToolSchemasResponse> {
  const body: Record<string, unknown> = {
    tool_slugs: toolSlugs,
    include: ['input_schema'],
  };
  if (sessionId?.trim()) body.session_id = sessionId.trim();
  const res = await fetch(`${API_BASE_URL}/composio/tool-schemas`, {
    method: 'POST',
    headers: authHeaders(token, true),
    body: JSON.stringify(body),
  });
  return parseResponse<ToolSchemasResponse>(res);
}

export async function executeAppTool(
  token: string,
  payload: {
    toolSlug: string;
    argumentsObj: Record<string, unknown>;
    account?: string;
    sessionId?: string;
    thought?: string;
  },
): Promise<ToolExecuteResponse> {
  const body: Record<string, unknown> = {
    tool_slug: payload.toolSlug,
    arguments: payload.argumentsObj,
  };
  if (payload.account?.trim()) body.account = payload.account.trim();
  if (payload.sessionId?.trim()) body.session_id = payload.sessionId.trim();
  if (payload.thought?.trim()) body.thought = payload.thought.trim();
  const res = await fetch(`${API_BASE_URL}/composio/execute`, {
    method: 'POST',
    headers: authHeaders(token, true),
    body: JSON.stringify(body),
  });
  return parseResponse<ToolExecuteResponse>(res);
}

// Section 16: Memory & storage usage tracking (cached ~45s to avoid repeated live checks)
export async function fetchMemoryUsage(
  token: string,
  options?: { forceRefresh?: boolean },
): Promise<MemoryUsageResponse> {
  if (
    !options?.forceRefresh &&
    usageCache &&
    usageCache.token === token &&
    Date.now() - usageCache.at < USAGE_CACHE_TTL_MS
  ) {
    return usageCache.data;
  }
  const res = await fetch(`${API_BASE_URL}/memory/usage`, {
    method: 'GET',
    headers: authHeaders(token),
  });
  const data = await parseResponse<MemoryUsageResponse>(res);
  usageCache = { token, at: Date.now(), data };
  return data;
}

// Section 17: Live web search
export async function fetchWebStatus(token: string): Promise<WebStatusResponse> {
  const res = await fetch(`${API_BASE_URL}/web/status`, {
    method: 'GET',
    headers: authHeaders(token),
  });
  return parseResponse<WebStatusResponse>(res);
}

export async function fetchWebHistory(
  token: string,
  limit = 20,
): Promise<WebSearchHistoryResponse> {
  const params = new URLSearchParams({
    limit: String(Math.min(100, Math.max(1, Math.floor(limit)))),
  });
  const res = await fetch(`${API_BASE_URL}/web/history?${params.toString()}`, {
    method: 'GET',
    headers: authHeaders(token),
  });
  return parseResponse<WebSearchHistoryResponse>(res);
}

export async function runWebSearch(
  token: string,
  params: WebSearchParams,
): Promise<WebSearchResponse> {
  const body: Record<string, unknown> = {
    query: params.query.trim(),
    domain_type: params.domain_type || 'web',
    limit: Math.min(50, Math.max(1, params.limit ?? 10)),
    page: Math.min(10, Math.max(0, params.page ?? 0)),
  };
  if (params.save_history === false) body.save_history = false;
  if (params.purpose?.trim()) body.purpose = params.purpose.trim();
  if (params.location?.trim()) body.location = params.location.trim().toUpperCase();
  if (params.language?.trim()) body.language = params.language.trim().toLowerCase();
  if (params.include_domains && params.include_domains.length > 0) {
    body.include_domains = params.include_domains;
  }
  if (params.exclude_domains && params.exclude_domains.length > 0) {
    body.exclude_domains = params.exclude_domains;
  }
  if (params.domain_type === 'research_paper') {
    if (typeof params.pub_year_min === 'number' && Number.isFinite(params.pub_year_min)) {
      body.pub_year_min = params.pub_year_min;
    }
    if (typeof params.pub_year_max === 'number' && Number.isFinite(params.pub_year_max)) {
      body.pub_year_max = params.pub_year_max;
    }
  } else if (typeof params.recency_minutes === 'number' && params.recency_minutes > 0) {
    body.recency_minutes = params.recency_minutes;
  } else {
    if (params.after_date?.trim()) body.after_date = params.after_date.trim();
    if (params.before_date?.trim()) body.before_date = params.before_date.trim();
  }

  const res = await fetch(`${API_BASE_URL}/web/search`, {
    method: 'POST',
    headers: authHeaders(token, true),
    body: JSON.stringify(body),
  });
  return parseResponse<WebSearchResponse>(res);
}

// Section 18: Focused database storage capacity (cached ~45s)
export async function fetchStorageCapacity(
  token: string,
  options?: { forceRefresh?: boolean },
): Promise<StorageCapacityResponse> {
  if (
    !options?.forceRefresh &&
    capacityCache &&
    capacityCache.token === token &&
    Date.now() - capacityCache.at < CAPACITY_CACHE_TTL_MS
  ) {
    return capacityCache.data;
  }
  const res = await fetch(`${API_BASE_URL}/storage/capacity`, {
    method: 'GET',
    headers: authHeaders(token),
  });
  const data = await parseResponse<StorageCapacityResponse>(res);
  capacityCache = { token, at: Date.now(), data };
  return data;
}

// Section 18: Backup / cold archive (admin)
export async function fetchArchiveContents(
  token: string,
  params: { limit?: number; offset?: number } = {},
): Promise<ArchiveContentsResponse> {
  const qs = new URLSearchParams();
  if (params.limit) qs.set('limit', String(params.limit));
  if (params.offset) qs.set('offset', String(params.offset));
  const suffix = qs.toString() ? `?${qs.toString()}` : '';
  const res = await fetch(`${API_BASE_URL}/admin/archive${suffix}`, {
    method: 'GET',
    headers: authHeaders(token),
  });
  return await parseResponse<ArchiveContentsResponse>(res);
}

export async function runBackupNow(token: string): Promise<ArchiveRunResponse> {
  const res = await fetch(`${API_BASE_URL}/admin/archive-now`, {
    method: 'POST',
    headers: authHeaders(token, true),
    body: JSON.stringify({}),
  });
  return await parseResponse<ArchiveRunResponse>(res);
}
