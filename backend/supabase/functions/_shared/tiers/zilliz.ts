import { errorMessage } from "../http.ts";
import type {
  ChunkRow,
  MemoryRow,
  MemoryTier,
  RawSearchRow,
  SearchQuery,
  TierRecord,
} from "./types.ts";

interface ZillizConfig {
  endpoint: string;
  apiKey: string;
  database: string;
  collection: string;
}

const EMBEDDING_DIMENSIONS = 1024;
const MAX_CONTENT_CHARS = 60_000;

export function getZillizConfig(): ZillizConfig | null {
  const endpoint = Deno.env.get("ZILLIZ_ENDPOINT")?.trim() ?? "";
  const apiKey = Deno.env.get("ZILLIZ_API_KEY")?.trim() ?? "";
  if (!endpoint || !apiKey) return null;
  return {
    endpoint: endpoint.replace(/\/+$/, ""),
    apiKey,
    database: Deno.env.get("ZILLIZ_DATABASE")?.trim() || "default",
    collection: Deno.env.get("ZILLIZ_COLLECTION")?.trim() || "memory_chunks",
  };
}

export function isZillizConfigured(): boolean {
  return getZillizConfig() !== null;
}

function requireConfig(): ZillizConfig {
  const config = getZillizConfig();
  if (!config) {
    throw new Error(
      "Zilliz is not configured: set ZILLIZ_ENDPOINT and ZILLIZ_API_KEY",
    );
  }
  return config;
}

interface ZillizResponse {
  code?: number;
  data?: unknown;
}

async function zillizPost(
  path: string,
  body: Record<string, unknown>,
): Promise<ZillizResponse> {
  const config = requireConfig();
  const res = await fetch(`${config.endpoint}${path}`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${config.apiKey}`,
      "Content-Type": "application/json",
      Accept: "application/json",
      dbName: config.database,
    },
    body: JSON.stringify(body),
  });
  const text = await res.text();
  let data: ZillizResponse = {};
  try {
    data = text ? JSON.parse(text) as ZillizResponse : {};
  } catch {
    // handled below
  }
  if (!res.ok || (typeof data.code === "number" && data.code !== 0)) {
    throw new Error(
      `Zilliz ${path} failed (${res.status}): ${text.slice(0, 300)}`,
    );
  }
  return data;
}

const COLLECTION_FIELDS = [
  { fieldName: "chunk_id", dataType: "VarChar", isPrimary: true, elementTypeParams: { max_length: 128 } },
  { fieldName: "memory_id", dataType: "VarChar", elementTypeParams: { max_length: 64 } },
  { fieldName: "owner_id", dataType: "VarChar", elementTypeParams: { max_length: 128 } },
  { fieldName: "content", dataType: "VarChar", elementTypeParams: { max_length: 65535 } },
  { fieldName: "chunk_index", dataType: "Int64" },
  { fieldName: "embedding", dataType: "FloatVector", elementTypeParams: { dim: EMBEDDING_DIMENSIONS } },
  { fieldName: "memory_json", dataType: "JSON" },
  { fieldName: "title", dataType: "VarChar", elementTypeParams: { max_length: 1024 } },
  { fieldName: "type", dataType: "VarChar", elementTypeParams: { max_length: 32 } },
  { fieldName: "source", dataType: "VarChar", elementTypeParams: { max_length: 32 } },
  { fieldName: "visibility", dataType: "VarChar", elementTypeParams: { max_length: 32 } },
  { fieldName: "subject", dataType: "VarChar", elementTypeParams: { max_length: 1024 } },
  { fieldName: "tags", dataType: "Array", elementDataType: "VarChar", elementTypeParams: { max_capacity: 64, max_length: 256 } },
  { fieldName: "allowed_agent_ids", dataType: "Array", elementDataType: "VarChar", elementTypeParams: { max_capacity: 64, max_length: 64 } },
  { fieldName: "created_by_agent_id", dataType: "VarChar", elementTypeParams: { max_length: 64 } },
  { fieldName: "created_at", dataType: "VarChar", elementTypeParams: { max_length: 64 } },
  { fieldName: "updated_at", dataType: "VarChar", elementTypeParams: { max_length: 64 } },
  { fieldName: "superseded_by", dataType: "VarChar", elementTypeParams: { max_length: 64 } },
  { fieldName: "is_superseded", dataType: "Bool" },
];

const SEARCH_OUTPUT_FIELDS = [
  "chunk_id",
  "memory_id",
  "content",
  "chunk_index",
  "memory_json",
  "visibility",
  "allowed_agent_ids",
  "created_by_agent_id",
  "tags",
  "type",
  "source",
  "updated_at",
];

let collectionReady = false;

async function ensureCollection(): Promise<void> {
  if (collectionReady) return;
  const config = requireConfig();
  const has = await zillizPost("/v2/vectordb/collections/has", {
    collectionName: config.collection,
  });
  const exists = (has.data as { has?: boolean } | undefined)?.has === true;
  if (!exists) {
    await zillizPost("/v2/vectordb/collections/create", {
      collectionName: config.collection,
      schema: {
        autoID: false,
        enableDynamicField: false,
        fields: COLLECTION_FIELDS,
      },
      indexParams: [
        {
          fieldName: "embedding",
          indexName: "embedding_idx",
          metricType: "COSINE",
          indexType: "AUTOINDEX",
        },
      ],
    });
  }
  await zillizPost("/v2/vectordb/collections/load", {
    collectionName: config.collection,
  });
  collectionReady = true;
}

function truncate(value: string, max: number): string {
  return value.length > max ? value.slice(0, max) : value;
}

function chunkToRow(memory: MemoryRow, chunk: ChunkRow): Record<string, unknown> {
  return {
    chunk_id: truncate(chunk.id, 128),
    memory_id: truncate(memory.id, 64),
    owner_id: truncate(memory.owner_id, 128),
    content: truncate(chunk.content, MAX_CONTENT_CHARS),
    chunk_index: chunk.chunk_index,
    embedding: chunk.embedding,
    memory_json: memory,
    title: truncate(memory.title, 1024),
    type: memory.type,
    source: memory.source,
    visibility: memory.visibility,
    subject: truncate(memory.subject ?? "", 1024),
    tags: (memory.tags ?? []).slice(0, 64).map((tag) => truncate(tag, 256)),
    allowed_agent_ids: (memory.allowed_agent_ids ?? []).slice(0, 64),
    created_by_agent_id: memory.created_by_agent_id ?? "",
    created_at: memory.created_at,
    updated_at: memory.updated_at,
    superseded_by: memory.superseded_by ?? "",
    is_superseded: memory.superseded_by != null,
  };
}

/** Best-effort mirror of a memory and its chunks into Zilliz. */
export async function mirrorMemory(record: TierRecord): Promise<number> {
  if (!isZillizConfigured()) return 0;
  const chunks = record.chunks.filter((chunk) =>
    Array.isArray(chunk.embedding) && chunk.embedding.length > 0
  );
  if (chunks.length === 0) return 0;
  await ensureCollection();
  const config = requireConfig();
  const data = chunks.map((chunk) => chunkToRow(record.memory, chunk));
  for (let i = 0; i < data.length; i += 100) {
    await zillizPost("/v2/vectordb/entities/upsert", {
      collectionName: config.collection,
      data: data.slice(i, i + 100),
    });
  }
  return data.length;
}

export async function removeMirroredMemory(
  memoryId: string,
  ownerId: string,
): Promise<void> {
  if (!isZillizConfigured()) return;
  await ensureCollection();
  const config = requireConfig();
  await zillizPost("/v2/vectordb/entities/delete", {
    collectionName: config.collection,
    filter: `memory_id == "${safeLiteral(memoryId)}" && owner_id == "${
      safeLiteral(ownerId)
    }"`,
  });
}

function safeLiteral(value: string): string {
  return value.replace(/\\/g, "\\\\").replace(/"/g, '\\"');
}

function visibilityExpression(query: SearchQuery): string {
  const parts = [`owner_id == "${safeLiteral(query.ownerId)}"`];
  if (!query.isAdmin) {
    const agent = query.viewerAgentId;
    const clauses = [`visibility == "shared"`];
    if (agent) {
      clauses.push(
        `(visibility == "private" && created_by_agent_id == "${safeLiteral(agent)}")`,
      );
      clauses.push(
        `(visibility == "restricted" && ARRAY_CONTAINS(allowed_agent_ids, "${
          safeLiteral(agent)
        }"))`,
      );
    }
    parts.push(`(${clauses.join(" || ")})`);
  }
  if (query.filters.memoryIds?.length) {
    parts.push(
      `memory_id in [${
        query.filters.memoryIds.map((id) => `"${safeLiteral(id)}"`).join(", ")
      }]`,
    );
  }
  return parts.join(" && ");
}

function matchesFilters(memory: MemoryRow, query: SearchQuery): boolean {
  if (
    query.filters.memoryIds?.length &&
    !query.filters.memoryIds.includes(memory.id)
  ) {
    return false;
  }
  if (
    query.filters.agentId &&
    memory.created_by_agent_id !== query.filters.agentId
  ) {
    return false;
  }
  if (
    query.filters.types?.length &&
    !query.filters.types.includes(memory.type)
  ) {
    return false;
  }
  if (
    query.filters.tags?.length &&
    !query.filters.tags.some((tag) => memory.tags.includes(tag))
  ) {
    return false;
  }
  if (
    query.filters.dateFrom && memory.created_at < query.filters.dateFrom
  ) {
    return false;
  }
  if (query.filters.dateTo && memory.created_at > query.filters.dateTo) {
    return false;
  }
  if (!query.isAdmin) {
    const agent = query.viewerAgentId;
    const canView = memory.visibility === "shared" ||
      (agent !== null && memory.visibility === "private" &&
        memory.created_by_agent_id === agent) ||
      (agent !== null && memory.visibility === "restricted" &&
        memory.allowed_agent_ids.includes(agent));
    if (!canView) return false;
  }
  return true;
}

function rowToRaw(row: Record<string, unknown>): {
  raw: RawSearchRow;
  memory: MemoryRow;
} | null {
  const memoryRaw = row.memory_json;
  let memory: MemoryRow | null = null;
  if (typeof memoryRaw === "string") {
    try {
      memory = JSON.parse(memoryRaw) as MemoryRow;
    } catch {
      memory = null;
    }
  } else if (memoryRaw && typeof memoryRaw === "object") {
    memory = memoryRaw as MemoryRow;
  }
  if (!memory) return null;
  const distance = Number(row.distance);
  const raw: RawSearchRow = {
    chunk_id: String(row.chunk_id ?? ""),
    memory_id: String(row.memory_id ?? memory.id),
    content: String(row.content ?? ""),
    chunk_index: Number(row.chunk_index ?? 0),
    similarity: Number.isFinite(distance) ? distance : 0,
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
    last_accessed_at: null,
    access_count: 0,
    tier: "zilliz",
  };
  return { raw, memory };
}

/** Semantic search over the mirrored chunks. Best-effort by design. */
export async function searchMirroredMemory(
  query: SearchQuery,
): Promise<RawSearchRow[]> {
  if (!isZillizConfigured()) return [];
  if (!Array.isArray(query.embedding) || query.embedding.length === 0) {
    return [];
  }
  await ensureCollection();
  const config = requireConfig();
  const limit = Math.max(1, Math.min(16_384, Math.floor(query.topK)));
  const response = await zillizPost("/v2/vectordb/entities/search", {
    collectionName: config.collection,
    data: [query.embedding],
    annsField: "embedding",
    filter: visibilityExpression(query),
    limit,
    outputFields: SEARCH_OUTPUT_FIELDS,
  });
  const rows = Array.isArray(response.data)
    ? response.data as Record<string, unknown>[]
    : [];
  const results: RawSearchRow[] = [];
  for (const row of rows) {
    const mapped = rowToRaw(row);
    if (!mapped) continue;
    if (!matchesFilters(mapped.memory, query)) continue;
    results.push(mapped.raw);
  }
  return results;
}

export async function zillizUsage(): Promise<{
  provider: string;
  configured: boolean;
  collection: string | null;
  entities: number | null;
  error?: string;
} | null> {
  if (!isZillizConfigured()) return null;
  const config = requireConfig();
  try {
    await ensureCollection();
    const response = await zillizPost("/v2/vectordb/entities/query", {
      collectionName: config.collection,
      filter: "",
      outputFields: ["count(*)"],
    });
    const first = Array.isArray(response.data)
      ? response.data[0] as Record<string, unknown> | undefined
      : undefined;
    const count = Number(
      first?.["count(*)"] ?? first?.count ?? NaN,
    );
    return {
      provider: "zilliz",
      configured: true,
      collection: config.collection,
      entities: Number.isFinite(count) ? count : null,
    };
  } catch (err) {
    return {
      provider: "zilliz",
      configured: true,
      collection: config.collection,
      entities: null,
      error: errorMessage(err),
    };
  }
}

async function deleteChunksByIds(ids: string[]): Promise<void> {
  if (ids.length === 0) return;
  await ensureCollection();
  const config = requireConfig();
  for (let i = 0; i < ids.length; i += 100) {
    const batch = ids.slice(i, i + 100);
    await zillizPost("/v2/vectordb/entities/delete", {
      collectionName: config.collection,
      filter: `chunk_id in [${
        batch.map((id) => `"${safeLiteral(id)}"`).join(", ")
      }]`,
    });
  }
}

function parseMemory(row: Record<string, unknown>): MemoryRow | null {
  const raw = row.memory_json;
  if (typeof raw === "string") {
    try {
      return JSON.parse(raw) as MemoryRow;
    } catch {
      return null;
    }
  }
  if (raw && typeof raw === "object") return raw as MemoryRow;
  return null;
}

/** Zilliz/Milvus implementation of the memory tier contract. */
export class ZillizTier implements MemoryTier {
  readonly name = "zilliz" as const;

  async insert(record: TierRecord): Promise<void> {
    await mirrorMemory(record);
  }

  async get(memoryId: string, ownerId: string): Promise<TierRecord | null> {
    await ensureCollection();
    const config = requireConfig();
    const response = await zillizPost("/v2/vectordb/entities/query", {
      collectionName: config.collection,
      filter: `memory_id == "${safeLiteral(memoryId)}" && owner_id == "${
        safeLiteral(ownerId)
      }"`,
      outputFields: [
        "chunk_id",
        "chunk_index",
        "content",
        "embedding",
        "memory_json",
      ],
      limit: 16_384,
    });
    const rows = Array.isArray(response.data)
      ? response.data as Record<string, unknown>[]
      : [];
    if (rows.length === 0) return null;
    const memory = parseMemory(rows[0]);
    if (!memory) return null;
    const chunks: ChunkRow[] = rows
      .sort((a, b) => Number(a.chunk_index ?? 0) - Number(b.chunk_index ?? 0))
      .map((row, index) => ({
        id: String(row.chunk_id ?? `${memory.id}-${index}`),
        memory_id: memory.id,
        owner_id: memory.owner_id,
        chunk_index: Number(row.chunk_index ?? index),
        content: String(row.content ?? ""),
        token_count: 0,
        embedding: Array.isArray(row.embedding)
          ? (row.embedding as unknown[]).map(Number)
          : [],
        metadata: {},
        created_at: memory.created_at,
      }));
    return { memory, chunks };
  }

  async update(memory: MemoryRow, chunks: ChunkRow[] | null): Promise<void> {
    const existing = await this.get(memory.id, memory.owner_id);
    const next = (chunks ?? existing?.chunks ?? [])
      .filter((chunk) => Array.isArray(chunk.embedding) && chunk.embedding.length > 0);
    if (next.length === 0) {
      await this.delete(memory.id, memory.owner_id);
      return;
    }
    await mirrorMemory({ memory, chunks: next });
    const keep = new Set(next.map((chunk) => chunk.id));
    const stale = (existing?.chunks ?? [])
      .map((chunk) => chunk.id)
      .filter((id) => !keep.has(id));
    await deleteChunksByIds(stale);
  }

  async delete(memoryId: string, ownerId: string): Promise<void> {
    await removeMirroredMemory(memoryId, ownerId);
  }

  async search(query: SearchQuery): Promise<RawSearchRow[]> {
    return await searchMirroredMemory(query);
  }
}

let zillizTierInstance: ZillizTier | null = null;

export function getZillizTier(): ZillizTier {
  if (!isZillizConfigured()) {
    throw new Error(
      "Zilliz is not configured: set ZILLIZ_ENDPOINT and ZILLIZ_API_KEY",
    );
  }
  if (!zillizTierInstance) zillizTierInstance = new ZillizTier();
  return zillizTierInstance;
}
