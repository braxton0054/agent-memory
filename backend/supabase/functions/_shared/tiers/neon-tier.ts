import { neon } from "npm:@neondatabase/serverless@1.2.2";
import { HttpError } from "../http.ts";
import {
  normalizeChunkRow,
  normalizeMemoryRow,
  normalizeRawSearchRow,
} from "./supabase-tier.ts";
import type {
  ChunkRow,
  MemoryRow,
  MemoryTier,
  RawSearchRow,
  SearchQuery,
  TierRecord,
  UsageStats,
} from "./types.ts";

const CHUNK_INSERT_BATCH = 100;

type NeonSql = {
  query(
    text: string,
    params?: unknown[],
  ): Promise<Record<string, unknown>[]>;
};

const MEMORY_COLUMNS = [
  "id",
  "owner_id",
  "created_by_agent_id",
  "created_at",
  "last_updated_by_agent_id",
  "updated_at",
  "source",
  "session_id",
  "task_id",
  "visibility",
  "allowed_agent_ids",
  "type",
  "title",
  "content",
  "summary",
  "tags",
  "metadata",
  "subject",
  "superseded_by",
  "external_id",
  "content_hash",
  "s3_bucket",
  "s3_key",
  "etag",
  "mime_type",
  "size_bytes",
  "status",
  "error",
  "chunk_count",
  "last_confirmed",
  "stale_after",
] as const;

function memoryValues(memory: MemoryRow): unknown[] {
  return MEMORY_COLUMNS.map((column) => {
    const value = memory[column];
    return value === undefined ? null : value;
  });
}

function vectorLiteral(vector: number[]): string {
  return `[${vector.join(",")}]`;
}

export class NeonTier implements MemoryTier {
  readonly name = "neon" as const;
  private readonly sql: NeonSql;

  constructor(connectionString: string) {
    this.sql = neon(connectionString) as unknown as NeonSql;
  }

  async insert(record: TierRecord): Promise<void> {
    const columns = MEMORY_COLUMNS.join(", ");
    const placeholders = MEMORY_COLUMNS.map((_, i) => `$${i + 1}`).join(", ");
    try {
      await this.sql.query(
        `insert into public.memories (${columns}) values (${placeholders})`,
        memoryValues(record.memory),
      );
    } catch (err) {
      throw new HttpError(
        500,
        `Neon insert memory failed: ${
          err instanceof Error ? err.message : String(err)
        }`,
      );
    }

    try {
      await this.insertChunks(record.chunks);
    } catch (err) {
      await this.sql
        .query(
          "delete from public.memories where id = $1::uuid and owner_id = $2",
          [record.memory.id, record.memory.owner_id],
        )
        .catch(() => {});
      throw err;
    }
  }

  private async insertChunks(chunks: ChunkRow[]): Promise<void> {
    for (let start = 0; start < chunks.length; start += CHUNK_INSERT_BATCH) {
      const batch = chunks.slice(start, start + CHUNK_INSERT_BATCH);
      const values: unknown[] = [];
      const rows: string[] = [];
      let p = 1;
      for (const chunk of batch) {
        rows.push(
          `($${p++}::uuid, $${p++}::uuid, $${p++}::text, $${p++}::integer, $${p}::text, $${
            p + 1
          }::integer, $${p + 2}::extensions.vector, $${p + 3}::jsonb, $${p + 4}::timestamptz)`,
        );
        p += 5;
        values.push(
          chunk.id,
          chunk.memory_id,
          chunk.owner_id,
          chunk.chunk_index,
          chunk.content,
          chunk.token_count,
          vectorLiteral(chunk.embedding),
          chunk.metadata,
          chunk.created_at,
        );
      }
      try {
        await this.sql.query(
          `insert into public.memory_chunks (
            id, memory_id, owner_id, chunk_index, content, token_count,
            embedding, metadata, created_at
          ) values ${rows.join(", ")}`,
          values,
        );
      } catch (err) {
        throw new HttpError(
          500,
          `Neon insert chunks failed: ${
            err instanceof Error ? err.message : String(err)
          }`,
        );
      }
    }
  }

  async get(memoryId: string, ownerId: string): Promise<TierRecord | null> {
    let memoryRows: Record<string, unknown>[];
    let chunkRows: Record<string, unknown>[];
    try {
      memoryRows = await this.sql.query(
        "select * from public.memories where id = $1::uuid and owner_id = $2 limit 1",
        [memoryId, ownerId],
      );
      if (memoryRows.length === 0) return null;
      chunkRows = await this.sql.query(
        `select id, memory_id, owner_id, chunk_index, content, token_count,
                embedding::text as embedding, metadata, created_at
           from public.memory_chunks
          where memory_id = $1::uuid and owner_id = $2
          order by chunk_index asc`,
        [memoryId, ownerId],
      );
    } catch (err) {
      throw new HttpError(
        500,
        `Neon get memory failed: ${
          err instanceof Error ? err.message : String(err)
        }`,
      );
    }
    return {
      memory: normalizeMemoryRow(memoryRows[0]),
      chunks: chunkRows.map(normalizeChunkRow),
    };
  }

  async update(memory: MemoryRow, chunks: ChunkRow[] | null): Promise<void> {
    const assignments = MEMORY_COLUMNS
      .filter((column) => column !== "id")
      .map((column, i) => `${column} = $${i + 1}`)
      .join(", ");
    const params = MEMORY_COLUMNS
      .filter((column) => column !== "id")
      .map((column) => {
        const value = memory[column];
        return value === undefined ? null : value;
      });
    // WHERE uses the next two placeholders after the assignments.
    const idParam = params.length + 1;
    const ownerParam = params.length + 2;
    try {
      await this.sql.query(
        `update public.memories set ${assignments}
          where id = $${idParam}::uuid and owner_id = $${ownerParam}`,
        [...params, memory.id, memory.owner_id],
      );
    } catch (err) {
      throw new HttpError(
        500,
        `Neon update memory failed: ${
          err instanceof Error ? err.message : String(err)
        }`,
      );
    }

    if (chunks !== null) {
      await this.sql.query(
        "delete from public.memory_chunks where memory_id = $1::uuid and owner_id = $2",
        [memory.id, memory.owner_id],
      );
      await this.insertChunks(chunks);
    }
  }

  async delete(memoryId: string, ownerId: string): Promise<void> {
    try {
      await this.sql.query(
        "delete from public.memories where id = $1::uuid and owner_id = $2",
        [memoryId, ownerId],
      );
    } catch (err) {
      throw new HttpError(
        500,
        `Neon delete memory failed: ${
          err instanceof Error ? err.message : String(err)
        }`,
      );
    }
  }

  async search(query: SearchQuery): Promise<RawSearchRow[]> {
    let rows: Record<string, unknown>[];
    try {
      rows = await this.sql.query(
        `select * from public.match_memory_chunks(
          $1::extensions.vector, $2::text, $3::uuid, $4::boolean, $5::integer,
          $6::double precision, $7::uuid, $8::text[], $9::text[],
          $10::timestamptz, $11::timestamptz, $12::uuid[], $13::text
        )`,
        [
          vectorLiteral(query.embedding),
          query.ownerId,
          query.viewerAgentId,
          query.isAdmin,
          query.topK,
          query.threshold,
          query.filters.agentId ?? null,
          query.filters.types?.length ? query.filters.types : null,
          query.filters.tags?.length ? query.filters.tags : null,
          query.filters.dateFrom ?? null,
          query.filters.dateTo ?? null,
          query.filters.memoryIds?.length ? query.filters.memoryIds : null,
          query.queryText ?? null,
        ],
      );
    } catch (err) {
      throw new HttpError(
        500,
        `Neon memory search failed: ${
          err instanceof Error ? err.message : String(err)
        }`,
      );
    }
    return rows.map((row) => ({
      ...normalizeRawSearchRow(row),
      tier: "neon" as const,
    }));
  }

  async searchKeyword(query: SearchQuery): Promise<RawSearchRow[]> {
    let rows: Record<string, unknown>[];
    try {
      rows = await this.sql.query(
        `select * from public.match_memory_chunks_keyword(
          $1::extensions.vector, $2::text, $3::text, $4::uuid, $5::boolean,
          $6::integer, $7::uuid, $8::text[], $9::text[], $10::timestamptz,
          $11::timestamptz, $12::uuid[]
        )`,
        [
          vectorLiteral(query.embedding),
          query.queryText ?? "",
          query.ownerId,
          query.viewerAgentId,
          query.isAdmin,
          query.topK,
          query.filters.agentId ?? null,
          query.filters.types?.length ? query.filters.types : null,
          query.filters.tags?.length ? query.filters.tags : null,
          query.filters.dateFrom ?? null,
          query.filters.dateTo ?? null,
          query.filters.memoryIds?.length ? query.filters.memoryIds : null,
        ],
      );
    } catch (err) {
      throw new HttpError(
        500,
        `Neon keyword search failed: ${
          err instanceof Error ? err.message : String(err)
        }`,
      );
    }
    return rows.map((row) => ({
      ...normalizeRawSearchRow(row),
      tier: "neon" as const,
    }));
  }

  async usageStats(): Promise<UsageStats> {
    try {
      const rows = await this.sql.query(
        `select
           pg_database_size(current_database())::bigint as database_bytes,
           coalesce((
             select sum(pg_total_relation_size(c.oid))::bigint
             from pg_class c
             join pg_namespace n on n.oid = c.relnamespace
             where n.nspname = 'public' and c.relkind in ('r', 'p', 'm')
           ), 0)::bigint as tables_bytes,
           (select count(*) from public.memories)::bigint as memories,
           (select count(*) from public.memory_chunks)::bigint as chunks`,
      );
      const row = rows[0] ?? {};
      const memories = Number(row.memories ?? 0);
      return {
        database_bytes: Number(row.database_bytes ?? 0),
        tables_bytes: Number(row.tables_bytes ?? 0),
        memories,
        chunks: Number(row.chunks ?? 0),
        agents: 0,
        tier_counts: {},
        memory_breakdown: {
          total: memories,
          by_type: {},
          by_status: {},
          file_statuses: {},
          raw_file_count: 0,
          raw_file_bytes: 0,
          text_bytes: 0,
          summary_bytes: 0,
          chunk_text_bytes: 0,
          chunk_tokens: 0,
          vector_bytes: 0,
          latest_memory_at: null,
          latest_memory_updated_at: null,
          latest_chunk_at: null,
        },
        by_agent: [],
      };
    } catch (err) {
      throw new HttpError(
        500,
        `Neon usage stats failed: ${
          err instanceof Error ? err.message : String(err)
        }`,
      );
    }
  }
}

let neonTierInstance: NeonTier | null = null;
let neonTierUrl = "";

export function isNeonConfigured(): boolean {
  return Boolean(Deno.env.get("NEON_DATABASE_URL")?.trim());
}

export function getNeonTier(): NeonTier | null {
  const url = Deno.env.get("NEON_DATABASE_URL")?.trim();
  if (!url) return null;
  if (!neonTierInstance || neonTierUrl !== url) {
    neonTierInstance = new NeonTier(url);
    neonTierUrl = url;
  }
  return neonTierInstance;
}
