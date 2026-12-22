import { errorMessage, HttpError } from "./http.ts";
import { getServiceClient } from "./supabase.ts";
import { getS3ConfigFromEnv, normalizeEtag, S3Store } from "./s3.ts";
import {
  canViewMemory,
  fetchMemory,
} from "./tiers/router.ts";
import type { TierName } from "./tiers/types.ts";
import { UUID_RE } from "./validation.ts";

const EMBEDDING_MODEL_FALLBACK = "@cf/baai/bge-m3";
const EMBEDDING_DIMENSIONS_FALLBACK = 1024;

export type PipelineStepStatus = "completed" | "pending" | "failed";

export interface FileProcessingStatus {
  memory_id: string;
  title: string;
  type: "file";
  status: "pending" | "processing" | "ready" | "failed";
  error: string | null;
  source: string;
  visibility: string;
  subject: string | null;
  tags: string[];
  metadata: Record<string, unknown>;
  summary: string;
  tier: TierName;
  mime_type: string | null;
  size_bytes: number | null;
  created_by_agent_id: string | null;
  created_by_agent_name: string;
  created_at: string;
  updated_at: string;
  last_accessed_at: string | null;
  access_count: number;
  attribution: {
    agent_id: string | null;
    agent_name: string;
    created_at: string;
    source: string;
  };
  file_storage: {
    provider: "contabo_s3";
    saved: boolean;
    verified: boolean;
    exists_in_storage: boolean | null;
    bucket: string | null;
    key: string | null;
    region: string | null;
    endpoint: string | null;
    mime_type: string | null;
    size_bytes: number | null;
    etag: string | null;
    check_error?: string;
  };
  text_processing: {
    extracted: boolean;
    content_hash: string | null;
    chunk_count: number;
  };
  vector_database: {
    saved: boolean;
    index_tier: TierName;
    active_vector_tier: "supabase" | "neon" | null;
    chunks_stored: number;
    expected_chunk_count: number;
    chunks_returned: number;
    chunks_truncated: boolean;
    embedding_model: string;
    embedding_dimensions: number;
    chunks: Array<{
      chunk_id: string;
      chunk_index: number;
      token_count: number;
      embedding_dimensions: number;
      content_preview: string;
    }>;
  };
  pipeline: Array<{
    step: string;
    label: string;
    status: PipelineStepStatus;
    at: string | null;
  }>;
}

function envEmbeddingModel(): string {
  return Deno.env.get("EMBEDDING_MODEL")?.trim() || EMBEDDING_MODEL_FALLBACK;
}

function envEmbeddingDimensions(): number {
  const value = Number(Deno.env.get("EMBEDDING_DIMENSIONS")?.trim() || "");
  return Number.isInteger(value) && value > 0
    ? value
    : EMBEDDING_DIMENSIONS_FALLBACK;
}

async function loadAgentName(
  ownerId: string,
  agentId: string | null,
): Promise<string> {
  if (!agentId) return "admin";
  try {
    const supabase = getServiceClient();
    const { data, error } = await supabase
      .from("agents")
      .select("name")
      .eq("owner_id", ownerId)
      .eq("agent_id", agentId)
      .maybeSingle();
    if (error) {
      console.error("[file-status] agent name lookup failed:", error.message);
      return "unknown-agent";
    }
    return data?.name ? String(data.name) : "unknown-agent";
  } catch (err) {
    console.error("[file-status] agent name lookup threw:", err);
    return "unknown-agent";
  }
}

function verifyStorageEnv(): { endpoint: string | null; region: string | null } {
  let endpoint: string | null = null;
  let region: string | null = null;
  try {
    const config = getS3ConfigFromEnv();
    endpoint = config.endpoint.replace(/^https?:\/\//, "");
    region = config.region || null;
  } catch {
    // Leave null when storage is not configured.
  }
  return { endpoint, region };
}

export async function getFileProcessingStatus(
  viewer: { ownerId: string; agentId: string | null; isAdmin: boolean },
  memoryId: string,
  opts: { verifyStorage?: boolean; includeChunks?: boolean; maxChunks?: number } = {},
): Promise<FileProcessingStatus> {
  const fetched = await fetchMemory(memoryId, viewer.ownerId);
  if (!fetched || !canViewMemory(viewer, fetched.memory)) {
    throw new HttpError(404, "Memory not found");
  }
  if (fetched.memory.type !== "file") {
    throw new HttpError(400, "Memory is not a stored file");
  }

  const memory = fetched.memory;
  const chunks = fetched.chunks;
  const tier = fetched.tier;
  const includeChunks = opts.includeChunks ?? true;
  const maxChunks = Math.max(0, Math.min(opts.maxChunks ?? 100, 500));
  const previewChunks = includeChunks ? chunks.slice(0, maxChunks) : [];
  const agentName = await loadAgentName(viewer.ownerId, memory.created_by_agent_id);
  const envInfo = verifyStorageEnv();

  // Verify the raw object directly against Contabo when requested.
  let existsInStorage: boolean | null = null;
  let headError: string | undefined;
  let headEtag: string | null = null;
  let headSize: number | null = null;
  let headContentType: string | null = null;
  if (opts.verifyStorage && memory.s3_key) {
    try {
      const store = new S3Store(getS3ConfigFromEnv());
      const head = await store.headObject(memory.s3_key);
      existsInStorage = head !== null;
      if (head) {
        headEtag = normalizeEtag(head.etag) || null;
        headSize = head.size || null;
        headContentType = head.contentType || null;
      }
    } catch (err) {
      headError = errorMessage(err);
      existsInStorage = false;
    }
  }

  const storageSaved = opts.verifyStorage && memory.s3_key
    ? existsInStorage === true
    : Boolean(memory.s3_key && memory.s3_bucket);
  const vectorSaved = memory.status === "ready" && chunks.length > 0;
  const ready = memory.status === "ready";
  const failed = memory.status === "failed";

  const processingStatus: PipelineStepStatus = ready
    ? "completed"
    : failed
    ? "failed"
    : "pending";

  const pipeline: FileProcessingStatus["pipeline"] = [
    {
      step: "stored_in_file_storage",
      label: "Raw file saved in Contabo Object Storage",
      status: storageSaved ? "completed" : failed ? "failed" : "pending",
      at: storageSaved ? memory.updated_at : null,
    },
    {
      step: "text_extracted_and_chunked",
      label: "Text extracted and split into chunks",
      status: ready && memory.chunk_count > 0 ? "completed" : processingStatus,
      at: ready && memory.chunk_count > 0 ? memory.updated_at : null,
    },
    {
      step: "embedded_and_saved_to_vector_database",
      label: "Chunks embedded and saved to the vector database",
      status: vectorSaved ? "completed" : processingStatus,
      at: vectorSaved ? memory.updated_at : null,
    },
    {
      step: "indexed_and_searchable",
      label: "Memory indexed and searchable",
      status: ready ? "completed" : processingStatus,
      at: ready ? memory.updated_at : null,
    },
  ];

  return {
    memory_id: memory.id,
    title: memory.title,
    type: "file",
    status: memory.status,
    error: memory.error,
    source: memory.source,
    visibility: memory.visibility,
    subject: memory.subject,
    tags: memory.tags,
    metadata: memory.metadata,
    summary: memory.summary,
    tier,
    mime_type: memory.mime_type ?? headContentType ?? null,
    size_bytes: memory.size_bytes ?? headSize,
    created_by_agent_id: memory.created_by_agent_id,
    created_by_agent_name: agentName,
    created_at: memory.created_at,
    updated_at: memory.updated_at,
    last_accessed_at: fetched.index.last_accessed_at,
    access_count: fetched.index.access_count,
    attribution: {
      agent_id: memory.created_by_agent_id,
      agent_name: agentName,
      created_at: memory.created_at,
      source: memory.source,
    },
    file_storage: {
      provider: "contabo_s3",
      saved: storageSaved,
      verified: Boolean(opts.verifyStorage),
      exists_in_storage: existsInStorage,
      bucket: memory.s3_bucket,
      key: memory.s3_key,
      region: envInfo.region,
      endpoint: envInfo.endpoint,
      mime_type: memory.mime_type ?? headContentType ?? null,
      size_bytes: memory.size_bytes ?? headSize,
      etag: memory.etag ?? headEtag,
      ...(headError ? { check_error: headError } : {}),
    },
    text_processing: {
      extracted: ready && Boolean(memory.content_hash),
      content_hash: memory.content_hash,
      chunk_count: memory.chunk_count,
    },
    vector_database: {
      saved: vectorSaved,
      index_tier: tier,
      active_vector_tier: tier === "supabase" || tier === "neon" ? tier : null,
      chunks_stored: chunks.length,
      expected_chunk_count: memory.chunk_count,
      chunks_returned: previewChunks.length,
      chunks_truncated: previewChunks.length < chunks.length,
      embedding_model: envEmbeddingModel(),
      embedding_dimensions: envEmbeddingDimensions(),
      chunks: previewChunks.map((chunk) => ({
        chunk_id: chunk.id,
        chunk_index: chunk.chunk_index,
        token_count: chunk.token_count,
        embedding_dimensions: chunk.embedding.length,
        content_preview: chunk.content.slice(0, 160),
      })),
    },
    pipeline,
  };
}

export interface FileStatusListParams {
  limit: number;
  offset: number;
  status?: string | null;
  agentId?: string | null;
  tags?: string[] | null;
  source?: string | null;
  verifyStorage?: boolean;
  includeChunks?: boolean;
}

export async function listFileProcessingStatuses(
  viewer: { ownerId: string; agentId: string | null; isAdmin: boolean },
  params: FileStatusListParams,
): Promise<{
  total: number;
  limit: number;
  offset: number;
  count: number;
  documents: FileProcessingStatus[];
}> {
  const statusFilter = params.status?.trim() || null;
  if (
    statusFilter &&
    !["pending", "processing", "ready", "failed"].includes(statusFilter)
  ) {
    throw new HttpError(
      400,
      "`status` must be one of: pending, processing, ready, failed",
    );
  }
  if (params.agentId !== undefined && params.agentId !== null) {
    if (!UUID_RE.test(params.agentId)) {
      throw new HttpError(400, "`agent_id` must be a valid UUID");
    }
  }

  const supabase = getServiceClient();
  let query = supabase
    .from("memory_index")
    .select("memory_id", { count: "exact" })
    .eq("owner_id", viewer.ownerId)
    .eq("type", "file");

  if (!viewer.isAdmin) {
    if (!viewer.agentId) {
      throw new HttpError(403, "Forbidden");
    }
    query = query.or(
      `visibility.eq.shared,and(visibility.eq.private,created_by_agent_id.eq.${viewer.agentId}),and(visibility.eq.restricted,allowed_agent_ids.cs.{${viewer.agentId}})`,
    );
  }
  if (params.agentId) query = query.eq("created_by_agent_id", params.agentId);
  if (params.tags?.length) query = query.contains("tags", params.tags);
  if (params.source) query = query.eq("source", params.source);
  query = query.order("created_at", { ascending: false });

  // When filtering by processing status (not stored in memory_index), read a
  // wider recent window, resolve each pipeline status, then apply offset/limit.
  const fetchLimit = statusFilter
    ? Math.min(500, Math.max(50, (params.offset + params.limit) * 3))
    : params.offset + params.limit;
  const { data, error, count } = await query.range(
    statusFilter ? 0 : params.offset,
    statusFilter ? fetchLimit - 1 : params.offset + params.limit - 1,
  );
  if (error) {
    throw new HttpError(500, `Document list lookup failed: ${error.message}`);
  }

  const ids = ((data ?? []) as Record<string, unknown>[]).map((row) =>
    String(row.memory_id)
  );

  const statuses: FileProcessingStatus[] = [];
  const batchSize = 10;
  for (let start = 0; start < ids.length; start += batchSize) {
    const batch = ids.slice(start, start + batchSize);
    const resolved = await Promise.all(
      batch.map(async (id) => {
        try {
          return await getFileProcessingStatus(viewer, id, {
            verifyStorage: params.verifyStorage ?? false,
            includeChunks: params.includeChunks ?? false,
          });
        } catch (err) {
          if (err instanceof HttpError && err.status === 404) return null;
          throw err;
        }
      }),
    );
    for (const item of resolved) if (item) statuses.push(item);
  }

  let filtered = statuses;
  if (statusFilter) {
    filtered = statuses.filter((item) => item.status === statusFilter);
  }
  const total = statusFilter ? filtered.length : (count ?? statuses.length);
  const page = statusFilter
    ? filtered.slice(params.offset, params.offset + params.limit)
    : filtered;

  return {
    total,
    limit: params.limit,
    offset: params.offset,
    count: page.length,
    documents: page,
  };
}
