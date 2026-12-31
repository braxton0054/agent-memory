import { sha256Hex, type AuthContext } from "./auth.ts";
import { addMemory, listMemoriesService } from "./memory-service.ts";
import {
  toEastAfricaDateTime,
  toEastAfricaIso,
} from "./time.ts";
import type { TinyFishSearchResult } from "./tinyfish.ts";

export const WEB_SEARCH_HISTORY_TAG = "search-history";
export const WEB_SEARCH_HISTORY_KIND = "web_search_history";

const TITLE_MAX = 300;
const SUMMARY_MAX = 4000;
const CONTENT_MAX = 60_000;
const SNIPPET_MAX = 800;
const METADATA_SNIPPET_MAX = 320;
const METADATA_RESULTS_MAX = 10;
const CONTENT_RESULTS_MAX = 20;
const FILTER_KEYS = [
  "purpose",
  "location",
  "language",
  "include_domains",
  "exclude_domains",
  "recency_minutes",
  "after_date",
  "before_date",
  "pub_year_min",
  "pub_year_max",
  "limit",
] as const;

export interface WebSearchHistoryPayload {
  title: string;
  content: string;
  summary: string;
  type: "document";
  visibility: "shared";
  source: "tool";
  tags: string[];
  metadata: Record<string, unknown>;
  external_id: string;
}

function trimText(value: string, max: number): string {
  const trimmed = value.trim();
  if (trimmed.length <= max) return trimmed;
  return `${trimmed.slice(0, Math.max(0, max - 1)).trimEnd()}…`;
}

function asText(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  const trimmed = value.trim();
  return trimmed ? trimmed : undefined;
}

function asFiniteNumber(value: unknown): number | undefined {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string" && value.trim() && Number.isFinite(Number(value))) {
    return Number(value);
  }
  return undefined;
}

function asStringList(value: unknown): string[] {
  if (Array.isArray(value)) {
    return value
      .filter((item): item is string => typeof item === "string")
      .map((item) => item.trim())
      .filter(Boolean);
  }
  if (typeof value === "string") {
    return value.split(/[\s,]+/).map((item) => item.trim()).filter(Boolean);
  }
  return [];
}

function normalizeFilters(input: Record<string, unknown>): Record<string, unknown> {
  const filters: Record<string, unknown> = {};
  for (const key of FILTER_KEYS) {
    const raw = input[key];
    if (raw === undefined || raw === null || raw === "") continue;
    if (key === "include_domains" || key === "exclude_domains") {
      const domains = asStringList(raw);
      if (domains.length > 0) filters[key] = domains.slice(0, 20);
      continue;
    }
    if (
      key === "recency_minutes" || key === "pub_year_min" ||
      key === "pub_year_max" || key === "limit"
    ) {
      const number = asFiniteNumber(raw);
      if (number !== undefined) filters[key] = number;
      continue;
    }
    if (typeof raw === "string" && raw.trim()) {
      filters[key] = trimText(raw, 300);
    }
  }
  return filters;
}

function resultMetadata(row: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  const position = asFiniteNumber(row.position);
  if (position !== undefined) out.position = position;
  for (const key of ["title", "url", "site_name", "publisher", "venue", "pdf_url"]) {
    const value = asText(row[key]);
    if (value) out[key] = key === "title" || key === "url" ? trimText(value, 500) : value;
  }
  const snippet = asText(row.snippet);
  if (snippet) out.snippet = trimText(snippet, METADATA_SNIPPET_MAX);
  for (const key of ["date", "year", "cited_by_count"]) {
    if (row[key] === undefined || row[key] === null || row[key] === "") continue;
    if (key === "date") {
      const value = asText(row[key]);
      if (value) out.date = value;
    } else {
      const value = asFiniteNumber(row[key]);
      if (value !== undefined) out[key] = value;
    }
  }
  if (Array.isArray(row.authors)) {
    const authors = row.authors
      .filter((author): author is string => typeof author === "string")
      .map((author) => author.trim())
      .filter(Boolean);
    if (authors.length > 0) out.authors = authors.slice(0, 12);
  }
  return out;
}

function buildContent(
  result: TinyFishSearchResult,
  filters: Record<string, unknown>,
  searchedAtEat: string,
): string {
  const lines: string[] = [
    "Web search history",
    `Query: ${result.query}`,
    `Domain: ${result.domain_type}`,
    `Searched: ${searchedAtEat} (${result.searched_at})`,
    `Page: ${result.page + 1}`,
    `Results on page: ${result.count}`,
    `Total results: ${result.total_results}`,
  ];
  const filterEntries = Object.entries(filters);
  if (filterEntries.length > 0) {
    lines.push("Filters:");
    for (const [key, value] of filterEntries) {
      lines.push(
        `- ${key}: ${Array.isArray(value) ? value.join(", ") : String(value)}`,
      );
    }
  }
  lines.push("", "Results:");
  if (result.results.length === 0) {
    lines.push("No results returned.");
  }
  const results = result.results.slice(0, CONTENT_RESULTS_MAX);
  results.forEach((row, index) => {
    const title = asText(row.title) ?? "Untitled result";
    const url = asText(row.url);
    const site = asText(row.site_name);
    const snippet = asText(row.snippet);
    const date = asText(row.date);
    lines.push("");
    lines.push(`${index + 1}. ${title}`);
    if (url) lines.push(`   URL: ${url}`);
    if (site) lines.push(`   Site: ${site}`);
    if (date) lines.push(`   Date: ${date}`);
    if (snippet) lines.push(`   Snippet: ${trimText(snippet, SNIPPET_MAX)}`);
  });

  const content = lines.join("\n").trim();
  if (content.length <= CONTENT_MAX) return content;
  return `${content.slice(0, CONTENT_MAX - 32).trimEnd()}\n\n[truncated]`;
}

export async function buildWebSearchHistoryPayload(
  result: TinyFishSearchResult,
  searchInput: Record<string, unknown> = {},
): Promise<WebSearchHistoryPayload> {
  const filters = normalizeFilters(searchInput);
  const searchedAtIso = toEastAfricaIso(result.searched_at);
  const searchedAtEat = toEastAfricaDateTime(result.searched_at);
  const query = result.query.trim();
  const displayQuery = query.replace(/\s+/g, " ");
  const normalizedQuery = displayQuery.toLocaleLowerCase();
  const pageSuffix = result.page > 0 ? ` (page ${result.page + 1})` : "";
  const title = trimText(
    `Web search: ${displayQuery}${pageSuffix}`,
    TITLE_MAX,
  );
  const summary = trimText(
    `Web search history for "${query}" in ${result.domain_type} — ${result.count} result${
      result.count === 1 ? "" : "s"
    } on page ${result.page + 1} (${searchedAtEat}).`,
    SUMMARY_MAX,
  );
  const tags = Array.from(new Set([
    WEB_SEARCH_HISTORY_TAG,
    "web-search",
    result.domain_type,
  ]));
  const topResults = result.results
    .slice(0, METADATA_RESULTS_MAX)
    .map(resultMetadata);
  const metadata: Record<string, unknown> = {
    kind: WEB_SEARCH_HISTORY_KIND,
    provider: result.provider,
    query,
    domain_type: result.domain_type,
    page: result.page,
    count: result.count,
    total_results: result.total_results,
    latency_ms: result.latency_ms,
    request_id: result.request_id,
    searched_at: result.searched_at,
    searched_at_eat: searchedAtEat,
    filters,
    results: topResults,
  };
  const fingerprint = await sha256Hex(JSON.stringify({
    query: normalizedQuery,
    domain_type: result.domain_type,
    page: result.page,
    filters,
  }));
  const externalId = `web-search:${result.domain_type}:${fingerprint.slice(0, 40)}`;

  return {
    title,
    content: buildContent(
      { ...result, searched_at: searchedAtIso },
      filters,
      searchedAtEat,
    ),
    summary,
    type: "document",
    visibility: "shared",
    source: "tool",
    tags,
    metadata,
    external_id: externalId,
  };
}

export async function saveWebSearchHistory(
  ctx: AuthContext,
  result: TinyFishSearchResult,
  searchInput: Record<string, unknown> = {},
) {
  const payload = await buildWebSearchHistoryPayload(result, searchInput);
  return await addMemory(ctx, payload);
}

export async function listWebSearchHistory(
  viewer: AuthContext,
  limit = 20,
) {
  const result = await listMemoriesService(viewer, {
    tags: [WEB_SEARCH_HISTORY_TAG],
    limit: 200,
    offset: 0,
  });
  const history = result.memories
    .filter((memory) => {
      const metadata = memory.metadata as Record<string, unknown> | undefined;
      return metadata?.kind === WEB_SEARCH_HISTORY_KIND;
    })
    .map((memory) => {
      const metadata = (memory.metadata ?? {}) as Record<string, unknown>;
      const filters = metadata.filters &&
          typeof metadata.filters === "object" &&
          !Array.isArray(metadata.filters)
        ? metadata.filters as Record<string, unknown>
        : {};
      return {
        memory_id: memory.memory_id,
        title: memory.title,
        summary: memory.summary,
        query: typeof metadata.query === "string"
          ? metadata.query
          : memory.title.replace(/^Web search:\s*/i, ""),
        domain_type: typeof metadata.domain_type === "string"
          ? metadata.domain_type
          : "web",
        page: asFiniteNumber(metadata.page) ?? 0,
        count: asFiniteNumber(metadata.count) ?? 0,
        total_results: asFiniteNumber(metadata.total_results) ?? 0,
        searched_at: typeof metadata.searched_at === "string"
          ? metadata.searched_at
          : memory.updated_at,
        filters,
        tags: memory.tags,
        created_at: memory.created_at,
        updated_at: memory.updated_at,
        created_by_agent_name: memory.created_by_agent_name,
      };
    })
    .sort((a, b) => Date.parse(b.updated_at) - Date.parse(a.updated_at))
    .slice(0, Math.max(1, Math.min(100, limit)));
  return {
    count: history.length,
    history,
  };
}
