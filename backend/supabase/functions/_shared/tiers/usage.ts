import type {
  AgentUsage,
  MemoryUsageBreakdown,
  UsageStats,
  UsageTypeBreakdown,
} from "./types.ts";

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value)
    ? value as Record<string, unknown>
    : {};
}

function numberValue(value: unknown): number {
  const num = Number(value ?? 0);
  return Number.isFinite(num) ? num : 0;
}

function optionalString(value: unknown): string | null {
  return value === undefined || value === null ? null : String(value);
}

function numberMap(raw: unknown): Record<string, number> {
  const input = asRecord(raw);
  const out: Record<string, number> = {};
  for (const [key, value] of Object.entries(input)) {
    out[key] = numberValue(value);
  }
  return out;
}

export function emptyMemoryBreakdown(total = 0): MemoryUsageBreakdown {
  return {
    total,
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
  };
}

export function normalizeMemoryBreakdown(
  raw: unknown,
  fallbackTotal = 0,
): MemoryUsageBreakdown {
  const input = asRecord(raw);
  const byTypeRaw = asRecord(input.by_type);
  const by_type: Record<string, UsageTypeBreakdown> = {};
  for (const [type, rawBreakdown] of Object.entries(byTypeRaw)) {
    const entry = asRecord(rawBreakdown);
    by_type[type] = {
      count: numberValue(entry.count),
      chunks: numberValue(entry.chunks),
      text_bytes: numberValue(entry.text_bytes),
      raw_file_bytes: numberValue(entry.raw_file_bytes),
      summary_bytes: numberValue(entry.summary_bytes),
    };
  }
  return {
    total: input.total === undefined
      ? fallbackTotal
      : numberValue(input.total),
    by_type,
    by_status: numberMap(input.by_status),
    file_statuses: numberMap(input.file_statuses),
    raw_file_count: numberValue(input.raw_file_count),
    raw_file_bytes: numberValue(input.raw_file_bytes),
    text_bytes: numberValue(input.text_bytes),
    summary_bytes: numberValue(input.summary_bytes),
    chunk_text_bytes: numberValue(input.chunk_text_bytes),
    chunk_tokens: numberValue(input.chunk_tokens),
    vector_bytes: numberValue(input.vector_bytes),
    latest_memory_at: optionalString(input.latest_memory_at),
    latest_memory_updated_at: optionalString(input.latest_memory_updated_at),
    latest_chunk_at: optionalString(input.latest_chunk_at),
  };
}

export function normalizeAgentUsage(raw: unknown): AgentUsage[] {
  if (!Array.isArray(raw)) return [];
  return raw.filter((item) => item && typeof item === "object").map((item) => {
    const row = item as Record<string, unknown>;
    return {
      agent_id: row.agent_id == null ? null : String(row.agent_id),
      agent_name: String(row.agent_name ?? "unknown-agent"),
      status: String(row.status ?? "unknown"),
      memories: numberValue(row.memories),
      chunks: numberValue(row.chunks),
      text_bytes: numberValue(row.text_bytes),
      raw_file_bytes: numberValue(row.raw_file_bytes),
      summary_bytes: numberValue(row.summary_bytes),
      total_bytes: numberValue(row.total_bytes),
      latest_memory_at: optionalString(row.latest_memory_at),
    };
  });
}

function latestIso(a: string | null, b: string | null): string | null {
  if (!a) return b;
  if (!b) return a;
  const ta = Date.parse(a);
  const tb = Date.parse(b);
  if (!Number.isFinite(ta)) return b;
  if (!Number.isFinite(tb)) return a;
  return ta >= tb ? a : b;
}

export function mergeMemoryBreakdowns(
  breakdowns: MemoryUsageBreakdown[],
): MemoryUsageBreakdown {
  const out = emptyMemoryBreakdown(0);
  for (const breakdown of breakdowns) {
    out.total += breakdown.total;
    out.raw_file_count += breakdown.raw_file_count;
    out.raw_file_bytes += breakdown.raw_file_bytes;
    out.text_bytes += breakdown.text_bytes;
    out.summary_bytes += breakdown.summary_bytes;
    out.chunk_text_bytes += breakdown.chunk_text_bytes;
    out.chunk_tokens += breakdown.chunk_tokens;
    out.vector_bytes += breakdown.vector_bytes;
    out.latest_memory_at = latestIso(
      out.latest_memory_at,
      breakdown.latest_memory_at,
    );
    out.latest_memory_updated_at = latestIso(
      out.latest_memory_updated_at,
      breakdown.latest_memory_updated_at,
    );
    out.latest_chunk_at = latestIso(
      out.latest_chunk_at,
      breakdown.latest_chunk_at,
    );
    for (const [type, entry] of Object.entries(breakdown.by_type)) {
      const current = out.by_type[type] ?? {
        count: 0,
        chunks: 0,
        text_bytes: 0,
        raw_file_bytes: 0,
        summary_bytes: 0,
      };
      out.by_type[type] = {
        count: current.count + entry.count,
        chunks: current.chunks + entry.chunks,
        text_bytes: current.text_bytes + entry.text_bytes,
        raw_file_bytes: current.raw_file_bytes + entry.raw_file_bytes,
        summary_bytes: current.summary_bytes + entry.summary_bytes,
      };
    }
    for (const [status, count] of Object.entries(breakdown.by_status)) {
      out.by_status[status] = (out.by_status[status] ?? 0) + count;
    }
    for (const [status, count] of Object.entries(breakdown.file_statuses)) {
      out.file_statuses[status] = (out.file_statuses[status] ?? 0) + count;
    }
  }
  return out;
}

function round2(value: number): number {
  return Math.round(value * 100) / 100;
}

/** Human-friendly capacity math (bytes + MB + GB + utilization) for DB/storage UI. */
export function bytesCapacity(databaseBytes: number, limitBytes: number) {
  const used = Math.max(0, Number(databaseBytes) || 0);
  const limit = Math.max(0, Number(limitBytes) || 0);
  const free = Math.max(0, limit - used);
  const utilization = limit > 0 ? used / limit : 0;
  const mb = (bytes: number) => round2(bytes / 1_048_576);
  const gb = (bytes: number) => round2(bytes / 1_073_741_824);
  return {
    database_bytes: used,
    limit_bytes: limit,
    free_bytes: free,
    utilization,
    utilization_percent: round2(utilization * 100),
    used_mb: mb(used),
    limit_mb: mb(limit),
    free_mb: mb(free),
    used_gb: gb(used),
    limit_gb: gb(limit),
    free_gb: gb(free),
  };
}

export function emptyUsageStats(totalMemories = 0): UsageStats {
  return {
    database_bytes: 0,
    tables_bytes: 0,
    memories: totalMemories,
    chunks: 0,
    agents: 0,
    tier_counts: {},
    memory_breakdown: emptyMemoryBreakdown(totalMemories),
    by_agent: [],
  };
}
