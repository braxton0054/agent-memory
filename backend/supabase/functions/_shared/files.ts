import { errorMessage, HttpError } from "./http.ts";
import { extractDocumentText } from "./extract.ts";
import { sha256Hex, type AuthContext } from "./auth.ts";
import {
  buildChunks,
  defaultSummary,
  freshnessFields,
  validateAllowedAgents,
} from "./memory-service.ts";
import { getServiceClient } from "./supabase.ts";
import {
  canViewMemory,
  createMemory,
  fetchMemory,
  updateMemory as routeUpdateMemory,
} from "./tiers/router.ts";
import { getSupabaseTier } from "./tiers/supabase-tier.ts";
import type {
  MemoryRow,
  MemorySource,
  TierName,
  Visibility,
} from "./tiers/types.ts";
import {
  getS3ConfigFromEnv,
  normalizeEtag,
  S3Store,
} from "./s3.ts";

export interface FileIngestOptions {
  tags?: string[];
  metadata?: Record<string, unknown>;
  source?: MemorySource;
  visibility?: Visibility;
  allowed_agent_ids?: string[];
  session_id?: string;
  task_id?: string;
  subject?: string | null;
  title?: string;
  summary?: string;
  external_id?: string;
}

export interface FileIngestResult {
  key: string;
  status: "processed" | "skipped" | "failed";
  memory_id?: string;
  tier?: TierName;
  chunks?: number;
  title?: string;
  mime_type?: string | null;
  size_bytes?: number | null;
  bucket?: string;
  created_at?: string;
  updated_at?: string;
  error?: string;
}

export interface FileUploadResult extends FileIngestResult {
  created: boolean;
}

export function maxUploadBytes(): number {
  const raw = Number(Deno.env.get("MAX_UPLOAD_BYTES")?.trim() || "31457280");
  return Number.isFinite(raw) && raw > 0 ? Math.floor(raw) : 31_457_280;
}

export function sanitizeFilename(name: string): string {
  const base = name.replace(/\\/g, "/").split("/").filter(Boolean).pop() ?? "";
  const cleaned = base.replace(/[^A-Za-z0-9._ -]/g, "_").replace(/\s+/g, " ").trim();
  const safe = cleaned.slice(-180) || "upload.bin";
  return safe.replace(/^\.+/, "") || "upload.bin";
}

function uploadKeyPrefix(): string {
  const prefix = Deno.env.get("CONTABO_S3_PREFIX")?.trim() ?? "";
  if (!prefix) return "";
  return prefix.endsWith("/") ? prefix : `${prefix}/`;
}

function titleFromKey(key: string): string {
  return key.split("/").filter(Boolean).pop() ?? key;
}

function fileExternalId(bucket: string, key: string): string {
  return `s3://${bucket}/${key}`;
}

async function findExistingFileMemory(
  ownerId: string,
  externalId: string,
): Promise<string | null> {
  const supabase = getServiceClient();
  const { data, error } = await supabase
    .from("memory_index")
    .select("memory_id")
    .eq("owner_id", ownerId)
    .eq("external_id", externalId)
    .order("created_at", { ascending: true })
    .limit(1)
    .maybeSingle();
  if (error) {
    throw new HttpError(500, `File memory lookup failed: ${error.message}`);
  }
  return data?.memory_id ? String(data.memory_id) : null;
}

export async function ingestStoredFile(
  store: S3Store,
  viewer: AuthContext,
  rawKey: string,
  opts: FileIngestOptions = {},
): Promise<FileIngestResult> {
  const key = rawKey.replace(/^\/+/, "");
  if (!key) {
    return { key: rawKey, status: "failed", error: "Object key is empty" };
  }
  if (key.endsWith("/")) {
    return { key, status: "failed", error: "Key is a folder, not a file" };
  }

  let head;
  try {
    head = await store.headObject(key);
  } catch (err) {
    return { key, status: "failed", error: errorMessage(err) };
  }
  if (!head) {
    return {
      key,
      status: "failed",
      error: `Object not found in Contabo bucket "${store.bucket}"`,
    };
  }

  if (head.size === 0) {
    return {
      key,
      status: "skipped",
      title: titleFromKey(key),
      mime_type: head.contentType || null,
      size_bytes: 0,
      bucket: store.bucket,
      error: "file is empty",
    };
  }

  const headEtag = normalizeEtag(head.etag);
  const externalId = opts.external_id?.trim() ||
    fileExternalId(store.bucket, key);
  const existingId = await findExistingFileMemory(viewer.ownerId, externalId);
  let existing: Awaited<ReturnType<typeof fetchMemory>> = null;
  if (existingId) {
    existing = await fetchMemory(existingId, viewer.ownerId);
    if (
      existing &&
      existing.memory.status === "ready" &&
      headEtag !== "" &&
      normalizeEtag(existing.memory.etag) === headEtag
    ) {
      return {
        key,
        status: "skipped",
        memory_id: existing.memory.id,
        tier: existing.tier,
        title: existing.memory.title,
        mime_type: existing.memory.mime_type,
        size_bytes: existing.memory.size_bytes,
        bucket: existing.memory.s3_bucket ?? store.bucket,
        created_at: existing.memory.created_at,
        updated_at: existing.memory.updated_at,
      };
    }
  }

  const filename = titleFromKey(key);
  const title = opts.title?.trim() || (existing ? existing.memory.title : filename);
  const visibility = opts.visibility ?? existing?.memory.visibility ?? "shared";
  let allowed: string[];
  try {
    allowed = await validateAllowedAgents(
      viewer.ownerId,
      visibility,
      opts.allowed_agent_ids ?? existing?.memory.allowed_agent_ids ?? [],
      existing?.memory.created_by_agent_id ?? viewer.agentId,
    );
  } catch (err) {
    return { key, status: "failed", error: errorMessage(err) };
  }
  const source = opts.source ?? "upload";
  const tags = opts.tags ?? existing?.memory.tags ?? [];
  const metadata = opts.metadata ?? existing?.memory.metadata ?? {};
  const memoryId = existing?.memory.id ?? crypto.randomUUID();
  const now = new Date().toISOString();
  const baseMemory: MemoryRow = existing?.memory ?? {
    id: memoryId,
    owner_id: viewer.ownerId,
    created_by_agent_id: viewer.agentId,
    created_at: now,
    last_updated_by_agent_id: viewer.agentId,
    updated_at: now,
    source,
    session_id: opts.session_id ?? null,
    task_id: opts.task_id ?? null,
    visibility,
    allowed_agent_ids: allowed,
    type: "file",
    title,
    content: null,
    summary: title,
    tags,
    metadata,
    subject: opts.subject?.trim() || null,
    superseded_by: null,
    external_id: externalId,
    content_hash: null,
    s3_bucket: store.bucket,
    s3_key: key,
    etag: headEtag || null,
    mime_type: head.contentType || null,
    size_bytes: head.size || null,
    status: "processing",
    error: null,
    chunk_count: 0,
    ...freshnessFields(now),
  };

  try {
    const object = await store.getObject(key);
    const extracted = await extractDocumentText(
      key,
      object.contentType || head.contentType,
      object.bytes,
    );
    const text = extracted.text.trim();
    if (!text) {
      // Empty / whitespace-only files are skipped instead of stored as
      // content-less memories (bulk ingests hit this often).
      return {
        key,
        status: "skipped",
        memory_id: existing?.memory.id,
        tier: existing?.tier,
        title,
        mime_type: extracted.mimeType || head.contentType || null,
        size_bytes: object.bytes.byteLength,
        bucket: store.bucket,
        created_at: existing?.memory.created_at,
        updated_at: existing?.memory.updated_at,
        error: "file is empty",
      };
    }
    const chunks = await buildChunks(memoryId, viewer.ownerId, text);
    const summary = opts.summary?.trim() || defaultSummary(text);
    const contentHash = await sha256Hex(text);
    const etag = normalizeEtag(object.etag || head.etag) || headEtag || null;
    const mimeType = extracted.mimeType || object.contentType || head.contentType ||
      null;

    if (existing) {
      const updated: MemoryRow = {
        ...existing.memory,
        title,
        summary,
        visibility,
        allowed_agent_ids: allowed,
        source,
        session_id: opts.session_id ?? existing.memory.session_id,
        task_id: opts.task_id ?? existing.memory.task_id,
        tags,
        metadata,
        subject: opts.subject === undefined
          ? existing.memory.subject
          : (opts.subject?.trim() || null),
        last_updated_by_agent_id: viewer.agentId,
        updated_at: now,
        type: "file",
        content: null,
        content_hash: contentHash,
        s3_bucket: store.bucket,
        s3_key: key,
        etag,
        mime_type: mimeType,
        size_bytes: object.bytes.byteLength,
        status: "ready",
        error: null,
        chunk_count: chunks.length,
        ...freshnessFields(now),
      };
      const tier = await routeUpdateMemory(updated, chunks, chunks[0]?.embedding);
      return {
        key,
        status: "processed",
        memory_id: updated.id,
        tier,
        chunks: chunks.length,
        title: updated.title,
        mime_type: updated.mime_type,
        size_bytes: updated.size_bytes,
        bucket: store.bucket,
        created_at: updated.created_at,
        updated_at: updated.updated_at,
      };
    }

    const memory: MemoryRow = {
      ...baseMemory,
      summary,
      visibility,
      allowed_agent_ids: allowed,
      source,
      tags,
      metadata,
      subject: opts.subject?.trim() || null,
      last_updated_by_agent_id: viewer.agentId,
      updated_at: now,
      content_hash: contentHash,
      etag,
      mime_type: mimeType,
      size_bytes: object.bytes.byteLength,
      status: "ready",
      error: null,
      chunk_count: chunks.length,
    };
    const { tier } = await createMemory({ memory, chunks });
    return {
      key,
      status: "processed",
      memory_id: memory.id,
      tier,
      chunks: chunks.length,
      title: memory.title,
      mime_type: memory.mime_type,
      size_bytes: memory.size_bytes,
      bucket: store.bucket,
      created_at: memory.created_at,
      updated_at: memory.updated_at,
    };
  } catch (err) {
    const message = errorMessage(err);
    const failedMemory: MemoryRow = {
      ...baseMemory,
      title,
      visibility,
      allowed_agent_ids: allowed,
      source,
      tags,
      metadata,
      last_updated_by_agent_id: viewer.agentId,
      updated_at: now,
      status: "failed",
      error: message,
      chunk_count: 0,
      mime_type: existing?.memory.mime_type ?? (head.contentType || null),
      size_bytes: existing?.memory.size_bytes ?? (head.size || null),
      etag: headEtag || existing?.memory.etag || null,
    };
    try {
      if (existing) {
        await routeUpdateMemory(failedMemory, []);
      } else {
        await createMemory({ memory: failedMemory, chunks: [] });
      }
    } catch (persistErr) {
      console.error("[files] Failed to persist failed file memory:", persistErr);
    }
    return {
      key,
      status: "failed",
      memory_id: failedMemory.id,
      title: failedMemory.title,
      mime_type: failedMemory.mime_type,
      size_bytes: failedMemory.size_bytes,
      bucket: store.bucket,
      created_at: failedMemory.created_at,
      updated_at: failedMemory.updated_at,
      error: message,
    };
  }
}

export async function uploadFileBytes(
  viewer: AuthContext,
  input: {
    filename: string;
    contentType: string;
    bytes: Uint8Array;
    fieldOptions: FileIngestOptions;
  },
): Promise<FileUploadResult & { s3_key: string; s3_bucket: string }> {
  if (input.bytes.byteLength === 0) {
    throw new HttpError(422, "file is empty");
  }
  // Reject oversized files before extraction/OCR/embedding work.
  const limit = maxUploadBytes();
  if (input.bytes.byteLength > limit) {
    throw new HttpError(
      413,
      `File is ${input.bytes.byteLength} bytes; maximum allowed upload size is ${limit} bytes`,
    );
  }
  // Reject whitespace-only documents before storing them in Contabo.
  try {
    const extracted = await extractDocumentText(
      input.filename,
      input.contentType,
      input.bytes,
    );
    if (!extracted.text.trim()) {
      throw new HttpError(422, "file is empty");
    }
  } catch (err) {
    if (err instanceof HttpError) throw err;
    // Unsupported/binary formats fall through; ingestion reports the real
    // extraction error without leaving a content-less memory behind.
  }
  const store = new S3Store(getS3ConfigFromEnv());
  const filename = sanitizeFilename(input.filename || "upload.bin");
  const actor = viewer.agentId ?? "admin";
  const key = `${uploadKeyPrefix()}files/${viewer.ownerId}/${actor}/${
    crypto.randomUUID()
  }-${filename}`;
  const contentType = input.contentType?.trim() || "application/octet-stream";

  try {
    await store.putObject(key, input.bytes, contentType);
  } catch (err) {
    throw new HttpError(502, `Failed to store file in Contabo: ${errorMessage(err)}`);
  }
  const options: FileIngestOptions = {
    ...input.fieldOptions,
    // Use the original filename for the title, not the UUID-prefixed object key.
    title: input.fieldOptions.title?.trim() || filename,
  };
  const result = await ingestStoredFile(store, viewer, key, options);
  return {
    ...result,
    created: result.status !== "skipped",
    s3_key: key,
    s3_bucket: store.bucket,
  };
}

export async function ingestContabo(
  viewer: AuthContext,
  options: FileIngestOptions & { key?: string; prefix?: string },
): Promise<{
  scanned: number;
  processed: number;
  skipped: number;
  failed: number;
  results: FileIngestResult[];
}> {
  const store = new S3Store(getS3ConfigFromEnv());
  const results: FileIngestResult[] = [];
  if (options.key) {
    results.push(await ingestStoredFile(store, viewer, options.key, options));
  } else {
    const prefix = options.prefix ?? Deno.env.get("CONTABO_S3_PREFIX")?.trim() ?? "";
    const objects = await store.listObjects(prefix);
    for (const object of objects) {
      if (object.key.endsWith("/")) continue;
      results.push(await ingestStoredFile(store, viewer, object.key, options));
    }
  }
  return {
    scanned: results.length,
    processed: results.filter((r) => r.status === "processed").length,
    skipped: results.filter((r) => r.status === "skipped").length,
    failed: results.filter((r) => r.status === "failed").length,
    results,
  };
}

export async function getFileForViewer(
  viewer: AuthContext,
  memoryId: string,
  expiresInSeconds = 300,
  opts: { content?: boolean } = {},
) {
  const fetched = await fetchMemory(memoryId, viewer.ownerId);
  if (!fetched) throw new HttpError(404, "Memory not found");
  if (!canViewMemory(viewer, fetched.memory)) {
    throw new HttpError(404, "Memory not found");
  }
  if (fetched.memory.type !== "file" || !fetched.memory.s3_key) {
    throw new HttpError(400, "Memory is not a stored file");
  }

  const store = new S3Store(getS3ConfigFromEnv());
  const ttl = Math.max(30, Math.min(Math.floor(expiresInSeconds), 86400));
  let url: string;
  try {
    url = await store.presignGetUrl(fetched.memory.s3_key, ttl);
  } catch (err) {
    throw new HttpError(502, `Failed to create download URL: ${errorMessage(err)}`);
  }

  try {
    await getSupabaseTier().recordAccess(viewer.ownerId, [memoryId]);
  } catch (err) {
    console.error("[files] recordAccess failed:", err);
  }

  const extracted = fetched.chunks.map((chunk) => chunk.content).join("\n")
    .trim();
  const compact = extracted.replace(/\s+/g, " ");
  const contentPreview = fetched.memory.content?.trim() ||
    (compact.length > 500 ? `${compact.slice(0, 497)}...` : compact) ||
    fetched.memory.summary;
  const maxContentChars = 200_000;
  const content = opts.content === true
    ? extracted.slice(0, maxContentChars)
    : undefined;

  return {
    memory_id: fetched.memory.id,
    title: fetched.memory.title,
    type: fetched.memory.type,
    mime_type: fetched.memory.mime_type,
    size_bytes: fetched.memory.size_bytes,
    s3_bucket: fetched.memory.s3_bucket,
    s3_key: fetched.memory.s3_key,
    etag: fetched.memory.etag,
    summary: fetched.memory.summary,
    content_preview: contentPreview,
    content_available: extracted.length > 0,
    ...(opts.content === true
      ? {
        content,
        content_chars: extracted.length,
        content_truncated: extracted.length > maxContentChars,
      }
      : {}),
    tags: fetched.memory.tags,
    metadata: fetched.memory.metadata,
    visibility: fetched.memory.visibility,
    created_by_agent_id: fetched.memory.created_by_agent_id,
    created_at: fetched.memory.created_at,
    updated_at: fetched.memory.updated_at,
    last_confirmed: fetched.memory.last_confirmed,
    stale_after: fetched.memory.stale_after,
    stale: fetched.memory.stale_after
      ? Date.parse(fetched.memory.stale_after) < Date.now()
      : false,
    tier: fetched.tier,
    download_url: url,
    expires_in_seconds: ttl,
  };
}
