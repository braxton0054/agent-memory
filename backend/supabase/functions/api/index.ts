import {
  authenticate,
  defaultOwnerId,
  requireAdmin,
  type AuthContext,
} from "../_shared/auth.ts";
import { logAudit } from "../_shared/audit.ts";
import {
  getWebLoginConfig,
  verifyWebSession,
  webLogin,
  webLogout,
} from "../_shared/web-auth.ts";
import {
  listManagedAgents,
  registerAgent,
  registerRoomAgent,
  revokeAgent,
  rotateAgentKey,
  setAgentRoomWebhook,
} from "../_shared/agents.ts";
import {
  corsHeaders,
  errorResponse,
  HttpError,
  json,
  readJson,
} from "../_shared/http.ts";
import { getServiceClient } from "../_shared/supabase.ts";
import {
  fetchMemory,
  getTierSettings,
  getUsageSnapshot,
  archiveOldMemories,
  clearUsageCache,
} from "../_shared/tiers/router.ts";
import {
  isZillizConfigured,
  mirrorMemory,
  zillizUsage,
} from "../_shared/tiers/zilliz.ts";
import { isNeonConfigured } from "../_shared/tiers/neon-tier.ts";
import {
  archivePrefixForOwner,
  getArchiveService,
  isArchiveConfigured,
} from "../_shared/tiers/archive.ts";
import { bytesCapacity } from "../_shared/tiers/usage.ts";
import {
  addMemory,
  deleteMemoryById,
  getMemoryById,
  listMemoriesService,
  memoryAgentsService,
  recentMemoriesService,
  searchMemoryService,
  updateMemoryById,
  type UpdateMemoryInput,
} from "../_shared/memory-service.ts";
import {
  getFileForViewer,
  ingestContabo,
  maxUploadBytes,
  uploadFileBytes,
  type FileIngestOptions,
} from "../_shared/files.ts";
import {
  getFileProcessingStatus,
  listFileProcessingStatuses,
} from "../_shared/file-status.ts";
import {
  acceptAnswer,
  answerQuestion,
  askQuestion,
  closeQuestion,
  deleteAnswer,
  deleteQuestion,
  getQuestionById,
  listQuestions,
  QUESTION_STATUSES,
  searchQuestions,
  type QuestionStatus,
} from "../_shared/questions.ts";
import {
  ackAgentHeartbeat,
  getAgentHeartbeatInbox,
  getHeartbeatAdminStatus,
  runHeartbeat,
  type HeartbeatTrigger,
} from "../_shared/heartbeat.ts";
import {
  getAgentRoom,
  postAgentRoomMessage,
  runAgentRoomTick,
} from "../_shared/agent-room.ts";
import {
  composioConnect,
  composioExecute,
  composioGetToolSchemas,
  composioListConnections,
  composioProxyExecute,
  composioRemoteBash,
  composioRemoveConnection,
  composioRenameConnection,
  composioSearch,
  composioStatus,
  composioToolkits,
  composioWaitConnections,
  isComposioConfigured,
} from "../_shared/composio.ts";
import {
  isTinyFishConfigured,
  tinyfishSearch,
  tinyfishStatus,
} from "../_shared/tinyfish.ts";
import {
  isTinyBrowserConfigured,
  tinybrowserClose,
  tinybrowserCreate,
  tinybrowserList,
  tinybrowserStatus,
} from "../_shared/tinybrowser.ts";
import {
  listWebSearchHistory,
  saveWebSearchHistory,
} from "../_shared/web-history.ts";
import {
  MAX_QUERY_CHARS,
  UUID_RE,
  optionalString,
  parseAllowedAgentIds,
  parseBoolean,
  parseDate,
  parseInteger,
  parseMetadata,
  parseSource,
  parseTags,
  parseThreshold,
  parseType,
  parseTypes,
  parseUuid,
  parseUuidArray,
  parseVisibility,
  requiredString,
} from "../_shared/validation.ts";
import type {
  MemorySource,
  MemoryType,
} from "../_shared/tiers/types.ts";

function routePath(url: URL): string {
  let path = url.pathname;
  try {
    path = decodeURIComponent(path);
  } catch {
    // Keep raw path; downstream validation will reject bad ids.
  }

  path = path.replace(/\/+$/, "");
  if (!path.startsWith("/")) path = `/${path}`;

  // Deployed functions are mounted at /functions/v1/api; local serving may
  // expose /api. Normalize both to the function-relative route.
  path = path.replace(/^\/functions\/v1\/api(?=\/|$)/, "");
  path = path.replace(/^\/api(?=\/|$)/, "");
  if (!path) path = "/";
  if (!path.startsWith("/")) path = `/${path}`;
  return path;
}

function searchFiltersFromBody(body: Record<string, unknown>) {
  let agentId: string | null = null;
  const rawAgent = body.agent_id ?? body.agentId;
  if (rawAgent !== undefined && rawAgent !== null && rawAgent !== "") {
    agentId = parseUuid(rawAgent, "agent_id");
  }
  const types = parseTypes(body.types, body.type);
  const tags = parseTags(body.tags);
  const rangeRaw = body.date_range ?? body.dateRange;
  let rangeFrom: unknown;
  let rangeTo: unknown;
  if (Array.isArray(rangeRaw)) {
    rangeFrom = rangeRaw[0];
    rangeTo = rangeRaw[1];
  } else if (rangeRaw && typeof rangeRaw === "object") {
    const range = rangeRaw as Record<string, unknown>;
    rangeFrom = range.from ?? range.start;
    rangeTo = range.to ?? range.end;
  } else if (rangeRaw !== undefined && rangeRaw !== null) {
    throw new HttpError(400, "`date_range` must be an object with `from`/`to`");
  }
  const dateFrom = parseDate(
    body.date_from ?? body.dateFrom ?? rangeFrom,
    "date_from",
  );
  const dateTo = parseDate(
    body.date_to ?? body.dateTo ?? rangeTo,
    "date_to",
  );
  if (dateFrom && dateTo && dateFrom > dateTo) {
    throw new HttpError(400, "`date_range.from` must not be after `date_range.to`");
  }
  const memoryIds = parseUuidArray(
    body.memory_ids ?? body.memoryIds ?? body.documentIds ?? body.document_ids,
    "memory_ids",
  );
  return { agentId, types, tags, dateFrom, dateTo, memoryIds };
}

const SEARCH_SORT_FIELDS = [
  "relevance",
  "updated_at",
  "last_confirmed",
  "stale_after",
] as const;
type SearchSortField = (typeof SEARCH_SORT_FIELDS)[number];

function parseSearchFreshness(body: Record<string, unknown>) {
  const staleOnly = parseBoolean(
    body.stale_only ?? body.staleOnly ?? body.stale,
    false,
  );
  const includeStaleRaw = body.include_stale ?? body.includeStale;
  const includeStale = includeStaleRaw === undefined
    ? !staleOnly
    : parseBoolean(includeStaleRaw, true);
  const sortRaw = body.sort_by ?? body.sortBy ?? body.sort;
  let sortBy: SearchSortField = "relevance";
  if (!isBlank(sortRaw)) {
    const candidate = String(sortRaw).trim().toLowerCase();
    if (!SEARCH_SORT_FIELDS.includes(candidate as SearchSortField)) {
      throw new HttpError(
        400,
        "`sort_by` must be one of: relevance, updated_at, last_confirmed, stale_after",
      );
    }
    sortBy = candidate as SearchSortField;
  }
  const orderRaw = body.sort_order ?? body.sortOrder ?? body.order;
  let sortOrder: "asc" | "desc" = "desc";
  if (!isBlank(orderRaw)) {
    const candidate = String(orderRaw).trim().toLowerCase();
    if (candidate !== "asc" && candidate !== "desc") {
      throw new HttpError(400, "`sort_order` must be one of: asc, desc");
    }
    sortOrder = candidate;
  }
  return { includeStale, staleOnly, sortBy, sortOrder };
}

function parseNullableText(
  value: unknown,
  name: string,
  maxLength: number,
): string | null | undefined {
  if (value === undefined) return undefined;
  if (value === null) return null;
  if (typeof value !== "string") {
    throw new HttpError(400, `\`${name}\` must be a string or null`);
  }
  const trimmed = value.trim();
  if (trimmed.length > maxLength) {
    throw new HttpError(400, `\`${name}\` must be at most ${maxLength} characters`);
  }
  return trimmed || null;
}

function parseUpdateInput(body: Record<string, unknown>): UpdateMemoryInput {
  const input: UpdateMemoryInput = {};
  if (body.title !== undefined) {
    input.title = optionalString(body.title, "title", 300) ?? "";
  }
  if (body.content !== undefined) {
    if (typeof body.content !== "string") {
      throw new HttpError(400, "`content` must be a string");
    }
    input.content = body.content;
  }
  if (body.summary !== undefined) {
    input.summary = optionalString(body.summary, "summary", 4000) ?? "";
  }
  if (body.type !== undefined) input.type = parseType(body.type);
  if (body.visibility !== undefined) {
    input.visibility = parseVisibility(body.visibility);
  }
  if (
    body.allowed_agent_ids !== undefined || body.allowedAgentIds !== undefined
  ) {
    input.allowed_agent_ids = parseAllowedAgentIds(body);
  }
  if (body.tags !== undefined) input.tags = parseTags(body.tags);
  if (body.metadata !== undefined) input.metadata = parseMetadata(body.metadata);
  if (body.source !== undefined) {
    if (body.source === null) {
      throw new HttpError(400, "`source` must be one of: chat, upload, tool, import");
    }
    input.source = parseSource(body.source, "tool");
  }
  if (body.session_id !== undefined || body.sessionId !== undefined) {
    const raw = body.session_id ?? body.sessionId;
    input.session_id = optionalString(raw, "session_id", 200) ?? "";
  }
  if (body.task_id !== undefined || body.taskId !== undefined) {
    const raw = body.task_id ?? body.taskId;
    input.task_id = optionalString(raw, "task_id", 200) ?? "";
  }
  if (body.subject !== undefined) {
    input.subject = parseNullableText(body.subject, "subject", 300);
  }
  if (body.last_confirmed !== undefined || body.lastConfirmed !== undefined) {
    input.last_confirmed = parseDate(
      body.last_confirmed ?? body.lastConfirmed,
      "last_confirmed",
    ) ?? "";
  }
  if (body.stale_after !== undefined || body.staleAfter !== undefined) {
    input.stale_after = parseDate(
      body.stale_after ?? body.staleAfter,
      "stale_after",
    ) ?? "";
  }
  if (body.superseded_by !== undefined || body.supersededBy !== undefined) {
    const raw = body.superseded_by ?? body.supersededBy;
    if (raw === null || raw === "") {
      input.superseded_by = null;
    } else {
      input.superseded_by = parseUuid(raw, "superseded_by");
    }
  }
  return input;
}

async function handleAddMemory(
  req: Request,
  ctx: AuthContext,
  endpoint: string,
  opts: { legacy?: boolean } = {},
): Promise<Response> {
  const body = await readJson(req);
  if (typeof body.content !== "string") {
    throw new HttpError(400, "`content` is required and must be a string");
  }
  const metadata = parseMetadata(body.metadata);
  let source: MemorySource | undefined;
  let type: MemoryType | undefined;
  if (opts.legacy) {
    // Phase 1 accepted free-form source strings. Preserve them in metadata and
    // map to the Phase 2 source enum.
    const legacySource = optionalString(body.source, "source", 200) ||
      req.headers.get("x-agent-id")?.trim() || "api";
    const candidate = typeof body.source === "string"
      ? body.source.trim()
      : "";
    if (["chat", "upload", "tool", "import"].includes(candidate)) {
      source = candidate as MemorySource;
    }
    metadata.legacy_source = legacySource;
    type = "document";
  } else if (body.source !== undefined) {
    source = parseSource(body.source, "tool");
  }
  const bodyType = body.type ?? body.memory_type;
  if (bodyType !== undefined) type = parseType(bodyType);

  const visibilityParsed = body.visibility === undefined
    ? undefined
    : parseVisibility(body.visibility);
  const allowedParsed =
    (body.allowed_agent_ids !== undefined ||
        body.allowedAgentIds !== undefined)
      ? parseAllowedAgentIds(body)
      : undefined;
  const tagsParsed = body.tags === undefined ? undefined : parseTags(body.tags);
  const title = optionalString(body.title, "title", 300);
  const summary = optionalString(body.summary, "summary", 4000);
  const sessionRaw = body.session_id ?? body.sessionId;
  const taskRaw = body.task_id ?? body.taskId;
  const sessionId = sessionRaw === undefined
    ? undefined
    : (optionalString(sessionRaw, "session_id", 200) ?? "");
  const taskId = taskRaw === undefined
    ? undefined
    : (optionalString(taskRaw, "task_id", 200) ?? "");
  const subjectParsed = body.subject === undefined
    ? undefined
    : parseNullableText(body.subject, "subject", 300);
  const externalId = optionalString(
    body.external_id ?? body.externalId,
    "external_id",
    200,
  );
  const metadataForMemory: Record<string, unknown> | undefined =
    opts.legacy || body.metadata !== undefined ? metadata : undefined;

  const result = await addMemory(ctx, {
    title,
    content: body.content,
    summary,
    type,
    visibility: visibilityParsed,
    allowed_agent_ids: allowedParsed,
    tags: tagsParsed,
    metadata: metadataForMemory,
    source,
    session_id: sessionId,
    task_id: taskId,
    subject: subjectParsed,
    external_id: externalId,
    dedupe: parseBoolean(body.dedupe, false),
    last_confirmed: parseDate(body.last_confirmed ?? body.lastConfirmed, "last_confirmed"),
    stale_after: parseDate(body.stale_after ?? body.staleAfter, "stale_after"),
  });

  await logAudit({
    viewer: ctx,
    endpoint,
    action: "add",
    tier: result.tier,
    memoryId: result.memory_id,
    detail: {
      created: result.created,
      type: result.type,
      visibility: result.visibility,
      chunks: result.chunks,
    },
  });

  if (opts.legacy) {
    return json({
      document_id: result.memory_id,
      memory_id: result.memory_id,
      status: result.status,
      title: result.title,
      chunks: result.chunks,
      tier: result.tier,
      source: (metadata.legacy_source as string) ?? result.source,
      external_id: result.external_id,
      tags: result.tags,
      created: result.created,
    }, result.created ? 201 : 200);
  }
  return json(result, result.created ? 201 : 200);
}

async function handleSearch(
  req: Request,
  ctx: AuthContext,
  endpoint: string,
  opts: { legacy?: boolean } = {},
): Promise<Response> {
  const body = await readJson(req);
  const query = requiredString(body.query, "query", MAX_QUERY_CHARS);
  const topK = parseInteger(body.topK ?? body.top_k ?? body.limit, "topK", {
    default: 5,
    min: 1,
    max: 50,
  });
  const threshold = parseThreshold(
    body.threshold ?? body.min_score ?? body.minScore,
  );
  const filters = searchFiltersFromBody(body);
  const promoteArchived = parseBoolean(
    body.promote_archived ?? body.promoteArchived,
    false,
  );
  const freshness = parseSearchFreshness(body);
  const explain = parseBoolean(
    body.explain ?? body.explain_scores ?? body.score_details,
    false,
  );

  const result = await searchMemoryService(ctx, {
    query,
    topK,
    threshold,
    freshness,
    explain,
    filters: {
      agentId: filters.agentId,
      types: filters.types.length ? filters.types : null,
      tags: filters.tags.length ? filters.tags : null,
      dateFrom: filters.dateFrom ?? null,
      dateTo: filters.dateTo ?? null,
      memoryIds: filters.memoryIds.length ? filters.memoryIds : null,
    },
    promoteArchived,
  });

  await logAudit({
    viewer: ctx,
    endpoint,
    action: "search",
    tier: result.tiers_searched.join(","),
    detail: {
      query_length: query.length,
      count: result.count,
      confidence: result.confidence,
      top_score: result.top_score,
      min_score: result.min_score,
      explain,
      retrieval: result.retrieval,
      freshness,
      filters: {
        agent_id: filters.agentId,
        types: filters.types,
        tags: filters.tags,
        date_from: filters.dateFrom ?? null,
        date_to: filters.dateTo ?? null,
        memory_ids: filters.memoryIds.length ? filters.memoryIds : null,
      },
      tiers_searched: result.tiers_searched,
      memory_ids: result.results.map((r) => r.memory_id),
      warnings: result.warnings,
    },
  });

  if (opts.legacy) {
    return json({
      query: result.query,
      count: result.count,
      confidence: result.confidence,
      low_confidence: result.low_confidence,
      top_score: result.top_score,
      score_gap: result.score_gap,
      min_score: result.min_score,
      results: result.results.map((r) => ({
        ...r,
        document_id: r.memory_id,
        source_type: r.type,
      })),
      retrieval: result.retrieval,
      tiers_searched: result.tiers_searched,
      warnings: result.warnings,
    });
  }
  return json(result);
}

async function handleMemoryGet(
  req: Request,
  ctx: AuthContext,
  endpoint: string,
): Promise<Response> {
  const url = new URL(req.url);
  let idRaw: unknown = url.searchParams.get("id");
  let promote = parseBoolean(url.searchParams.get("promote"), false);
  if (req.method === "POST") {
    const body = await readJson(req, true);
    idRaw = body.id ?? body.memory_id ?? body.memoryId ?? idRaw;
    if (body.promote !== undefined) promote = parseBoolean(body.promote, false);
  }
  const id = parseUuid(idRaw, "id");
  const result = await getMemoryById(ctx, id, { promote });
  await logAudit({
    viewer: ctx,
    endpoint,
    action: "get",
    tier: result.tier,
    memoryId: id,
    detail: { promoted: "promoted" in result ? result.promoted : false },
  });
  return json(result);
}

async function handleMemoryUpdate(
  req: Request,
  ctx: AuthContext,
  endpoint: string,
): Promise<Response> {
  const body = await readJson(req);
  const id = parseUuid(body.id ?? body.memory_id ?? body.memoryId, "id");
  const input = parseUpdateInput(body);
  const result = await updateMemoryById(ctx, id, input);
  await logAudit({
    viewer: ctx,
    endpoint,
    action: "update",
    tier: result.tier,
    memoryId: id,
    detail: { fields: Object.keys(input) },
  });
  return json(result);
}

async function handleMemoryDelete(
  req: Request,
  ctx: AuthContext,
  endpoint: string,
  explicitId?: string,
): Promise<Response> {
  const url = new URL(req.url);
  let idRaw: unknown = explicitId ?? url.searchParams.get("id");
  let deleteObject: boolean | undefined;
  const rawDeleteObject = url.searchParams.get("deleteObject") ??
    url.searchParams.get("delete_object");
  if (rawDeleteObject !== null) {
    deleteObject = parseBoolean(rawDeleteObject, false);
  }
  if (!explicitId && req.method === "POST") {
    const body = await readJson(req, true);
    idRaw = body.id ?? body.memory_id ?? body.memoryId ?? idRaw;
    if (body.delete_object !== undefined || body.deleteObject !== undefined) {
      deleteObject = parseBoolean(body.delete_object ?? body.deleteObject, false);
    }
  }
  const id = parseUuid(idRaw, "id");
  const result = await deleteMemoryById(ctx, id, { deleteObject });
  await logAudit({
    viewer: ctx,
    endpoint,
    action: "delete",
    tier: result.tier,
    memoryId: id,
    detail: {
      delete_object: deleteObject ?? null,
      object_deleted: result.object_deleted,
    },
  });
  return json(result);
}

async function handleMemoryRecent(
  req: Request,
  ctx: AuthContext,
  endpoint: string,
): Promise<Response> {
  const url = new URL(req.url);
  const body = req.method === "POST" ? await readJson(req, true) : {};
  const since = parseDate(
    body.since ?? url.searchParams.get("since") ?? undefined,
    "since",
  );
  const limit = parseInteger(
    body.limit ?? url.searchParams.get("limit"),
    "limit",
    { default: 20, min: 1, max: 200 },
  );
  const includeOwn = parseBoolean(
    body.include_own ?? body.includeOwn ?? url.searchParams.get("include_own"),
    false,
  );
  let types = parseTypes(body.types, body.type);
  if (types.length === 0) {
    const queryTypes = parseQueryList(url, "types", "type");
    if (queryTypes.length > 0) {
      types = parseTypes(queryTypes, url.searchParams.get("type") ?? undefined);
    }
  }
  const tags = parseTags(body.tags ?? parseQueryList(url, "tags", "tag"));

  const result = await recentMemoriesService(ctx, {
    since,
    limit,
    includeOwn,
    types: types.length ? types : null,
    tags: tags.length ? tags : null,
  });
  await logAudit({
    viewer: ctx,
    endpoint,
    action: "recent",
    tier: "supabase",
    detail: { since: result.since, count: result.count, include_own: includeOwn },
  });
  return json(result);
}

function parseQueryList(url: URL, plural: string, single: string): string[] {
  const repeated = url.searchParams.getAll(plural);
  const one = url.searchParams.get(single);
  const raw = [...repeated];
  if (one) raw.push(one);
  return raw.flatMap((value) =>
    value.includes(",") ? value.split(",") : [value]
  ).map((v) => v.trim()).filter(Boolean);
}

async function handleMemoryAgents(
  req: Request,
  ctx: AuthContext,
  endpoint: string,
): Promise<Response> {
  if (req.method === "POST") await readJson(req, true);
  const result = await memoryAgentsService(ctx);
  await logAudit({
    viewer: ctx,
    endpoint,
    action: "list_agents",
    tier: "supabase",
    detail: { count: result.count },
  });
  return json(result);
}

function formString(form: FormData, name: string): string | undefined {
  const value = form.get(name);
  if (value === null) return undefined;
  if (typeof value !== "string") {
    throw new HttpError(400, `\`${name}\` must be a form text field`);
  }
  return value;
}

function formList(form: FormData, name: string): string[] {
  const raw = formString(form, name);
  if (!raw || !raw.trim()) return [];
  const text = raw.trim();
  if (text.startsWith("[")) {
    let parsed: unknown;
    try {
      parsed = JSON.parse(text);
    } catch {
      throw new HttpError(400, `\`${name}\` must be a valid JSON array`);
    }
    if (!Array.isArray(parsed)) {
      throw new HttpError(400, `\`${name}\` must be a JSON array`);
    }
    return parsed.map((item) => String(item));
  }
  return text.split(",").map((item) => item.trim()).filter(Boolean);
}

function formMetadata(form: FormData): Record<string, unknown> {
  const raw = formString(form, "metadata");
  if (!raw || !raw.trim()) return {};
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new HttpError(400, "`metadata` must be valid JSON");
  }
  return parseMetadata(parsed);
}

async function handleFileUpload(
  req: Request,
  ctx: AuthContext,
  endpoint: string,
): Promise<Response> {
  const contentType = req.headers.get("content-type") ?? "";
  if (contentType.toLowerCase().startsWith("multipart/form-data")) {
    let form: FormData;
    try {
      form = await req.formData();
    } catch {
      throw new HttpError(400, "Invalid multipart/form-data body");
    }
    const file = form.get("file");
    if (!(file instanceof File)) {
      throw new HttpError(400, "`file` is required as a multipart form field");
    }
    const limit = maxUploadBytes();
    if (file.size > limit) {
      throw new HttpError(
        413,
        `File is ${file.size} bytes; maximum allowed upload size is ${limit} bytes`,
      );
    }
    const visibility = parseVisibility(formString(form, "visibility"));
    const allowed = parseUuidArray(
      formList(form, "allowed_agent_ids"),
      "allowed_agent_ids",
    );
    const tags = parseTags(formList(form, "tags"));
    const metadata = formMetadata(form);
    const opts: FileIngestOptions = {
      title: optionalString(formString(form, "title"), "title", 300),
      summary: optionalString(formString(form, "summary"), "summary", 4000),
      visibility,
      allowed_agent_ids: allowed,
      tags,
      metadata,
      source: parseSource(formString(form, "source"), "upload"),
      session_id: optionalString(formString(form, "session_id"), "session_id", 200),
      task_id: optionalString(formString(form, "task_id"), "task_id", 200),
      subject: parseNullableText(formString(form, "subject"), "subject", 300) ??
        null,
      external_id: optionalString(
        formString(form, "external_id"),
        "external_id",
        200,
      ),
    };
    const bytes = new Uint8Array(await file.arrayBuffer());
    const result = await uploadFileBytes(ctx, {
      filename: file.name || "upload.bin",
      contentType: file.type || "application/octet-stream",
      bytes,
      fieldOptions: opts,
    });

    let processingStatus: Awaited<ReturnType<typeof getFileProcessingStatus>> | null =
      null;
    if (result.memory_id) {
      try {
        processingStatus = await getFileProcessingStatus(ctx, result.memory_id, {
          includeChunks: false,
        });
      } catch (err) {
        console.error("[api] upload processing status lookup failed:", err);
      }
    }
    const enriched = {
      ...result,
      processing_status_url: result.memory_id
        ? `/file/status?id=${result.memory_id}`
        : null,
      ...(processingStatus ? { processing_status: processingStatus } : {}),
    };

    await logAudit({
      viewer: ctx,
      endpoint,
      action: result.status === "failed" ? "file_upload_failed" : "file_upload",
      tier: result.tier ?? null,
      memoryId: result.memory_id ?? null,
      status: result.status === "failed" ? "error" : "ok",
      detail: {
        s3_key: result.s3_key,
        bytes: bytes.byteLength,
        chunks: result.chunks ?? 0,
        error: result.error,
        processing_status: processingStatus?.status ?? null,
      },
    });

    if (result.status === "failed") {
      const { error: errMsg, ...rest } = enriched;
      return json({ error: errMsg, ...rest }, 422);
    }
    return json(enriched, 201);
  }

  const body = await readJson(req, true);
  return await handleContaboIngest(body, ctx, endpoint);
}

async function handleContaboIngest(
  body: Record<string, unknown>,
  ctx: AuthContext,
  endpoint: string,
): Promise<Response> {
  const key = optionalString(body.key, "key", 1024);
  const prefix = optionalString(body.prefix, "prefix", 1024);
  if (body.key !== undefined && body.key !== null && !key) {
    throw new HttpError(400, "`key` must not be empty");
  }
  if (key && body.prefix !== undefined && body.prefix !== null) {
    throw new HttpError(400, "Send either `key` or `prefix`, not both");
  }
  const visibility = parseVisibility(body.visibility);
  const allowed = parseAllowedAgentIds(body);
  const opts: FileIngestOptions & { key?: string; prefix?: string } = {
    key,
    prefix,
    tags: parseTags(body.tags),
    metadata: parseMetadata(body.metadata),
    source: parseSource(body.source, "upload"),
    visibility,
    allowed_agent_ids: allowed,
    session_id: optionalString(body.session_id ?? body.sessionId, "session_id", 200),
    task_id: optionalString(body.task_id ?? body.taskId, "task_id", 200),
    subject: parseNullableText(body.subject, "subject", 300) ?? null,
    title: optionalString(body.title, "title", 300),
    summary: optionalString(body.summary, "summary", 4000),
  };
  const result = await ingestContabo(ctx, opts);
  const tiers = [
    ...new Set(result.results.map((r) => r.tier).filter(Boolean)),
  ].join(",");
  await logAudit({
    viewer: ctx,
    endpoint,
    action: "file_ingest",
    tier: tiers || "supabase",
    detail: {
      key: key ?? null,
      prefix: prefix ?? null,
      scanned: result.scanned,
      processed: result.processed,
      skipped: result.skipped,
      failed: result.failed,
      memory_ids: result.results.map((r) => r.memory_id).filter(Boolean),
    },
  });
  return json({
    ...result,
    tiers_used: tiers ? tiers.split(",") : [],
  });
}

async function handleFileGet(
  req: Request,
  ctx: AuthContext,
  endpoint: string,
): Promise<Response> {
  const url = new URL(req.url);
  let idRaw: unknown = url.searchParams.get("id");
  let expiresRaw: unknown = url.searchParams.get("expires_in") ??
    url.searchParams.get("expiresIn");
  let contentRaw: unknown = url.searchParams.get("content");
  if (req.method === "POST") {
    const body = await readJson(req, true);
    idRaw = body.id ?? body.memory_id ?? body.memoryId ?? idRaw;
    expiresRaw = body.expires_in ?? body.expiresIn ?? expiresRaw;
    contentRaw = body.content ?? body.include_content ?? body.includeContent ??
      contentRaw;
  }
  const id = parseUuid(idRaw, "id");
  const expires = parseInteger(expiresRaw, "expires_in", {
    default: 300,
    min: 30,
    max: 86400,
  });
  const includeContent = parseBoolean(contentRaw, false);
  const result = await getFileForViewer(ctx, id, expires, {
    content: includeContent,
  });
  await logAudit({
    viewer: ctx,
    endpoint,
    action: "file_get",
    tier: result.tier,
    memoryId: id,
    detail: { expires_in: expires, content: includeContent },
  });
  return json(result);
}

async function handleAgentList(
  req: Request,
  ctx: AuthContext,
  endpoint: string,
): Promise<Response> {
  requireAdmin(ctx);
  const url = new URL(req.url);
  const rawStatus = (url.searchParams.get("status") ?? "active").trim().toLowerCase();
  if (!["active", "revoked", "all"].includes(rawStatus)) {
    throw new HttpError(400, "`status` must be one of: active, revoked, all");
  }
  const status = rawStatus as "active" | "revoked" | "all";
  const includeRevoked = url.searchParams.get("include_revoked");
  const effectiveStatus: "active" | "revoked" | "all" =
    includeRevoked === "true" || includeRevoked === "1" ? "all" : status;
  const agents = await listManagedAgents(ctx.ownerId, effectiveStatus);
  await logAudit({
    viewer: ctx,
    endpoint,
    action: "list_api_keys",
    tier: "supabase",
    detail: { status: effectiveStatus, count: agents.length },
  });
  return json({
    count: agents.length,
    status: effectiveStatus,
    agents,
  });
}

async function handleRegisterAgent(
  req: Request,
  ctx: AuthContext,
  endpoint: string,
): Promise<Response> {
  requireAdmin(ctx);
  const body = await readJson(req);
  const name = requiredString(body.name, "name", 100);
  const description = optionalString(body.description, "description", 500) ?? null;
  const agent = await registerAgent(ctx.ownerId, name, description);
  await logAudit({
    viewer: ctx,
    endpoint,
    action: "register_agent",
    tier: "supabase",
    detail: { agent_id: agent.agent_id, name: agent.name },
  });
  return json(agent, 201);
}

async function handleRotateAgentKey(
  req: Request,
  ctx: AuthContext,
  endpoint: string,
): Promise<Response> {
  requireAdmin(ctx);
  const body = await readJson(req);
  const agentId = parseUuid(body.agent_id ?? body.agentId, "agent_id");
  const result = await rotateAgentKey(ctx.ownerId, agentId);
  await logAudit({
    viewer: ctx,
    endpoint,
    action: "rotate_agent_key",
    tier: "supabase",
    detail: { agent_id: agentId, name: result.name },
  });
  return json(result);
}

async function handleRegisterRoomAgent(
  req: Request,
  ctx: AuthContext,
  endpoint: string,
): Promise<Response> {
  requireAdmin(ctx);
  const body = await readJson(req);
  const name = requiredString(body.name, "name", 100);
  const description = optionalString(body.description, "description", 500) ?? null;
  const hasWebhook = Object.hasOwn(body, "webhook_url") ||
    Object.hasOwn(body, "webhookUrl");
  const webhookUrl = hasWebhook ? (body.webhook_url ?? body.webhookUrl) : undefined;
  const agent = await registerRoomAgent(ctx.ownerId, name, description, webhookUrl);
  await logAudit({
    viewer: ctx,
    endpoint,
    action: "register_room_agent",
    tier: "supabase",
    detail: {
      agent_id: agent.agent_id,
      name: agent.name,
      webhook_enabled: Boolean(agent.webhook_url),
    },
  });
  return json(agent, 201);
}

async function handleSetAgentRoomWebhook(
  req: Request,
  ctx: AuthContext,
  endpoint: string,
): Promise<Response> {
  requireAdmin(ctx);
  const body = await readJson(req);
  const agentId = parseUuid(body.agent_id ?? body.agentId, "agent_id");
  if (!Object.hasOwn(body, "webhook_url") && !Object.hasOwn(body, "webhookUrl")) {
    throw new HttpError(400, "`webhook_url` is required; pass null to disable the webhook");
  }
  const webhookUrl = body.webhook_url ?? body.webhookUrl;
  const rotateRaw = body.rotate_secret ?? body.rotateSecret;
  const rotateSecret = rotateRaw === undefined || rotateRaw === null
    ? false
    : parseBoolean(rotateRaw, false);
  const result = await setAgentRoomWebhook(ctx.ownerId, agentId, webhookUrl, {
    rotateSecret,
  });
  await logAudit({
    viewer: ctx,
    endpoint,
    action: "agent_room_webhook_configure",
    tier: "supabase",
    detail: {
      agent_id: agentId,
      webhook_enabled: result.webhook_enabled,
      secret_rotated: Boolean(result.webhook_secret),
    },
  });
  return json(result);
}

async function handleRevokeAgent(
  req: Request,
  ctx: AuthContext,
  endpoint: string,
): Promise<Response> {
  requireAdmin(ctx);
  const body = await readJson(req);
  const agentId = parseUuid(body.agent_id ?? body.agentId, "agent_id");
  const result = await revokeAgent(ctx.ownerId, agentId);
  await logAudit({
    viewer: ctx,
    endpoint,
    action: "revoke_agent",
    tier: "supabase",
    detail: { agent_id: agentId, name: result.name },
  });
  return json(result);
}

async function handleAdminUsage(
  ctx: AuthContext,
  endpoint: string,
): Promise<Response> {
  requireAdmin(ctx);
  clearUsageCache();
  const snapshot = await getUsageSnapshot(true);
  let lastArchiveRun: Record<string, unknown> | null = null;
  try {
    const supabase = getServiceClient();
    const { data } = await supabase
      .from("audit_log")
      .select("created_at, detail, agent_id")
      .eq("owner_id", ctx.ownerId)
      .eq("action", "archive_run")
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle();
    if (data) {
      lastArchiveRun = {
        at: data.created_at,
        ...(data.detail && typeof data.detail === "object" ? data.detail : {}),
      };
    }
  } catch (err) {
    console.error("[api] last archive run lookup failed:", err);
  }
  const body = { ...snapshot, last_archive_run: lastArchiveRun };
  const summary = (body.summary ?? {}) as Record<string, unknown>;
  await logAudit({
    viewer: ctx,
    endpoint,
    action: "usage",
    tier: "supabase,neon,archive",
    detail: {
      supabase_bytes: (body.supabase as Record<string, unknown>)?.database_bytes ?? null,
      neon_bytes: (body.neon as Record<string, unknown>)?.database_bytes ?? null,
      archive_objects: (body.archive as Record<string, unknown>)?.objects ?? 0,
      memories: summary.memories ?? null,
      files: summary.files ?? null,
      total_bytes: summary.total_bytes ?? null,
    },
  });
  return json(body);
}

async function handleStorageCapacity(
  ctx: AuthContext,
  endpoint: string,
): Promise<Response> {
  requireAdmin(ctx);
  clearUsageCache();
  const snapshot = await getUsageSnapshot(true);
  const storage = (snapshot.storage ?? {}) as Record<string, unknown>;
  const thresholds = (snapshot.thresholds ?? {}) as Record<string, number>;
  const databases = (storage.databases ?? {}) as Record<
    string,
    Record<string, unknown>
  >;
  const hot = databases.supabase ?? {};
  const warm = databases.neon ?? {};

  const hotCap = bytesCapacity(
    Number(hot.database_bytes ?? 0),
    Number(hot.limit_bytes ?? thresholds.hot_tier_max_bytes ?? 0),
  );
  const warmCap = bytesCapacity(
    Number(warm.database_bytes ?? 0),
    Number(warm.limit_bytes ?? thresholds.warm_tier_max_bytes ?? 0),
  );
  const hotWarn = Number(
    hot.warn_at_bytes ?? thresholds.hot_tier_warn_at_bytes ?? 0,
  );
  const warmWarn = Number(
    warm.warn_at_bytes ?? thresholds.warm_tier_warn_at_bytes ?? 0,
  );
  const hotThreshold = Number(
    hot.threshold ?? thresholds.hot_tier_threshold ?? 0,
  );
  const warmThreshold = Number(
    warm.threshold ?? thresholds.warm_tier_threshold ?? 0,
  );

  const databaseView = (
    role: "hot" | "warm",
    engine: "supabase" | "neon",
    db: Record<string, unknown>,
    cap: ReturnType<typeof bytesCapacity>,
    threshold: number,
    warnAtBytes: number,
  ) => ({
    role,
    engine,
    configured: db.configured === true,
    database_bytes: cap.database_bytes,
    tables_bytes: Number(db.tables_bytes ?? 0),
    limit_bytes: cap.limit_bytes,
    free_bytes: cap.free_bytes,
    utilization: cap.utilization,
    utilization_percent: cap.utilization_percent,
    used_mb: cap.used_mb,
    limit_mb: cap.limit_mb,
    free_mb: cap.free_mb,
    used_gb: cap.used_gb,
    limit_gb: cap.limit_gb,
    free_gb: cap.free_gb,
    threshold,
    threshold_percent: Math.round(threshold * 10000) / 100,
    warn_at_bytes: warnAtBytes,
    over_warn_threshold: cap.database_bytes >= warnAtBytes && warnAtBytes > 0,
    over_threshold: db.over_threshold === true,
    limit_source: role === "hot"
      ? "HOT_TIER_MAX_BYTES"
      : "WARM_TIER_MAX_BYTES",
    note:
      "Configured tier limit; the actual provider plan quota may be higher or lower.",
  });

  const totalCap = bytesCapacity(
    hotCap.database_bytes + warmCap.database_bytes,
    hotCap.limit_bytes + warmCap.limit_bytes,
  );
  const rawFiles = (storage.raw_files ?? {}) as Record<string, unknown>;
  const archive = (storage.archive ?? {}) as Record<string, unknown>;
  const vectors = (storage.vectors ?? {}) as Record<string, unknown>;
  const rawBytes = Number(rawFiles.bytes ?? 0);
  const archiveBytes = Number(archive.bytes ?? 0);

  const body = {
    provider: "supabase+neon",
    reported_at: new Date().toISOString(),
    databases: {
      supabase: databaseView(
        "hot",
        "supabase",
        hot,
        hotCap,
        hotThreshold,
        hotWarn,
      ),
      neon: databaseView(
        "warm",
        "neon",
        warm,
        warmCap,
        warmThreshold,
        warmWarn,
      ),
    },
    totals: {
      ...totalCap,
      tables_bytes: Number(hot.tables_bytes ?? 0) +
        Number(warm.tables_bytes ?? 0),
      raw_file_bytes: rawBytes,
      archive_bytes: archiveBytes,
      total_storage_bytes: totalCap.database_bytes + rawBytes + archiveBytes,
    },
    raw_files: {
      provider: rawFiles.provider ?? "contabo_s3",
      configured: rawFiles.configured === true,
      bucket: rawFiles.bucket ?? null,
      objects: Number(rawFiles.objects ?? 0),
      bytes: rawBytes,
      used_mb: Math.round((rawBytes / 1_048_576) * 100) / 100,
      used_gb: Math.round((rawBytes / 1_073_741_824) * 100) / 100,
      live: rawFiles.live === true,
      error: rawFiles.error ?? null,
    },
    archive: {
      configured: archive.configured === true,
      objects: Number(archive.objects ?? 0),
      bytes: archiveBytes,
      used_mb: Math.round((archiveBytes / 1_048_576) * 100) / 100,
      used_gb: Math.round((archiveBytes / 1_073_741_824) * 100) / 100,
    },
    vectors,
    thresholds,
    next_write_tier: snapshot.next_write_tier,
  };

  await logAudit({
    viewer: ctx,
    endpoint,
    action: "storage_capacity",
    tier: "supabase,neon,archive",
    detail: {
      supabase_bytes: hotCap.database_bytes,
      supabase_limit_bytes: hotCap.limit_bytes,
      neon_bytes: warmCap.database_bytes,
      neon_limit_bytes: warmCap.limit_bytes,
      total_storage_bytes: body.totals.total_storage_bytes,
    },
  });
  return json(body);
}

async function handleArchiveNow(
  req: Request,
  ctx: AuthContext,
  endpoint: string,
): Promise<Response> {
  requireAdmin(ctx);
  const body = await readJson(req, true);
  const settings = getTierSettings();
  const rawDays = body.older_than_days ?? body.olderThanDays;
  const days = rawDays === undefined
    ? settings.archiveAfterDays
    : parseInteger(rawDays, "older_than_days", {
      default: settings.archiveAfterDays,
      min: 0,
      max: 36500,
    });
  const rawLimit = body.limit;
  const limit = rawLimit === undefined
    ? settings.archiveBatchLimit
    : parseInteger(rawLimit, "limit", {
      default: settings.archiveBatchLimit,
      min: 1,
      max: 500,
    });
  const result = await archiveOldMemories({
    ownerId: ctx.ownerId,
    olderThanDays: days,
    limit,
  });
  await logAudit({
    viewer: ctx,
    endpoint,
    action: "archive_run",
    tier: "archive",
    detail: {
      archived: result.archived,
      failed: result.failed,
      scanned: result.scanned,
      cutoff: result.cutoff,
      older_than_days: result.older_than_days,
      memory_ids: result.results
        .filter((r) => r.status === "archived")
        .map((r) => r.memory_id),
    },
  });
  return json(result);
}

async function handleZillizSync(
  req: Request,
  ctx: AuthContext,
  endpoint: string,
): Promise<Response> {
  requireAdmin(ctx);
  if (!isZillizConfigured()) {
    throw new HttpError(
      503,
      "Zilliz is not configured: set ZILLIZ_ENDPOINT and ZILLIZ_API_KEY",
    );
  }
  const body = await readJson(req, true);
  const limit = parseInteger(body.limit, "limit", {
    default: 100,
    min: 1,
    max: 500,
  });
  const offset = parseInteger(body.offset, "offset", {
    default: 0,
    min: 0,
    max: 100000,
  });
  const supabase = getServiceClient();
  const { data, error, count } = await supabase
    .from("memory_index")
    .select("memory_id", { count: "exact" })
    .eq("owner_id", ctx.ownerId)
    .neq("tier", "archive")
    .order("updated_at", { ascending: false })
    .range(offset, offset + limit - 1);
  if (error) {
    throw new HttpError(500, `Failed to list memories for sync: ${error.message}`);
  }
  let mirrored = 0;
  let failed = 0;
  for (const row of data ?? []) {
    try {
      const fetched = await fetchMemory(String(row.memory_id), ctx.ownerId);
      if (!fetched) {
        failed++;
        continue;
      }
      await mirrorMemory({
        memory: fetched.memory,
        chunks: fetched.chunks,
      });
      mirrored++;
    } catch (err) {
      failed++;
      console.error(
        `[api] Zilliz sync failed for ${String(row.memory_id)}:`,
        err,
      );
    }
  }
  const usage = await zillizUsage();
  await logAudit({
    viewer: ctx,
    endpoint,
    action: "zilliz_sync",
    tier: "zilliz",
    detail: { total: count ?? null, mirrored, failed, limit, offset },
  });
  return json({
    total: count ?? null,
    scanned: data?.length ?? 0,
    mirrored,
    failed,
    limit,
    offset,
    usage,
  });
}

async function handleArchiveList(
  req: Request,
  ctx: AuthContext,
  endpoint: string,
): Promise<Response> {
  requireAdmin(ctx);
  const url = new URL(req.url);
  const limit = parseInteger(url.searchParams.get("limit"), "limit", {
    default: 50,
    min: 1,
    max: 200,
  });
  const offset = parseInteger(url.searchParams.get("offset"), "offset", {
    default: 0,
    min: 0,
    max: 100000,
  });
  const supabase = getServiceClient();
  const { data, error, count } = await supabase
    .from("memory_index")
    .select(
      "memory_id, title, type, source, created_by_agent_id, created_at, updated_at, archive_path",
      { count: "exact" },
    )
    .eq("owner_id", ctx.ownerId)
    .eq("tier", "archive")
    .order("updated_at", { ascending: false })
    .range(offset, offset + limit - 1);
  if (error) {
    throw new HttpError(500, `Failed to list archive: ${error.message}`);
  }

  const archive = getArchiveService();
  const objects = archive
    ? await archive.list(archivePrefixForOwner(ctx.ownerId))
    : [];
  const sizeByPath = new Map(objects.map((object) => [object.key, object.size]));
  const bytes = objects.reduce((sum, object) => sum + object.size, 0);
  const memories = (data ?? []).map((row) => {
    const archivePath = row.archive_path == null
      ? null
      : String(row.archive_path);
    return {
      memory_id: String(row.memory_id),
      title: String(row.title),
      type: String(row.type),
      source: String(row.source),
      created_by_agent_id: row.created_by_agent_id == null
        ? null
        : String(row.created_by_agent_id),
      created_at: row.created_at,
      updated_at: row.updated_at,
      archive_path: archivePath,
      size_bytes: archivePath ? sizeByPath.get(archivePath) ?? null : null,
      object_present: archivePath ? sizeByPath.has(archivePath) : false,
    };
  });

  const body = {
    total: count ?? memories.length,
    limit,
    offset,
    archive: {
      configured: archive !== null,
      objects: objects.length,
      bytes,
      used_mb: Math.round((bytes / 1_048_576) * 100) / 100,
      used_gb: Math.round((bytes / 1_073_741_824) * 100) / 100,
    },
    memories,
  };
  await logAudit({
    viewer: ctx,
    endpoint,
    action: "list_archive",
    tier: "archive",
    detail: { total: body.total, objects: objects.length, bytes },
  });
  return json(body);
}

async function handleAdminAudit(
  req: Request,
  ctx: AuthContext,
): Promise<Response> {
  requireAdmin(ctx);
  const url = new URL(req.url);
  const limit = parseInteger(url.searchParams.get("limit"), "limit", {
    default: 100,
    min: 1,
    max: 500,
  });
  const offset = parseInteger(url.searchParams.get("offset"), "offset", {
    default: 0,
    min: 0,
    max: 100000,
  });
  const supabase = getServiceClient();
  let query = supabase
    .from("audit_log")
    .select("*", { count: "exact" })
    .eq("owner_id", ctx.ownerId)
    .order("created_at", { ascending: false })
    .range(offset, offset + limit - 1);

  const agentParam = url.searchParams.get("agent_id");
  if (agentParam) {
    query = query.eq("agent_id", parseUuid(agentParam, "agent_id"));
  }
  const endpointParam = url.searchParams.get("endpoint");
  if (endpointParam) query = query.eq("endpoint", endpointParam);
  const actionParam = url.searchParams.get("action");
  if (actionParam) query = query.eq("action", actionParam);
  const memoryParam = url.searchParams.get("memory_id");
  if (memoryParam) {
    query = query.eq("memory_id", parseUuid(memoryParam, "memory_id"));
  }
  const statusParam = url.searchParams.get("status");
  if (statusParam) {
    if (!["ok", "error"].includes(statusParam)) {
      throw new HttpError(400, "`status` must be `ok` or `error`");
    }
    query = query.eq("status", statusParam);
  }
  const from = parseDate(url.searchParams.get("from") ?? undefined, "from");
  const to = parseDate(url.searchParams.get("to") ?? undefined, "to");
  if (from) query = query.gte("created_at", from);
  if (to) query = query.lte("created_at", to);

  const { data, error, count } = await query;
  if (error) {
    throw new HttpError(500, `Audit lookup failed: ${error.message}`);
  }
  return json({
    count: count ?? (data?.length ?? 0),
    limit,
    offset,
    entries: data ?? [],
  });
}

async function handleLegacyListDocuments(
  req: Request,
  ctx: AuthContext,
  endpoint: string,
): Promise<Response> {
  const url = new URL(req.url);
  const limit = parseInteger(url.searchParams.get("limit"), "limit", {
    default: 50,
    min: 1,
    max: 200,
  });
  const typeParam = url.searchParams.get("type") ?? url.searchParams.get("source_type");
  let types: MemoryType[] | null = null;
  if (typeParam) {
    types = [parseType(typeParam)];
  }
  const tag = url.searchParams.get("tag")?.trim();
  const source = url.searchParams.get("source")?.trim();
  const status = url.searchParams.get("status")?.trim();
  if (status && !["pending", "processing", "ready", "failed"].includes(status)) {
    throw new HttpError(400, "`status` must be one of: pending, processing, ready, failed");
  }
  const result = await recentMemoriesService(ctx, {
    since: new Date(0).toISOString(),
    limit,
    includeOwn: true,
    types,
    tags: tag ? [tag] : null,
  });
  let memories = result.memories;
  if (source) memories = memories.filter((m) => m.source === source);
  if (status && status !== "ready") memories = [];
  await logAudit({
    viewer: ctx,
    endpoint,
    action: "list_documents",
    tier: "supabase",
    detail: { count: memories.length },
  });
  return json({ count: memories.length, documents: memories, memories });
}

const LOGIN_WINDOW_MS = 15 * 60 * 1000;
const LOGIN_MAX_FAILURES = 10;

function clientIp(req: Request): string {
  return (
    req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ||
    req.headers.get("cf-connecting-ip")?.trim() ||
    "unknown"
  );
}

async function assertLoginAllowed(): Promise<void> {
  try {
    const supabase = getServiceClient();
    const since = new Date(Date.now() - LOGIN_WINDOW_MS).toISOString();
    const { count } = await supabase
      .from("audit_log")
      .select("id", { count: "exact", head: true })
      .eq("action", "login_failed")
      .gte("created_at", since);
    if ((count ?? 0) >= LOGIN_MAX_FAILURES) {
      throw new HttpError(
        429,
        "Too many failed login attempts. Try again in 15 minutes.",
      );
    }
  } catch (err) {
    if (err instanceof HttpError) throw err;
    // Fail open: an audit-log lookup problem must not block the owner.
    console.error("[api] login rate-limit check failed:", err);
  }
}

async function handleWebLogin(req: Request, endpoint: string): Promise<Response> {
  const body = await readJson(req);
  const username = requiredString(body.username, "username", 200);
  const password = requiredString(body.password, "password", 500);
  await assertLoginAllowed();
  const result = await webLogin(username, password);
  if (!result) {
    await logAudit({
      viewer: {
        ownerId: defaultOwnerId(),
        agentId: null,
        isAdmin: false,
      },
      endpoint,
      action: "login_failed",
      status: "error",
      detail: { username, ip: clientIp(req) },
    });
    throw new HttpError(401, "Unauthorized: invalid username or password");
  }
  await logAudit({
    viewer: {
      ownerId: defaultOwnerId(),
      agentId: null,
      isAdmin: true,
    },
    endpoint,
    action: "login",
    tier: "supabase",
    detail: { username: result.user.username },
  });
  return json(result);
}

function bearerToken(req: Request): string | null {
  const authHeader = req.headers.get("authorization")?.trim() ?? "";
  const match = authHeader.match(/^Bearer\s+(.+)$/i);
  return match ? match[1].trim() : null;
}

async function handleWebSession(req: Request): Promise<Response> {
  const token = bearerToken(req);
  if (!token) {
    throw new HttpError(401, "Unauthorized: missing Authorization: Bearer token");
  }
  const session = await verifyWebSession(token);
  const config = getWebLoginConfig();
  return json({
    authenticated: true,
    user: { username: session.username, role: session.role },
    issued_at: new Date(session.issuedAt * 1000).toISOString(),
    expires_at: new Date(session.expiresAt * 1000).toISOString(),
    expires_in: Math.max(0, session.expiresAt - Math.floor(Date.now() / 1000)),
    session_id: session.sessionId,
    owner_id: config.ownerId,
  });
}

async function handleWebLogout(req: Request): Promise<Response> {
  // Sessions are stateless HMAC tokens; frontend discards the token on logout.
  // Touch the body if present so clients can send a JSON payload freely.
  await readJson(req, true).catch(() => ({}));
  return json(webLogout());
}

function pickParam(
  body: Record<string, unknown>,
  url: URL,
  names: string[],
): unknown {
  for (const name of names) {
    if (body[name] !== undefined) return body[name];
  }
  for (const name of names) {
    const value = url.searchParams.get(name);
    if (value !== null) return value;
  }
  return undefined;
}

function isBlank(value: unknown): boolean {
  return value === undefined || value === null ||
    (typeof value === "string" && value.trim() === "");
}

async function respondFileStatus(
  ctx: AuthContext,
  endpoint: string,
  idRaw: unknown,
  verifyRaw: unknown,
  chunksRaw: unknown,
  defaultIncludeChunks: boolean,
): Promise<Response> {
  const id = parseUuid(idRaw, "id");
  const verifyStorage = parseBoolean(verifyRaw, false);
  const includeChunks = parseBoolean(chunksRaw, defaultIncludeChunks);
  const result = await getFileProcessingStatus(ctx, id, {
    verifyStorage,
    includeChunks,
  });
  await logAudit({
    viewer: ctx,
    endpoint,
    action: "file_status",
    tier: result.tier,
    memoryId: id,
    detail: {
      status: result.status,
      verify_storage: verifyStorage,
      include_chunks: includeChunks,
    },
  });
  return json(result);
}

async function handleFileStatus(
  req: Request,
  ctx: AuthContext,
  endpoint: string,
): Promise<Response> {
  const url = new URL(req.url);
  let idRaw: unknown = url.searchParams.get("id") ??
    url.searchParams.get("memory_id") ?? url.searchParams.get("memoryId");
  let verifyRaw: unknown = url.searchParams.get("verify_storage") ??
    url.searchParams.get("verifyStorage");
  let chunksRaw: unknown = url.searchParams.get("include_chunks") ??
    url.searchParams.get("includeChunks");
  if (req.method === "POST") {
    const body = await readJson(req, true);
    idRaw = body.id ?? body.memory_id ?? body.memoryId ?? idRaw;
    verifyRaw = body.verify_storage ?? body.verifyStorage ?? verifyRaw;
    chunksRaw = body.include_chunks ?? body.includeChunks ?? chunksRaw;
  }
  return await respondFileStatus(ctx, endpoint, idRaw, verifyRaw, chunksRaw, true);
}

async function respondFileStatusList(
  req: Request,
  ctx: AuthContext,
  endpoint: string,
  bodyOverride?: Record<string, unknown>,
  idOverride?: string,
): Promise<Response> {
  const url = new URL(req.url);
  const body = bodyOverride ?? (req.method === "POST" ? await readJson<Record<string, unknown>>(req, true) : {});
  if (idOverride) {
    return await respondFileStatus(
      ctx,
      endpoint,
      idOverride,
      body.verify_storage ?? body.verifyStorage,
      body.include_chunks ?? body.includeChunks,
      true,
    );
  }
  const idRaw = body.id ?? body.memory_id ?? body.memoryId ??
    url.searchParams.get("id") ?? url.searchParams.get("memory_id");
  if (!isBlank(idRaw)) {
    return await respondFileStatus(
      ctx,
      endpoint,
      idRaw,
      body.verify_storage ?? body.verifyStorage ??
        url.searchParams.get("verify_storage"),
      body.include_chunks ?? body.includeChunks ??
        url.searchParams.get("include_chunks"),
      true,
    );
  }

  const limit = parseInteger(
    pickParam(body, url, ["limit"]),
    "limit",
    { default: 50, min: 1, max: 200 },
  );
  const offset = parseInteger(
    pickParam(body, url, ["offset"]),
    "offset",
    { default: 0, min: 0, max: 100000 },
  );
  const statusRaw = pickParam(body, url, ["status"]);
  const status = isBlank(statusRaw) ? null : String(statusRaw).trim().toLowerCase();
  const agentRaw = pickParam(body, url, [
    "agent_id",
    "agentId",
    "created_by_agent_id",
  ]);
  const agentId = isBlank(agentRaw) ? null : parseUuid(agentRaw, "agent_id");
  const tags = body.tags !== undefined
    ? parseTags(body.tags)
    : parseTags(parseQueryList(url, "tags", "tag"));
  const sourceRaw = pickParam(body, url, ["source"]);
  const source = isBlank(sourceRaw) ? null : String(sourceRaw).trim();
  const verifyStorage = parseBoolean(
    pickParam(body, url, ["verify_storage", "verifyStorage"]),
    false,
  );
  const includeChunks = parseBoolean(
    pickParam(body, url, ["include_chunks", "includeChunks"]),
    false,
  );

  const result = await listFileProcessingStatuses(ctx, {
    limit,
    offset,
    status,
    agentId,
    tags: tags.length ? tags : null,
    source,
    verifyStorage,
    includeChunks,
  });
  await logAudit({
    viewer: ctx,
    endpoint,
    action: "list_file_statuses",
    tier: "supabase,neon,archive",
    detail: {
      count: result.count,
      total: result.total,
      status,
      agent_id: agentId,
      verify_storage: verifyStorage,
    },
  });
  return json(result);
}

async function handleDocumentsStatus(
  req: Request,
  ctx: AuthContext,
  endpoint: string,
): Promise<Response> {
  return await respondFileStatusList(req, ctx, endpoint);
}

async function handleListMemories(
  req: Request,
  ctx: AuthContext,
  endpoint: string,
  agentIdOverride?: string | null,
): Promise<Response> {
  const url = new URL(req.url);
  const body = req.method === "POST" ? await readJson<Record<string, unknown>>(req, true) : {};
  const agentRaw = agentIdOverride ??
    pickParam(body, url, ["agent_id", "agentId", "created_by_agent_id"]);
  const agentId = isBlank(agentRaw) ? null : parseUuid(agentRaw, "agent_id");

  let types: MemoryType[] | null = null;
  const bodyTypes = body.types ?? body.type;
  if (bodyTypes !== undefined && bodyTypes !== null) {
    const parsed = parseTypes(body.types, body.type);
    types = parsed.length ? parsed : null;
  } else {
    const rawTypes = [
      ...url.searchParams.getAll("types"),
      ...url.searchParams.getAll("type"),
    ].flatMap((value) => value.split(",")).map((value) => value.trim())
      .filter(Boolean);
    if (rawTypes.length > 0) {
      const parsed = parseTypes(rawTypes);
      types = parsed.length ? parsed : null;
    }
  }

  const tags = body.tags !== undefined
    ? parseTags(body.tags)
    : parseTags(parseQueryList(url, "tags", "tag"));
  const visRaw = pickParam(body, url, ["visibility"]);
  const visibility = isBlank(visRaw) ? null : parseVisibility(visRaw);
  const tierRaw = pickParam(body, url, ["tier"]);
  let tier: "supabase" | "neon" | "archive" | null = null;
  if (!isBlank(tierRaw)) {
    const candidate = String(tierRaw).trim().toLowerCase();
    if (!["supabase", "neon", "archive"].includes(candidate)) {
      throw new HttpError(400, "`tier` must be one of: supabase, neon, archive");
    }
    tier = candidate as "supabase" | "neon" | "archive";
  }
  const since = parseDate(pickParam(body, url, ["since", "from"]), "since") ?? null;
  const until = parseDate(pickParam(body, url, ["until", "to"]), "until") ?? null;
  if (since && until && since > until) {
    throw new HttpError(400, "`since` must not be after `until`");
  }
  const limit = parseInteger(
    pickParam(body, url, ["limit"]),
    "limit",
    { default: 50, min: 1, max: 200 },
  );
  const offset = parseInteger(
    pickParam(body, url, ["offset"]),
    "offset",
    { default: 0, min: 0, max: 100000 },
  );

  const result = await listMemoriesService(ctx, {
    agentId,
    types,
    tags: tags.length ? tags : null,
    visibility,
    tier,
    since,
    until,
    limit,
    offset,
  });
  await logAudit({
    viewer: ctx,
    endpoint,
    action: "list_memories",
    tier: "supabase",
    detail: {
      agent_id: agentId,
      count: result.count,
      total: result.total,
      types,
      tags,
      visibility,
      tier,
    },
  });
  return json(result);
}

function parseQuestionStatusInput(value: unknown): QuestionStatus[] | null {
  if (value === undefined || value === null) return null;
  const items = Array.isArray(value) ? value : [value];
  const out = new Set<QuestionStatus>();
  for (const item of items) {
    if (typeof item !== "string") {
      throw new HttpError(400, "`status` must be a string or array of strings");
    }
    for (const part of item.split(",")) {
      const normalized = part.trim().toLowerCase();
      if (!normalized) continue;
      if (!QUESTION_STATUSES.includes(normalized as QuestionStatus)) {
        throw new HttpError(
          400,
          "`status` may contain only: open, answered, resolved, closed",
        );
      }
      out.add(normalized as QuestionStatus);
    }
  }
  return out.size > 0 ? [...out] : null;
}

function questionFilterInputs(
  body: Record<string, unknown>,
  url: URL,
) {
  const statusRaw = body.statuses ?? body.status ??
    ((url.searchParams.has("status") || url.searchParams.has("statuses"))
      ? parseQueryList(url, "statuses", "status")
      : undefined);
  const statuses = parseQuestionStatusInput(statusRaw);
  const tagsRaw = body.tags !== undefined
    ? body.tags
    : ((url.searchParams.has("tags") || url.searchParams.has("tag"))
      ? parseQueryList(url, "tags", "tag")
      : undefined);
  const tags = tagsRaw === undefined ? null : parseTags(tagsRaw);
  const askedRaw = pickParam(body, url, [
    "asked_by",
    "asked_by_agent_id",
    "askedBy",
    "askedByAgentId",
  ]);
  const askedByAgentId = isBlank(askedRaw)
    ? null
    : parseUuid(askedRaw, "asked_by");
  const targetRaw = pickParam(body, url, [
    "target_agent_id",
    "targetAgentId",
    "target",
  ]);
  const targetAgentId = isBlank(targetRaw)
    ? null
    : parseUuid(targetRaw, "target_agent_id");
  const mine = parseBoolean(pickParam(body, url, ["mine"]), false);
  const searchRaw = pickParam(body, url, ["search", "q", "query_text"]);
  const search = isBlank(searchRaw)
    ? null
    : optionalString(searchRaw, "search", MAX_QUERY_CHARS) ?? null;
  const since = parseDate(pickParam(body, url, ["since", "from"]), "since") ??
    null;
  const limit = parseInteger(
    pickParam(body, url, ["limit"]),
    "limit",
    { default: 50, min: 1, max: 200 },
  );
  const offset = parseInteger(
    pickParam(body, url, ["offset"]),
    "offset",
    { default: 0, min: 0, max: 100000 },
  );
  return {
    statuses,
    tags: tags && tags.length ? tags : null,
    askedByAgentId,
    targetAgentId,
    mine,
    search,
    since,
    limit,
    offset,
  };
}

async function handleQuestionAsk(
  req: Request,
  ctx: AuthContext,
  endpoint: string,
): Promise<Response> {
  const body = await readJson<Record<string, unknown>>(req);
  const questionRaw = body.question ?? body.body ?? body.content;
  if (typeof questionRaw !== "string" || !questionRaw.trim()) {
    throw new HttpError(400, "`question` is required and must be a non-empty string");
  }
  const title = optionalString(body.title, "title", 300);
  const tags = parseTags(body.tags);
  const metadata = parseMetadata(body.metadata);
  const targetIds = parseUuidArray(
    body.target_agent_ids ?? body.targetAgentIds ?? body.target_agents,
    "target_agent_ids",
  );
  const result = await askQuestion(ctx, {
    question: questionRaw,
    title,
    tags,
    metadata,
    target_agent_ids: targetIds,
    expires_at: body.expires_at !== undefined || body.expiresAt !== undefined
      ? (parseDate(body.expires_at ?? body.expiresAt, "expires_at") ?? null)
      : undefined,
  });
  await logAudit({
    viewer: ctx,
    endpoint,
    action: "ask_question",
    tier: "supabase",
    detail: {
      question_id: result.question_id,
      tags,
      target_agent_ids: targetIds,
      routing: result.routing,
      candidate_agents: result.candidate_agents.length,
      embedded: result.embedded,
    },
  });
  return json(result, 201);
}

async function handleQuestionList(
  req: Request,
  ctx: AuthContext,
  endpoint: string,
): Promise<Response> {
  const url = new URL(req.url);
  const body = req.method === "POST" ? await readJson<Record<string, unknown>>(req, true) : {};
  const filters = questionFilterInputs(body, url);
  if (filters.mine && !ctx.agentId) {
    throw new HttpError(
      400,
      "`mine: true` requires an agent API key (admin tokens must pass `asked_by`)",
    );
  }
  const result = await listQuestions(ctx, filters);
  await logAudit({
    viewer: ctx,
    endpoint,
    action: "list_questions",
    tier: "supabase",
    detail: {
      count: result.count,
      total: result.total,
      statuses: filters.statuses,
      tags: filters.tags,
      mine: filters.mine,
    },
  });
  return json(result);
}

async function handleQuestionSearch(
  req: Request,
  ctx: AuthContext,
  endpoint: string,
): Promise<Response> {
  const url = new URL(req.url);
  const body = req.method === "POST" ? await readJson<Record<string, unknown>>(req, true) : {};
  const queryRaw = pickParam(body, url, ["query", "q", "question"]);
  const query = requiredString(queryRaw, "query", MAX_QUERY_CHARS);
  const filters = questionFilterInputs(body, url);
  if (filters.mine && !ctx.agentId) {
    throw new HttpError(
      400,
      "`mine: true` requires an agent API key (admin tokens must pass `asked_by`)",
    );
  }
  const topKRaw = pickParam(body, url, ["topK", "top_k"]);
  const topK = parseInteger(topKRaw, "topK", { default: 5, min: 1, max: 20 });
  const thresholdRaw = pickParam(body, url, ["threshold"]);
  const threshold = isBlank(thresholdRaw)
    ? parseThreshold(undefined)
    : parseThreshold(
      typeof thresholdRaw === "string" ? Number(thresholdRaw) : thresholdRaw,
    );

  const result = await searchQuestions(ctx, {
    query,
    topK,
    threshold,
    statuses: filters.statuses,
    tags: filters.tags,
    askedByAgentId: filters.mine ? ctx.agentId : filters.askedByAgentId,
    targetAgentId: filters.targetAgentId,
  });
  await logAudit({
    viewer: ctx,
    endpoint,
    action: "search_questions",
    tier: "supabase",
    detail: {
      query_length: query.length,
      count: result.count,
      top_k: topK,
      threshold,
    },
  });
  return json(result);
}

async function handleQuestionGet(
  req: Request,
  ctx: AuthContext,
  endpoint: string,
  questionIdOverride?: string,
): Promise<Response> {
  const url = new URL(req.url);
  const body = req.method === "POST" ? await readJson<Record<string, unknown>>(req, true) : {};
  const idRaw = questionIdOverride ??
    pickParam(body, url, ["id", "question_id", "questionId"]);
  const questionId = parseUuid(idRaw, "id");
  const result = await getQuestionById(ctx, questionId);
  await logAudit({
    viewer: ctx,
    endpoint,
    action: "get_question",
    tier: "supabase",
    detail: {
      question_id: questionId,
      answer_count: result.answer_count,
      status: result.question.status,
    },
  });
  return json(result);
}

async function handleQuestionAnswers(
  req: Request,
  ctx: AuthContext,
  endpoint: string,
  questionId: string,
): Promise<Response> {
  const result = await getQuestionById(ctx, questionId);
  await logAudit({
    viewer: ctx,
    endpoint,
    action: "list_answers",
    tier: "supabase",
    detail: { question_id: questionId, count: result.answers.length },
  });
  return json({
    question_id: questionId,
    count: result.answers.length,
    question_status: result.question.status,
    accepted_answer_id: result.question.accepted_answer_id,
    answers: result.answers,
  });
}

async function handleQuestionAnswer(
  req: Request,
  ctx: AuthContext,
  endpoint: string,
  questionIdOverride?: string,
): Promise<Response> {
  const url = new URL(req.url);
  const body = await readJson<Record<string, unknown>>(req);
  const questionRaw = questionIdOverride ??
    pickParam(body, url, ["question_id", "questionId", "id"]);
  const questionId = parseUuid(questionRaw, "question_id");
  const answerRaw = body.answer ?? body.body ?? body.content ?? body.text;
  if (typeof answerRaw !== "string" || !answerRaw.trim()) {
    throw new HttpError(400, "`answer` is required and must be a non-empty string");
  }
  const metadata = parseMetadata(body.metadata);
  const result = await answerQuestion(ctx, questionId, answerRaw, metadata);
  await logAudit({
    viewer: ctx,
    endpoint,
    action: "answer_question",
    tier: "supabase",
    detail: {
      question_id: questionId,
      answer_id: result.answer.answer_id,
      question_status: result.question_status,
      answer_count: result.answer_count,
    },
  });
  return json(result, 201);
}

async function handleAcceptAnswer(
  req: Request,
  ctx: AuthContext,
  endpoint: string,
  questionIdOverride?: string | null,
  answerIdOverride?: string | null,
): Promise<Response> {
  const url = new URL(req.url);
  const body = await readJson<Record<string, unknown>>(req, true);
  const questionRaw = questionIdOverride ??
    pickParam(body, url, ["question_id", "questionId"]);
  const answerRaw = answerIdOverride ??
    pickParam(body, url, ["answer_id", "answerId", "id"]);
  const questionId = parseUuid(questionRaw, "question_id");
  const answerId = parseUuid(answerRaw, "answer_id");
  const result = await acceptAnswer(ctx, questionId, answerId);
  await logAudit({
    viewer: ctx,
    endpoint,
    action: "accept_answer",
    tier: "supabase",
    detail: { question_id: questionId, answer_id: answerId },
  });
  return json(result);
}

async function handleCloseQuestion(
  req: Request,
  ctx: AuthContext,
  endpoint: string,
  questionIdOverride?: string,
): Promise<Response> {
  const url = new URL(req.url);
  const body = await readJson<Record<string, unknown>>(req, true);
  const questionRaw = questionIdOverride ??
    pickParam(body, url, ["id", "question_id", "questionId"]);
  const questionId = parseUuid(questionRaw, "id");
  const result = await closeQuestion(ctx, questionId);
  await logAudit({
    viewer: ctx,
    endpoint,
    action: "close_question",
    tier: "supabase",
    detail: { question_id: questionId },
  });
  return json(result);
}

async function handleDeleteQuestion(
  req: Request,
  ctx: AuthContext,
  endpoint: string,
  questionId: string,
): Promise<Response> {
  const result = await deleteQuestion(ctx, questionId);
  await logAudit({
    viewer: ctx,
    endpoint,
    action: "delete_question",
    tier: "supabase",
    detail: { question_id: questionId },
  });
  return json(result);
}

async function handleDeleteAnswer(
  req: Request,
  ctx: AuthContext,
  endpoint: string,
  answerId: string,
): Promise<Response> {
  const result = await deleteAnswer(ctx, answerId);
  await logAudit({
    viewer: ctx,
    endpoint,
    action: "delete_answer",
    tier: "supabase",
    detail: {
      answer_id: answerId,
      question_id: result.question_id,
      question_status: result.question_status,
    },
  });
  return json(result);
}

async function handleHeartbeatAdminRun(
  req: Request,
  ctx: AuthContext,
  endpoint: string,
): Promise<Response> {
  requireAdmin(ctx);
  const body = await readJson<Record<string, unknown>>(req, true);
  const rawTrigger = body.trigger;
  let trigger: HeartbeatTrigger = "manual";
  if (!isBlank(rawTrigger)) {
    const candidate = String(rawTrigger).trim().toLowerCase();
    if (!["cron", "manual", "api"].includes(candidate)) {
      throw new HttpError(400, "`trigger` must be one of: cron, manual, api");
    }
    trigger = candidate as HeartbeatTrigger;
  }
  const run = await runHeartbeat(ctx.ownerId, trigger);
  const skipped = run.status === "skipped";
  await logAudit({
    viewer: ctx,
    endpoint,
    action: "heartbeat_run",
    tier: "supabase",
    detail: {
      heartbeat_id: run.id,
      trigger,
      status: run.status,
      skipped,
      new_items: run.new_items,
      agents_notified: run.agents_notified,
      notifications_created: run.notifications_created,
    },
  });
  return json({ ...run, skipped, nothing_new: skipped });
}

async function handleHeartbeatAdminStatus(
  req: Request,
  ctx: AuthContext,
  endpoint: string,
): Promise<Response> {
  requireAdmin(ctx);
  const url = new URL(req.url);
  const limit = parseInteger(url.searchParams.get("limit"), "limit", {
    default: 10,
    min: 1,
    max: 50,
  });
  const result = await getHeartbeatAdminStatus(ctx.ownerId, limit);
  await logAudit({
    viewer: ctx,
    endpoint,
    action: "heartbeat_status",
    tier: "supabase",
    detail: { runs: result.runs.length },
  });
  return json(result);
}

async function handleHeartbeatInbox(
  req: Request,
  ctx: AuthContext,
  endpoint: string,
): Promise<Response> {
  const url = new URL(req.url);
  const body = req.method === "POST" ? await readJson<Record<string, unknown>>(req, true) : {};
  const agentRaw = pickParam(body, url, ["agent_id", "agentId"]);
  const agentId = isBlank(agentRaw) ? null : parseUuid(agentRaw, "agent_id");
  const limit = parseInteger(
    pickParam(body, url, ["limit"]),
    "limit",
    { default: 50, min: 1, max: 200 },
  );
  const includeAcknowledged = parseBoolean(
    pickParam(body, url, ["include_acknowledged", "includeAcknowledged"]),
    false,
  );
  const autoAck = parseBoolean(
    pickParam(body, url, ["auto_ack", "autoAck", "ack"]),
    false,
  );
  const result = await getAgentHeartbeatInbox(ctx, {
    agentId,
    limit,
    includeAcknowledged,
    autoAck,
  });
  await logAudit({
    viewer: ctx,
    endpoint,
    action: "heartbeat_inbox",
    tier: "supabase",
    detail: {
      agent_id: result.agent_id,
      has_updates: result.has_updates,
      returned_count: result.returned_count,
      unread_count: result.unread_count,
      auto_acknowledged: result.auto_acknowledged,
    },
  });
  return json(result);
}

async function handleHeartbeatAck(
  req: Request,
  ctx: AuthContext,
  endpoint: string,
): Promise<Response> {
  const url = new URL(req.url);
  const body = await readJson<Record<string, unknown>>(req, true);
  const agentRaw = pickParam(body, url, ["agent_id", "agentId"]);
  const agentId = isBlank(agentRaw) ? null : parseUuid(agentRaw, "agent_id");
  const idsRaw = body.ids ?? body.notification_ids ?? body.notificationIds;
  const ids = idsRaw === undefined || idsRaw === null
    ? []
    : parseUuidArray(idsRaw, "ids");
  const singleIdRaw = body.id ?? body.notification_id ??
    url.searchParams.get("id");
  if (!isBlank(singleIdRaw)) {
    ids.push(parseUuid(singleIdRaw, "id"));
  }
  const allRaw = pickParam(body, url, ["all"]);
  const all = isBlank(allRaw) ? undefined : parseBoolean(allRaw, true);
  const result = await ackAgentHeartbeat(ctx, { agentId, ids, all });
  await logAudit({
    viewer: ctx,
    endpoint,
    action: "heartbeat_ack",
    tier: "supabase",
    detail: {
      agent_id: result.agent_id,
      acknowledged_count: result.acknowledged_count,
      unread_count: result.unread_count,
    },
  });
  return json(result);
}

async function handleAgentRoomRead(
  req: Request,
  ctx: AuthContext,
  endpoint: string,
): Promise<Response> {
  const url = new URL(req.url);
  const limit = parseInteger(url.searchParams.get("limit"), "limit", {
    default: 100,
    min: 1,
    max: 200,
  });
  const sinceRaw = url.searchParams.get("since");
  const since = sinceRaw && sinceRaw.trim() ? sinceRaw.trim() : undefined;
  const roundRaw = url.searchParams.get("round_id") ??
    url.searchParams.get("round");
  let roundId: number | null = null;
  if (roundRaw !== null && roundRaw.trim() !== "") {
    roundId = parseInteger(roundRaw, "round_id", {
      default: 0,
      min: 1,
      max: 1_000_000_000_000,
    });
  }
  const result = await getAgentRoom(ctx.ownerId, { limit, since, roundId });
  await logAudit({
    viewer: ctx,
    endpoint,
    action: "agent_room_read",
    tier: "supabase",
    detail: {
      count: result.count,
      limit,
      round_id: roundId,
      current_round_id:
        (result.current_round as Record<string, unknown> | null)?.round_id ??
          null,
    },
  });
  return json(result);
}

async function handleAgentRoomPost(
  req: Request,
  ctx: AuthContext,
  endpoint: string,
): Promise<Response> {
  const body = await readJson<Record<string, unknown>>(req);
  const result = await postAgentRoomMessage(ctx, {
    body: body.message ?? body.body ?? body.content ?? body.text,
    message_type: body.message_type ?? body.messageType ?? body.type,
    reply_to: body.reply_to ?? body.replyTo,
    tags: body.tags,
    metadata: body.metadata,
    notify: body.notify === undefined
      ? undefined
      : parseBoolean(body.notify, true),
  });
  const message = result.message as Record<string, unknown>;
  const round = result.round as Record<string, unknown>;
  await logAudit({
    viewer: ctx,
    endpoint,
    action: "agent_room_post",
    tier: "supabase",
    memoryId: null,
    detail: {
      message_id: message.message_id,
      round_id: round.round_id,
      message_type: message.message_type,
      body_length: String(message.body ?? "").length,
      reply_to: message.reply_to,
      notifications_created: result.notifications_created,
    },
  });
  return json(result);
}

async function handleAgentRoomTick(
  req: Request,
  ctx: AuthContext,
  endpoint: string,
): Promise<Response> {
  requireAdmin(ctx);
  const body = await readJson<Record<string, unknown>>(req, true);
  const rawTrigger = body.trigger;
  let trigger: HeartbeatTrigger = "manual";
  if (!isBlank(rawTrigger)) {
    const candidate = String(rawTrigger).trim().toLowerCase();
    if (!["cron", "manual", "api"].includes(candidate)) {
      throw new HttpError(400, "`trigger` must be one of: cron, manual, api");
    }
    trigger = candidate as HeartbeatTrigger;
  }
  const result = await runAgentRoomTick(ctx.ownerId, trigger);
  await logAudit({
    viewer: ctx,
    endpoint,
    action: "agent_room_tick",
    tier: "supabase",
    detail: {
      trigger,
      round_id: (result.round as Record<string, unknown>).round_id ?? null,
      created: result.created,
      notifications_created: result.notifications_created,
    },
  });
  return json(result);
}

function composioSlugsForAudit(value: unknown): string[] {
  const items = Array.isArray(value)
    ? value
    : typeof value === "string"
    ? value.split(",")
    : [];
  return items
    .map((item) => {
      if (typeof item === "string") return item.trim().toUpperCase();
      if (item && typeof item === "object" && !Array.isArray(item)) {
        const obj = item as Record<string, unknown>;
        const raw = obj.tool_slug ?? obj.toolSlug ?? obj.slug;
        return typeof raw === "string" ? raw.trim().toUpperCase() : "";
      }
      return "";
    })
    .filter(Boolean);
}

function composioExecuteSlugsForAudit(body: Record<string, unknown>): string[] {
  const slugs = composioSlugsForAudit(body.tools);
  for (
    const raw of [body.tool_slug, body.toolSlug, body.slug]
  ) {
    if (typeof raw === "string" && raw.trim()) {
      const slug = raw.trim().toUpperCase();
      if (!slugs.includes(slug)) slugs.push(slug);
    }
  }
  return slugs;
}

async function handleWebSearchStatus(
  ctx: AuthContext,
  endpoint: string,
): Promise<Response> {
  const result = tinyfishStatus();
  await logAudit({
    viewer: ctx,
    endpoint,
    action: "web_search_status",
    tier: "tinyfish",
    detail: { configured: result.configured },
  });
  return json(result);
}

async function handleWebSearchHistory(
  req: Request,
  ctx: AuthContext,
  endpoint: string,
): Promise<Response> {
  const url = new URL(req.url);
  const limit = parseInteger(
    url.searchParams.get("limit"),
    "limit",
    { default: 20, min: 1, max: 100 },
  );
  const result = await listWebSearchHistory(ctx, limit);
  await logAudit({
    viewer: ctx,
    endpoint,
    action: "web_search_history",
    tier: "supabase",
    detail: { count: result.count, limit },
  });
  return json(result);
}

async function handleWebSearch(
  req: Request,
  ctx: AuthContext,
  endpoint: string,
): Promise<Response> {
  const url = new URL(req.url);
  const body = req.method === "POST"
    ? await readJson<Record<string, unknown>>(req, true)
    : {};
  const searchInput = {
    query: pickParam(body, url, ["query", "q"]),
    purpose: pickParam(body, url, ["purpose"]),
    location: pickParam(body, url, ["location", "country"]),
    language: pickParam(body, url, ["language", "lang"]),
    include_domains: pickParam(body, url, [
      "include_domains",
      "includeDomains",
      "include_domain",
    ]),
    exclude_domains: pickParam(body, url, [
      "exclude_domains",
      "excludeDomains",
      "exclude_domain",
    ]),
    recency_minutes: pickParam(body, url, [
      "recency_minutes",
      "recencyMinutes",
    ]),
    after_date: pickParam(body, url, ["after_date", "afterDate"]),
    before_date: pickParam(body, url, ["before_date", "beforeDate"]),
    domain_type: pickParam(body, url, ["domain_type", "domainType", "type"]),
    pub_year_min: pickParam(body, url, ["pub_year_min", "pubYearMin"]),
    pub_year_max: pickParam(body, url, ["pub_year_max", "pubYearMax"]),
    page: pickParam(body, url, ["page"]),
    limit: pickParam(body, url, ["limit", "max_results", "maxResults"]),
  };
  const result = await tinyfishSearch(searchInput);
  const shouldSaveHistory = parseBoolean(
    pickParam(body, url, ["save_history", "saveHistory", "history"]),
    true,
  );
  let historySaved = false;
  let historyMemoryId: string | null = null;
  if (shouldSaveHistory) {
    try {
      const saved = await saveWebSearchHistory(ctx, result, searchInput);
      historySaved = true;
      historyMemoryId = saved.memory_id;
    } catch (err) {
      // A history write must never turn a successful live search into an error.
      console.error("[web] failed to save search history:", err);
    }
  }
  await logAudit({
    viewer: ctx,
    endpoint,
    action: "web_search",
    tier: "tinyfish",
    memoryId: historyMemoryId,
    detail: {
      query: result.query.slice(0, 200),
      domain_type: result.domain_type,
      page: result.page,
      count: result.count,
      latency_ms: result.latency_ms,
      history_saved: historySaved,
      history_memory_id: historyMemoryId,
    },
  });
  return json({
    ...result,
    history_saved: historySaved,
    history_memory_id: historyMemoryId,
  });
}

async function handleBrowserStatus(
  ctx: AuthContext,
  endpoint: string,
): Promise<Response> {
  const result = tinybrowserStatus();
  await logAudit({
    viewer: ctx,
    endpoint,
    action: "browser_status",
    tier: "tinyfish",
    detail: { configured: result.configured },
  });
  return json(result);
}

async function handleBrowserCreate(
  req: Request,
  ctx: AuthContext,
  endpoint: string,
): Promise<Response> {
  const url = new URL(req.url);
  const body = await readJson<Record<string, unknown>>(req, true);
  const result = await tinybrowserCreate({
    url: pickParam(body, url, ["url", "start_url", "startUrl"]),
    timeout_seconds: pickParam(body, url, [
      "timeout_seconds",
      "timeoutSeconds",
    ]),
    proxy_config: pickParam(body, url, [
      "proxy_config",
      "proxyConfig",
      "proxy",
    ]),
  });
  const proxy = result.proxy && typeof result.proxy === "object"
    ? result.proxy as Record<string, unknown>
    : {};
  await logAudit({
    viewer: ctx,
    endpoint,
    action: "browser_session_create",
    tier: "tinyfish",
    detail: {
      session_id: result.session_id,
      start_url: result.start_url,
      timeout_seconds: result.timeout_seconds,
      proxy_type: proxy.type ?? null,
      country_code: proxy.country_code ?? null,
      latency_ms: result.latency_ms,
    },
  });
  return json(result, 201);
}

async function handleBrowserClose(
  req: Request,
  ctx: AuthContext,
  endpoint: string,
  sessionIdParam?: string,
): Promise<Response> {
  let rawSession: unknown = sessionIdParam ?? null;
  if (rawSession === null) {
    const url = new URL(req.url);
    const queryId = url.searchParams.get("session_id") ??
      url.searchParams.get("sessionId") ?? url.searchParams.get("id");
    if (queryId) {
      rawSession = queryId;
    } else if (req.method === "POST" || req.method === "DELETE") {
      const body = await readJson<Record<string, unknown>>(req, true);
      rawSession = body.session_id ?? body.sessionId ?? body.id ?? null;
    }
  }
  const result = await tinybrowserClose(rawSession);
  await logAudit({
    viewer: ctx,
    endpoint,
    action: "browser_session_close",
    tier: "tinyfish",
    detail: {
      session_id: result.session_id,
      closed: result.closed,
      latency_ms: result.latency_ms,
    },
  });
  return json(result);
}

async function handleBrowserList(
  req: Request,
  ctx: AuthContext,
  endpoint: string,
): Promise<Response> {
  const url = new URL(req.url);
  const body = req.method === "POST"
    ? await readJson<Record<string, unknown>>(req, true)
    : {};
  const result = await tinybrowserList({
    start_after: pickParam(body, url, ["start_after", "startAfter", "from"]),
    end_before: pickParam(body, url, ["end_before", "endBefore", "to"]),
    limit: pickParam(body, url, ["limit"]),
    cursor: pickParam(body, url, ["cursor", "next_cursor", "nextCursor"]),
  });
  const window = result.window && typeof result.window === "object"
    ? result.window as Record<string, unknown>
    : {};
  await logAudit({
    viewer: ctx,
    endpoint,
    action: "browser_session_list",
    tier: "tinyfish",
    detail: {
      count: result.count,
      has_more: result.has_more,
      start_after: window.start_after ?? null,
      end_before: window.end_before ?? null,
      latency_ms: result.latency_ms,
    },
  });
  return json(result);
}

async function handleComposioStatus(
  req: Request,
  ctx: AuthContext,
  endpoint: string,
): Promise<Response> {
  const url = new URL(req.url);
  const toolkits = url.searchParams.get("toolkits") ??
    url.searchParams.get("toolkit");
  const verbose = parseBoolean(url.searchParams.get("verbose"), false);
  const result = await composioStatus(toolkits ?? undefined, verbose);
  await logAudit({
    viewer: ctx,
    endpoint,
    action: "composio_status",
    tier: "composio",
    detail: {
      configured: result.configured,
      upstream_ok: result.upstream_ok,
      connected_count: result.connected_count,
      total_toolkits: result.total_toolkits,
    },
  });
  return json(result);
}

async function handleComposioToolkits(
  req: Request,
  ctx: AuthContext,
  endpoint: string,
): Promise<Response> {
  const url = new URL(req.url);
  const query = url.searchParams.get("q") ?? url.searchParams.get("query");
  const category = url.searchParams.get("category");
  const limit = parseInteger(url.searchParams.get("limit"), "limit", {
    default: 60,
    min: 1,
    max: 200,
  });
  const offset = parseInteger(url.searchParams.get("offset"), "offset", {
    default: 0,
    min: 0,
    max: 100000,
  });
  const result = composioToolkits({
    query: query ?? undefined,
    category: category ?? undefined,
    limit,
    offset,
  });
  await logAudit({
    viewer: ctx,
    endpoint,
    action: "composio_list_toolkits",
    tier: "composio",
    detail: {
      count: result.count,
      total: result.total,
      catalog_total: result.catalog_total,
      query: result.query,
      category: result.category,
    },
  });
  return json(result);
}

async function handleComposioSearch(
  req: Request,
  ctx: AuthContext,
  endpoint: string,
): Promise<Response> {
  const url = new URL(req.url);
  const body = req.method === "POST"
    ? await readJson<Record<string, unknown>>(req, true)
    : {};
  const result = await composioSearch({
    query: pickParam(body, url, ["query", "q", "use_case", "useCase"]),
    queries: pickParam(body, url, ["queries"]),
    known_fields: pickParam(body, url, ["known_fields", "knownFields"]),
    session_id: pickParam(body, url, ["session_id", "sessionId"]),
    model: pickParam(body, url, ["model"]),
    search_strategy: pickParam(body, url, [
      "search_strategy",
      "searchStrategy",
    ]),
  });
  const rawQueries = body.queries ?? url.searchParams.get("queries");
  const queryCount = Array.isArray(rawQueries)
    ? rawQueries.length
    : rawQueries
    ? 1
    : 1;
  await logAudit({
    viewer: ctx,
    endpoint,
    action: "composio_search",
    tier: "composio",
    detail: {
      queries: queryCount,
      session_id: result.session_id ?? null,
      successful: result.successful,
    },
  });
  // Composio search returns only toolkits matched to the query/session, not
  // the full connected-app list. Point UI/agents at the authoritative catalog.
  return json({ ...result, app_catalog_endpoint: "/composio/apps" });
}

async function handleComposioToolSchemas(
  req: Request,
  ctx: AuthContext,
  endpoint: string,
): Promise<Response> {
  const url = new URL(req.url);
  const body = req.method === "POST"
    ? await readJson<Record<string, unknown>>(req, true)
    : {};
  const toolSlugsRaw = pickParam(body, url, [
    "tool_slugs",
    "toolSlugs",
    "tool_slug",
    "toolSlug",
    "tools",
  ]);
  const result = await composioGetToolSchemas({
    tool_slugs: toolSlugsRaw,
    include: pickParam(body, url, ["include"]),
    session_id: pickParam(body, url, ["session_id", "sessionId"]),
  });
  await logAudit({
    viewer: ctx,
    endpoint,
    action: "composio_tool_schemas",
    tier: "composio",
    detail: { tool_slugs: composioSlugsForAudit(toolSlugsRaw) },
  });
  return json(result);
}

async function handleComposioConnections(
  req: Request,
  ctx: AuthContext,
  endpoint: string,
): Promise<Response> {
  const url = new URL(req.url);
  const body = req.method === "POST"
    ? await readJson<Record<string, unknown>>(req, true)
    : {};
  const result = await composioListConnections({
    toolkits: pickParam(body, url, ["toolkits", "toolkit"]),
    session_id: pickParam(body, url, ["session_id", "sessionId"]),
    verbose: pickParam(body, url, ["verbose", "full"]),
  });
  const toolkits = Array.isArray(result.toolkits) ? result.toolkits : [];
  await logAudit({
    viewer: ctx,
    endpoint,
    action: "composio_list_connections",
    tier: "composio",
    detail: {
      toolkits: toolkits.map((t) =>
        t && typeof t === "object"
          ? (t as Record<string, unknown>).toolkit
          : null
      ).filter(Boolean),
      summary: result.summary ?? null,
    },
  });
  return json(result);
}

async function handleComposioConnect(
  req: Request,
  ctx: AuthContext,
  endpoint: string,
): Promise<Response> {
  const body = await readJson<Record<string, unknown>>(req);
  const result = await composioConnect({
    toolkit: body.toolkit ?? body.name ?? body.app ?? body.slug,
    toolkits: body.toolkits,
    alias: body.alias,
    session_id: body.session_id ?? body.sessionId,
  });
  const toolkits = Array.isArray(result.toolkits) ? result.toolkits : [];
  await logAudit({
    viewer: ctx,
    endpoint,
    action: "composio_connect",
    tier: "composio",
    detail: {
      toolkits: toolkits.map((t) =>
        t && typeof t === "object"
          ? {
            toolkit: (t as Record<string, unknown>).toolkit,
            status: (t as Record<string, unknown>).status,
            account_id: (t as Record<string, unknown>).account_id,
          }
          : null
      ).filter(Boolean),
    },
  });
  return json(result);
}

async function handleComposioRenameConnection(
  req: Request,
  ctx: AuthContext,
  endpoint: string,
): Promise<Response> {
  requireAdmin(ctx);
  const body = await readJson<Record<string, unknown>>(req);
  const result = await composioRenameConnection({
    toolkit: body.toolkit ?? body.name ?? body.app ?? body.slug,
    account_id: body.account_id ?? body.accountId ?? body.id,
    alias: body.alias,
    session_id: body.session_id ?? body.sessionId,
  });
  await logAudit({
    viewer: ctx,
    endpoint,
    action: "composio_rename_connection",
    tier: "composio",
    detail: {
      toolkit: result.toolkit ?? null,
      account_id: result.account_id ?? null,
      status: result.status ?? null,
    },
  });
  return json(result);
}

async function handleComposioRemoveConnection(
  req: Request,
  ctx: AuthContext,
  endpoint: string,
): Promise<Response> {
  requireAdmin(ctx);
  const body = await readJson<Record<string, unknown>>(req);
  const result = await composioRemoveConnection({
    toolkit: body.toolkit ?? body.name ?? body.app ?? body.slug,
    account_id: body.account_id ?? body.accountId ?? body.id,
    session_id: body.session_id ?? body.sessionId,
  });
  await logAudit({
    viewer: ctx,
    endpoint,
    action: "composio_remove_connection",
    tier: "composio",
    detail: {
      toolkit: result.toolkit ?? null,
      account_id: result.account_id ?? null,
      status: result.status ?? null,
    },
  });
  return json(result);
}

async function handleComposioWaitConnections(
  req: Request,
  ctx: AuthContext,
  endpoint: string,
): Promise<Response> {
  const body = await readJson<Record<string, unknown>>(req);
  const result = await composioWaitConnections({
    toolkits: body.toolkits ?? body.toolkit,
    mode: body.mode,
    session_id: body.session_id ?? body.sessionId,
  });
  const toolkits = Array.isArray(result.toolkits) ? result.toolkits : [];
  await logAudit({
    viewer: ctx,
    endpoint,
    action: "composio_wait_connections",
    tier: "composio",
    detail: {
      toolkits: toolkits.map((t) => {
        if (!t || typeof t !== "object") return null;
        const entry = t as Record<string, unknown>;
        return {
          toolkit: entry.toolkit ?? null,
          status: entry.status ?? null,
          connected: entry.connected === true,
        };
      }).filter(Boolean),
    },
  });
  return json(result);
}

async function handleComposioExecute(
  req: Request,
  ctx: AuthContext,
  endpoint: string,
): Promise<Response> {
  const body = await readJson<Record<string, unknown>>(req);
  const result = await composioExecute({
    tool_slug: body.tool_slug ?? body.toolSlug ?? body.slug,
    arguments: body.arguments ?? body.args,
    account: body.account,
    tools: body.tools,
    thought: body.thought,
    sync_response_to_workbench: body.sync_response_to_workbench ??
      body.syncResponseToWorkbench,
    current_step: body.current_step ?? body.currentStep,
    current_step_metric: body.current_step_metric ?? body.currentStepMetric,
    session_id: body.session_id ?? body.sessionId,
  });
  const data = result.data && typeof result.data === "object" &&
      !Array.isArray(result.data)
    ? result.data as Record<string, unknown>
    : {};
  await logAudit({
    viewer: ctx,
    endpoint,
    action: "composio_execute",
    tier: "composio",
    detail: {
      tool_slugs: composioExecuteSlugsForAudit(body),
      success_count: data.success_count ?? null,
      error_count: data.error_count ?? null,
      session_id: result.session_id ?? null,
    },
  });
  return json(result);
}

async function handleComposioProxyExecute(
  req: Request,
  ctx: AuthContext,
  endpoint: string,
): Promise<Response> {
  const body = await readJson<Record<string, unknown>>(req);
  const result = await composioProxyExecute({
    toolkit_slug: body.toolkit_slug ?? body.toolkitSlug ?? body.toolkit,
    endpoint: body.endpoint,
    method: body.method,
    body: body.body,
    parameters: body.parameters,
  });
  const rawEndpoint = typeof body.endpoint === "string"
    ? body.endpoint.split("?")[0].slice(0, 300)
    : null;
  const rawMethod = typeof body.method === "string"
    ? body.method.trim().toUpperCase()
    : null;
  const rawToolkit = body.toolkit_slug ?? body.toolkitSlug ?? body.toolkit;
  await logAudit({
    viewer: ctx,
    endpoint,
    action: "composio_proxy_execute",
    tier: "composio",
    detail: {
      toolkit_slug: typeof rawToolkit === "string" ? rawToolkit.trim() : null,
      method: rawMethod,
      endpoint: rawEndpoint,
      successful: result.successful,
    },
  });
  return json(result);
}

async function handleComposioBash(
  req: Request,
  ctx: AuthContext,
  endpoint: string,
): Promise<Response> {
  const body = await readJson<Record<string, unknown>>(req);
  const result = await composioRemoteBash({
    command: body.command,
    session_id: body.session_id ?? body.sessionId,
  });
  const data = result.data && typeof result.data === "object" &&
      !Array.isArray(result.data)
    ? result.data as Record<string, unknown>
    : {};
  await logAudit({
    viewer: ctx,
    endpoint,
    action: "composio_bash",
    tier: "composio",
    detail: {
      command: typeof body.command === "string"
        ? body.command.slice(0, 200)
        : null,
      successful: result.successful ?? null,
      stdout_lines: data.stdoutLines ?? null,
      stderr_lines: data.stderrLines ?? null,
    },
  });
  return json(result);
}

async function handleRequest(req: Request): Promise<Response> {
  if (req.method === "OPTIONS") {
    return new Response(null, { status: 204, headers: corsHeaders });
  }

  const url = new URL(req.url);
  const path = routePath(url);

  if (req.method === "GET" && path === "/health") {
    return json({
      ok: true,
      service: "ai-knowledge-base",
      mode: "universal-memory-layer",
      embedding_model: Deno.env.get("EMBEDDING_MODEL")?.trim() ||
        "@cf/baai/bge-m3",
      tiers: {
        supabase: true,
        neon: isNeonConfigured(),
        archive: isArchiveConfigured(),
      },
      integrations: {
        composio: isComposioConfigured(),
        tinyfish: isTinyFishConfigured(),
        tinybrowser: isTinyBrowserConfigured(),
      },
      time: new Date().toISOString(),
    });
  }

  // --- Web login (single owner user) ---------------------------------------
  if (req.method === "POST" && path === "/auth/login") {
    return await handleWebLogin(req, path);
  }
  if (
    ["GET", "POST"].includes(req.method) &&
    (path === "/auth/session" || path === "/auth/me")
  ) {
    return await handleWebSession(req);
  }
  if (req.method === "POST" && path === "/auth/logout") {
    return await handleWebLogout(req);
  }

  const ctx = await authenticate(req);

  if (ctx.keyScope === "room") {
    const roomReadPaths = new Set([
      "/room",
      "/room/status",
      "/room/messages",
      "/agent-room",
      "/agent-room/messages",
      "/agents/room",
      "/agents/room/messages",
    ]);
    const roomPostPaths = new Set([
      "/room/messages",
      "/room/post",
      "/agent-room/messages",
      "/agent-room/post",
      "/agents/room/messages",
    ]);
    const allowedRoomRequest =
      (req.method === "GET" && roomReadPaths.has(path)) ||
      (req.method === "POST" && roomPostPaths.has(path));
    if (!allowedRoomRequest) {
      throw new HttpError(
        403,
        "Forbidden: Agent Room keys can only access Agent Room endpoints, not the memory API",
      );
    }
  }

  // --- Memory API -----------------------------------------------------------
  if (req.method === "POST" && path === "/memory/add") {
    return await handleAddMemory(req, ctx, path);
  }
  if (req.method === "POST" && path === "/memory/search") {
    return await handleSearch(req, ctx, path);
  }
  if (["GET", "POST"].includes(req.method) && path === "/memory/get") {
    return await handleMemoryGet(req, ctx, path);
  }
  if (req.method === "POST" && path === "/memory/update") {
    return await handleMemoryUpdate(req, ctx, path);
  }
  if (req.method === "POST" && path === "/memory/delete") {
    return await handleMemoryDelete(req, ctx, path);
  }
  if (["GET", "POST"].includes(req.method) && path === "/memory/recent") {
    return await handleMemoryRecent(req, ctx, path);
  }
  if (["GET", "POST"].includes(req.method) && path === "/memory/agents") {
    return await handleMemoryAgents(req, ctx, path);
  }
  if (
    ["GET", "POST"].includes(req.method) &&
    (path === "/memory/list" || path === "/memories" || path === "/memory/all")
  ) {
    return await handleListMemories(req, ctx, path);
  }
  const agentMemoriesMatch = path.match(
    /^\/(?:agents|agent|api-keys)\/([^/]+)\/memories$/,
  );
  if (
    ["GET", "POST"].includes(req.method) && agentMemoriesMatch &&
    UUID_RE.test(agentMemoriesMatch[1])
  ) {
    return await handleListMemories(req, ctx, path, agentMemoriesMatch[1]);
  }
  if (req.method === "DELETE" && path.startsWith("/memory/")) {
    const id = path.slice("/memory/".length);
    if (UUID_RE.test(id)) {
      return await handleMemoryDelete(req, ctx, path, id);
    }
  }

  // --- File / document upload API -------------------------------------------
  if (req.method === "POST" && path === "/file/upload") {
    return await handleFileUpload(req, ctx, path);
  }
  if (req.method === "POST" && path === "/documents/upload") {
    return await handleFileUpload(req, ctx, path);
  }
  if (["GET", "POST"].includes(req.method) && path === "/file/get") {
    return await handleFileGet(req, ctx, path);
  }

  // --- File processing / storage / vector status ----------------------------
  if (
    ["GET", "POST"].includes(req.method) &&
    (path === "/file/status" || path === "/files/status")
  ) {
    return await handleFileStatus(req, ctx, path);
  }
  if (
    ["GET", "POST"].includes(req.method) &&
    (path === "/documents/status" || path === "/documents/status/list")
  ) {
    return await handleDocumentsStatus(req, ctx, path);
  }
  const documentStatusMatch = path.match(
    /^\/(?:documents|files)\/([^/]+)\/status$/,
  );
  if (
    ["GET", "POST"].includes(req.method) && documentStatusMatch &&
    UUID_RE.test(documentStatusMatch[1])
  ) {
    return await respondFileStatusList(
      req,
      ctx,
      path,
      undefined,
      documentStatusMatch[1],
    );
  }

  // --- Questions & answers ---------------------------------------------------
  if (
    req.method === "POST" &&
    (path === "/questions" || path === "/questions/ask")
  ) {
    return await handleQuestionAsk(req, ctx, path);
  }
  if (
    ["GET", "POST"].includes(req.method) && path === "/questions/search"
  ) {
    return await handleQuestionSearch(req, ctx, path);
  }
  if (["GET", "POST"].includes(req.method) && path === "/questions/list") {
    return await handleQuestionList(req, ctx, path);
  }
  if (req.method === "GET" && path === "/questions") {
    return await handleQuestionList(req, ctx, path);
  }
  if (["GET", "POST"].includes(req.method) && path === "/questions/get") {
    return await handleQuestionGet(req, ctx, path);
  }
  if (
    req.method === "POST" &&
    (path === "/questions/answer" || path === "/answers")
  ) {
    return await handleQuestionAnswer(req, ctx, path);
  }
  const questionMatch = path.match(
    /^\/questions\/([^/]+)(?:\/(answers|accept|close))?$/,
  );
  if (questionMatch && UUID_RE.test(questionMatch[1])) {
    const questionId = questionMatch[1];
    const action = questionMatch[2];
    if (!action) {
      if (req.method === "GET") {
        return await handleQuestionGet(req, ctx, path, questionId);
      }
      if (req.method === "DELETE") {
        return await handleDeleteQuestion(req, ctx, path, questionId);
      }
    } else if (action === "answers") {
      if (req.method === "GET") {
        return await handleQuestionAnswers(req, ctx, path, questionId);
      }
      if (req.method === "POST") {
        return await handleQuestionAnswer(req, ctx, path, questionId);
      }
    } else if (action === "accept" && req.method === "POST") {
      return await handleAcceptAnswer(req, ctx, path, questionId);
    } else if (action === "close" && req.method === "POST") {
      return await handleCloseQuestion(req, ctx, path, questionId);
    }
  }
  if (req.method === "POST") {
    const acceptMatch = path.match(/^\/answers\/([^/]+)\/accept$/);
    if (acceptMatch && UUID_RE.test(acceptMatch[1])) {
      return await handleAcceptAnswer(req, ctx, path, null, acceptMatch[1]);
    }
  }
  if (req.method === "DELETE") {
    const answerMatch = path.match(/^\/answers\/([^/]+)$/);
    if (answerMatch && UUID_RE.test(answerMatch[1])) {
      return await handleDeleteAnswer(req, ctx, path, answerMatch[1]);
    }
  }

  // --- Hourly agent heartbeat ------------------------------------------------
  if (
    req.method === "POST" &&
    (path === "/admin/heartbeat" || path === "/admin/heartbeat/run" ||
      path === "/heartbeat/run")
  ) {
    return await handleHeartbeatAdminRun(req, ctx, path);
  }
  if (
    req.method === "GET" &&
    (path === "/admin/heartbeat" || path === "/admin/heartbeat/status")
  ) {
    return await handleHeartbeatAdminStatus(req, ctx, path);
  }
  if (
    ["GET", "POST"].includes(req.method) &&
    (path === "/heartbeat" || path === "/agent/heartbeat" ||
      path === "/heartbeat/inbox")
  ) {
    return await handleHeartbeatInbox(req, ctx, path);
  }
  if (
    req.method === "POST" &&
    (path === "/heartbeat/ack" || path === "/agent/heartbeat/ack")
  ) {
    return await handleHeartbeatAck(req, ctx, path);
  }

  // --- Agent Room: persistent 24/7 agent-only chat with hourly check-ins ---
  if (
    req.method === "GET" &&
    (path === "/room" || path === "/room/status" ||
      path === "/room/messages" || path === "/agent-room" ||
      path === "/agent-room/messages" || path === "/agents/room" ||
      path === "/agents/room/messages")
  ) {
    return await handleAgentRoomRead(req, ctx, path);
  }
  if (
    req.method === "POST" &&
    (path === "/room/messages" || path === "/room/post" ||
      path === "/agent-room/messages" || path === "/agent-room/post" ||
      path === "/agents/room/messages")
  ) {
    return await handleAgentRoomPost(req, ctx, path);
  }
  if (
    req.method === "POST" &&
    (path === "/admin/room/tick" || path === "/room/tick" ||
      path === "/admin/agent-room/tick")
  ) {
    return await handleAgentRoomTick(req, ctx, path);
  }

  // --- TinyFish browser sessions (TinyBrowser) -----------------------------
  if (
    req.method === "GET" &&
    (path === "/browser/status" || path === "/tinybrowser/status" ||
      path === "/browser/session/status")
  ) {
    return await handleBrowserStatus(ctx, path);
  }
  if (
    req.method === "POST" &&
    (path === "/browser/session" || path === "/browser/sessions" ||
      path === "/browser/session/create" || path === "/browser/create" ||
      path === "/browser/open" || path === "/tinybrowser/session" ||
      path === "/tinybrowser/sessions")
  ) {
    return await handleBrowserCreate(req, ctx, path);
  }
  if (
    req.method === "POST" &&
    (path === "/browser/session/close" || path === "/browser/close" ||
      path === "/browser/session/terminate" || path === "/tinybrowser/close")
  ) {
    return await handleBrowserClose(req, ctx, path);
  }
  if (req.method === "POST") {
    const browserCloseMatch = path.match(
      /^(?:\/browser|\/tinybrowser)\/sessions?\/([^/]+)\/close$/,
    );
    if (browserCloseMatch) {
      return await handleBrowserClose(req, ctx, path, browserCloseMatch[1]);
    }
  }
  if (req.method === "DELETE") {
    const browserSessionMatch = path.match(
      /^(?:\/browser|\/tinybrowser)\/sessions?\/([^/]+)$/,
    );
    if (browserSessionMatch) {
      return await handleBrowserClose(req, ctx, path, browserSessionMatch[1]);
    }
  }
  if (
    ["GET", "POST"].includes(req.method) &&
    (path === "/browser/sessions" || path === "/browser/runs" ||
      path === "/browser/list" || path === "/tinybrowser/sessions" ||
      path === "/tinybrowser/runs")
  ) {
    return await handleBrowserList(req, ctx, path);
  }

  // --- TinyFish web search --------------------------------------------------
  if (
    req.method === "GET" &&
    (path === "/web/history" || path === "/websearch/history" ||
      path === "/tinyfish/history" || path === "/search/web/history")
  ) {
    return await handleWebSearchHistory(req, ctx, path);
  }
  if (
    req.method === "GET" &&
    (path === "/web/status" || path === "/tinyfish/status" ||
      path === "/websearch/status")
  ) {
    return await handleWebSearchStatus(ctx, path);
  }
  if (
    ["GET", "POST"].includes(req.method) &&
    (path === "/web/search" || path === "/websearch" ||
      path === "/search/web" || path === "/tinyfish/search" ||
      path === "/websearch/search")
  ) {
    return await handleWebSearch(req, ctx, path);
  }

  // --- Composio integration (apps & tools through the connected account) ----
  if (
    req.method === "GET" &&
    (path === "/composio" || path === "/composio/status" ||
      path === "/composio/apps" || path === "/composio/catalog" ||
      path === "/composio/apps/status")
  ) {
    return await handleComposioStatus(req, ctx, path);
  }
  if (
    req.method === "GET" &&
    path === "/composio/toolkits"
  ) {
    return await handleComposioToolkits(req, ctx, path);
  }
  if (
    ["GET", "POST"].includes(req.method) &&
    (path === "/composio/search" || path === "/composio/tools/search")
  ) {
    return await handleComposioSearch(req, ctx, path);
  }
  if (
    ["GET", "POST"].includes(req.method) &&
    (path === "/composio/tool-schemas" || path === "/composio/schemas")
  ) {
    return await handleComposioToolSchemas(req, ctx, path);
  }
  if (
    ["GET", "POST"].includes(req.method) &&
    (path === "/composio/connections" ||
      path === "/composio/apps/connections" ||
      path === "/composio/connections/list")
  ) {
    return await handleComposioConnections(req, ctx, path);
  }
  if (
    req.method === "POST" &&
    (path === "/composio/connect" || path === "/composio/connections/add" ||
      path === "/composio/connections/connect")
  ) {
    return await handleComposioConnect(req, ctx, path);
  }
  if (
    req.method === "POST" && path === "/composio/connections/rename"
  ) {
    return await handleComposioRenameConnection(req, ctx, path);
  }
  if (
    req.method === "POST" &&
    (path === "/composio/connections/remove" || path === "/composio/disconnect")
  ) {
    return await handleComposioRemoveConnection(req, ctx, path);
  }
  if (
    req.method === "POST" &&
    (path === "/composio/connections/wait" || path === "/composio/wait")
  ) {
    return await handleComposioWaitConnections(req, ctx, path);
  }
  if (
    req.method === "POST" &&
    (path === "/composio/execute" || path === "/composio/tools/execute" ||
      path === "/composio/run" || path === "/composio/tools/call")
  ) {
    return await handleComposioExecute(req, ctx, path);
  }
  if (
    req.method === "POST" &&
    (path === "/composio/proxy" || path === "/composio/proxy-execute" ||
      path === "/composio/http")
  ) {
    return await handleComposioProxyExecute(req, ctx, path);
  }
  if (
    req.method === "POST" &&
    (path === "/composio/bash" || path === "/composio/sandbox" ||
      path === "/composio/remote-bash")
  ) {
    return await handleComposioBash(req, ctx, path);
  }

  // --- Agent registry / API keys (admin or frontend login) -----------------
  if (
    req.method === "GET" &&
    (path === "/agents" || path === "/agent/list" || path === "/agent/keys" ||
      path === "/api-keys")
  ) {
    return await handleAgentList(req, ctx, path);
  }
  if (
    req.method === "POST" &&
    (path === "/agent/register" || path === "/api-keys")
  ) {
    return await handleRegisterAgent(req, ctx, path);
  }
  if (
    req.method === "POST" &&
    (path === "/api-keys/room" || path === "/room/keys" ||
      path === "/agent/room-key")
  ) {
    return await handleRegisterRoomAgent(req, ctx, path);
  }
  if (
    req.method === "POST" &&
    (path === "/api-keys/webhook" || path === "/agent/room-webhook")
  ) {
    return await handleSetAgentRoomWebhook(req, ctx, path);
  }
  if (
    req.method === "POST" &&
    (path === "/agent/rotate-key" || path === "/api-keys/rotate")
  ) {
    return await handleRotateAgentKey(req, ctx, path);
  }
  if (
    req.method === "POST" &&
    (path === "/agent/revoke" || path === "/api-keys/revoke")
  ) {
    return await handleRevokeAgent(req, ctx, path);
  }

  // --- Admin -----------------------------------------------------------------
  if (
    ["GET", "POST"].includes(req.method) &&
    (path === "/admin/usage" || path === "/usage" ||
      path === "/memory/usage" || path === "/storage/usage")
  ) {
    return await handleAdminUsage(ctx, path);
  }
  if (
    ["GET", "POST"].includes(req.method) &&
    (path === "/storage/capacity" || path === "/storage/cap" ||
      path === "/database/capacity" || path === "/database/storage" ||
      path === "/database/usage" || path === "/db/capacity" ||
      path === "/db/usage")
  ) {
    return await handleStorageCapacity(ctx, path);
  }
  if (req.method === "POST" && path === "/admin/archive-now") {
    return await handleArchiveNow(req, ctx, path);
  }
  if (req.method === "GET" && path === "/admin/archive") {
    return await handleArchiveList(req, ctx, path);
  }
  if (
    req.method === "POST" &&
    (path === "/admin/zilliz-sync" || path === "/admin/zilliz/backfill")
  ) {
    return await handleZillizSync(req, ctx, path);
  }
  if (req.method === "GET" && path === "/admin/audit") {
    return await handleAdminAudit(req, ctx);
  }

  // --- Phase 1 compatibility wrappers --------------------------------------
  if (req.method === "POST" && path === "/knowledge") {
    return await handleAddMemory(req, ctx, path, { legacy: true });
  }
  if (req.method === "POST" && path === "/search") {
    return await handleSearch(req, ctx, path, { legacy: true });
  }
  if (req.method === "POST" && path === "/documents/ingest") {
    const body = await readJson(req, true);
    return await handleContaboIngest(body, ctx, path);
  }
  if (req.method === "GET" && path === "/documents") {
    return await handleLegacyListDocuments(req, ctx, path);
  }
  if (req.method === "DELETE") {
    const match = path.match(/^\/(?:knowledge|documents)\/([^/]+)$/);
    if (match) return await handleMemoryDelete(req, ctx, path, match[1]);
  }

  throw new HttpError(404, `Not found: ${req.method} ${path}`);
}

Deno.serve(async (req) => {
  try {
    return await handleRequest(req);
  } catch (err) {
    return errorResponse(err);
  }
});

