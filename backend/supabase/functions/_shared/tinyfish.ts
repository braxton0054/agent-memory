import { errorMessage, HttpError } from "./http.ts";

const DEFAULT_SEARCH_URL = "https://api.search.tinyfish.ai";
const DEFAULT_TIMEOUT_MS = 30_000;
const DEFAULT_LIMIT = 10;
const MAX_LIMIT = 50;
const MAX_TEXT_CHARS = 2000;
const MAX_DOMAINS_CHARS = 1000;
const MAX_RECENCY_MINUTES = 5_256_000;
const MAX_PAGE = 10;
const DOMAIN_TYPES = ["web", "news", "research_paper"] as const;

export interface TinyFishConfig {
  apiKey: string;
  searchUrl: string;
  timeoutMs: number;
}

export interface TinyFishSearchInput {
  query?: unknown;
  purpose?: unknown;
  location?: unknown;
  language?: unknown;
  include_domains?: unknown;
  exclude_domains?: unknown;
  recency_minutes?: unknown;
  after_date?: unknown;
  before_date?: unknown;
  domain_type?: unknown;
  pub_year_min?: unknown;
  pub_year_max?: unknown;
  page?: unknown;
  limit?: unknown;
}

export interface TinyFishSearchResult {
  provider: "tinyfish";
  query: string;
  domain_type: string;
  page: number;
  count: number;
  total_results: number;
  results: Record<string, unknown>[];
  latency_ms: number;
  request_id: string | null;
  searched_at: string;
  rate_limit: {
    limit: number | null;
    remaining: number | null;
    reset: number | null;
  };
}

function timeoutSetting(): number {
  const raw = Deno.env.get("TINYFISH_TIMEOUT_MS")?.trim();
  const parsed = raw ? Number(raw) : NaN;
  return Number.isFinite(parsed) && parsed >= 1_000 && parsed <= 120_000
    ? Math.floor(parsed)
    : DEFAULT_TIMEOUT_MS;
}

export function getTinyFishConfig(): TinyFishConfig {
  const rawUrl = Deno.env.get("TINYFISH_SEARCH_URL")?.trim() ||
    DEFAULT_SEARCH_URL;
  return {
    apiKey: Deno.env.get("TINYFISH_API_KEY")?.trim() ?? "",
    searchUrl: rawUrl.replace(/\/+$/, ""),
    timeoutMs: timeoutSetting(),
  };
}

export function isTinyFishConfigured(): boolean {
  return Boolean(getTinyFishConfig().apiKey);
}

function requireTinyFishConfig(): TinyFishConfig {
  const config = getTinyFishConfig();
  if (!config.apiKey) {
    throw new HttpError(
      503,
      "TinyFish web search is not configured: set TINYFISH_API_KEY on the API function",
    );
  }
  return config;
}

function isBlank(value: unknown): boolean {
  return value === undefined || value === null ||
    (typeof value === "string" && value.trim() === "");
}

function parseText(
  value: unknown,
  name: string,
  maxChars: number,
): string | undefined {
  if (isBlank(value)) return undefined;
  if (typeof value !== "string") {
    throw new HttpError(400, `\`${name}\` must be a string`);
  }
  const text = value.trim();
  if (text.length > maxChars) {
    throw new HttpError(
      400,
      `\`${name}\` must be at most ${maxChars} characters`,
    );
  }
  return text;
}

function parseInteger(
  value: unknown,
  name: string,
  min: number,
  max: number,
): number | undefined {
  if (isBlank(value)) return undefined;
  const num = typeof value === "number"
    ? value
    : typeof value === "string" && /^-?\d+$/.test(value.trim())
    ? Number(value.trim())
    : NaN;
  if (!Number.isInteger(num)) {
    throw new HttpError(400, `\`${name}\` must be an integer`);
  }
  if (num < min || num > max) {
    throw new HttpError(
      400,
      `\`${name}\` must be between ${min} and ${max}`,
    );
  }
  return num;
}

function parseDomains(value: unknown, name: string): string | undefined {
  if (isBlank(value)) return undefined;
  let parts: string[];
  if (Array.isArray(value)) {
    parts = value.map((item) => {
      if (typeof item !== "string") {
        throw new HttpError(400, `\`${name}\` must be a string or string[]`);
      }
      return item.trim();
    });
  } else if (typeof value === "string") {
    parts = value.split(",").map((item) => item.trim());
  } else {
    throw new HttpError(400, `\`${name}\` must be a string or string[]`);
  }
  parts = parts.filter(Boolean);
  if (parts.length === 0) return undefined;
  for (const part of parts) {
    if (/\s/.test(part) || part.length > 253) {
      throw new HttpError(
        400,
        `\`${name}\` contains an invalid domain: ${part}`,
      );
    }
  }
  const joined = parts.join(",");
  if (joined.length > MAX_DOMAINS_CHARS) {
    throw new HttpError(
      400,
      `\`${name}\` must be at most ${MAX_DOMAINS_CHARS} characters`,
    );
  }
  return joined;
}

function parseDate(value: unknown, name: string): string | undefined {
  if (isBlank(value)) return undefined;
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value.trim())) {
    throw new HttpError(400, `\`${name}\` must be YYYY-MM-DD`);
  }
  const date = value.trim();
  const parsed = new Date(`${date}T00:00:00Z`);
  if (
    Number.isNaN(parsed.getTime()) ||
    parsed.toISOString().slice(0, 10) !== date
  ) {
    throw new HttpError(400, `\`${name}\` is not a valid calendar date`);
  }
  return date;
}

function headerNumber(headers: Headers, name: string): number | null {
  const raw = headers.get(name);
  if (!raw) return null;
  const num = Number(raw);
  return Number.isFinite(num) ? num : null;
}

function upstreamErrorText(raw: string): string | null {
  try {
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed === "object") {
      const row = parsed as Record<string, unknown>;
      for (const key of ["error", "message", "detail"]) {
        const value = row[key];
        if (typeof value === "string" && value.trim()) {
          return value.trim().slice(0, 300);
        }
      }
    }
  } catch {
    // Fall back to plain text below.
  }
  const text = raw.replace(/\s+/g, " ").trim();
  return text ? text.slice(0, 300) : null;
}

export async function tinyfishSearch(
  input: TinyFishSearchInput,
): Promise<TinyFishSearchResult> {
  const config = requireTinyFishConfig();

  const query = parseText(input.query, "query", MAX_TEXT_CHARS);
  if (!query) throw new HttpError(400, "`query` is required");

  const purpose = parseText(input.purpose, "purpose", MAX_TEXT_CHARS);
  let location: string | undefined;
  if (!isBlank(input.location)) {
    if (typeof input.location !== "string") {
      throw new HttpError(400, "`location` must be a 2-letter country code");
    }
    const raw = input.location.trim();
    if (!/^[A-Za-z]{2}$/.test(raw)) {
      throw new HttpError(400, "`location` must be a 2-letter country code");
    }
    location = raw.toUpperCase();
  }
  let language: string | undefined;
  if (!isBlank(input.language)) {
    if (typeof input.language !== "string") {
      throw new HttpError(400, "`language` must be a language code");
    }
    const raw = input.language.trim();
    if (!/^[A-Za-z]{2,3}(?:-[A-Za-z0-9]{2,8})?$/.test(raw)) {
      throw new HttpError(400, "`language` must be a language code like en or fr");
    }
    language = raw.toLowerCase();
  }

  const includeDomains = parseDomains(
    input.include_domains,
    "include_domains",
  );
  const excludeDomains = parseDomains(
    input.exclude_domains,
    "exclude_domains",
  );
  if (
    (includeDomains?.length ?? 0) + (excludeDomains?.length ?? 0) >
      MAX_DOMAINS_CHARS
  ) {
    throw new HttpError(
      400,
      "`include_domains` and `exclude_domains` together must be at most 1000 characters",
    );
  }

  const recencyMinutes = parseInteger(
    input.recency_minutes,
    "recency_minutes",
    1,
    MAX_RECENCY_MINUTES,
  );
  const afterDate = parseDate(input.after_date, "after_date");
  const beforeDate = parseDate(input.before_date, "before_date");
  if (recencyMinutes !== undefined && (afterDate || beforeDate)) {
    throw new HttpError(
      400,
      "`recency_minutes` cannot be combined with `after_date` or `before_date`",
    );
  }
  if (afterDate && beforeDate && afterDate > beforeDate) {
    throw new HttpError(
      400,
      "`after_date` must be less than or equal to `before_date`",
    );
  }

  let domainType: string | undefined;
  if (!isBlank(input.domain_type)) {
    if (typeof input.domain_type !== "string") {
      throw new HttpError(
        400,
        "`domain_type` must be one of: web, news, research_paper",
      );
    }
    const raw = input.domain_type.trim().toLowerCase();
    if (!(DOMAIN_TYPES as readonly string[]).includes(raw)) {
      throw new HttpError(
        400,
        "`domain_type` must be one of: web, news, research_paper",
      );
    }
    domainType = raw;
  }

  const pubYearMin = parseInteger(input.pub_year_min, "pub_year_min", 0, 9999);
  const pubYearMax = parseInteger(input.pub_year_max, "pub_year_max", 0, 9999);
  if (
    pubYearMin !== undefined || pubYearMax !== undefined
  ) {
    if (domainType !== "research_paper") {
      throw new HttpError(
        400,
        "`pub_year_min`/`pub_year_max` are only supported with domain_type=research_paper",
      );
    }
  }
  if (
    pubYearMin !== undefined && pubYearMax !== undefined &&
    pubYearMin > pubYearMax
  ) {
    throw new HttpError(
      400,
      "`pub_year_min` must be less than or equal to `pub_year_max`",
    );
  }
  if (
    domainType === "research_paper" &&
    (recencyMinutes !== undefined || afterDate || beforeDate)
  ) {
    throw new HttpError(
      400,
      "Date filters are not supported with domain_type=research_paper; use pub_year_min/pub_year_max",
    );
  }

  const page = parseInteger(input.page, "page", 0, MAX_PAGE);
  const limit = parseInteger(input.limit, "limit", 1, MAX_LIMIT) ??
    DEFAULT_LIMIT;

  const params = new URLSearchParams({ query });
  if (purpose) params.set("purpose", purpose);
  if (location) params.set("location", location);
  if (language) params.set("language", language);
  if (includeDomains) params.set("include_domains", includeDomains);
  if (excludeDomains) params.set("exclude_domains", excludeDomains);
  if (recencyMinutes !== undefined) {
    params.set("recency_minutes", String(recencyMinutes));
  }
  if (afterDate) params.set("after_date", afterDate);
  if (beforeDate) params.set("before_date", beforeDate);
  if (domainType) params.set("domain_type", domainType);
  if (pubYearMin !== undefined) params.set("pub_year_min", String(pubYearMin));
  if (pubYearMax !== undefined) params.set("pub_year_max", String(pubYearMax));
  if (page !== undefined) params.set("page", String(page));

  const url = `${config.searchUrl}?${params.toString()}`;
  const started = Date.now();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), config.timeoutMs);
  let response: Response;
  try {
    response = await fetch(url, {
      method: "GET",
      headers: {
        "X-API-Key": config.apiKey,
        "Accept": "application/json",
        "X-TF-Client-Name": "universal-ai-memory-layer",
        "X-TF-Client-Version": "1.0.2",
      },
      signal: controller.signal,
    });
  } catch (err) {
    if (controller.signal.aborted) {
      throw new HttpError(
        504,
        `TinyFish search timed out after ${config.timeoutMs}ms`,
      );
    }
    throw new HttpError(
      502,
      `TinyFish search failed: ${errorMessage(err)}`,
    );
  } finally {
    clearTimeout(timer);
  }

  const raw = await response.text();
  const latencyMs = Date.now() - started;
  const requestId = response.headers.get("x-request-id");

  if (!response.ok) {
    const upstream = upstreamErrorText(raw);
    if (response.status === 401 || response.status === 403) {
      throw new HttpError(
        502,
        "TinyFish authentication failed: check the TINYFISH_API_KEY secret",
      );
    }
    if (response.status === 429) {
      const retryAfter = response.headers.get("retry-after");
      throw new HttpError(
        429,
        `TinyFish rate limit reached${
          retryAfter ? ` (retry after ${retryAfter}s)` : ""
        }`,
      );
    }
    if (response.status === 400 || response.status === 422) {
      throw new HttpError(
        400,
        `TinyFish rejected the search request${
          upstream ? `: ${upstream}` : ""
        }`,
      );
    }
    throw new HttpError(
      502,
      `TinyFish search failed (HTTP ${response.status})${
        upstream ? `: ${upstream}` : ""
      }`,
    );
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new HttpError(502, "TinyFish returned an invalid JSON response");
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new HttpError(502, "TinyFish returned an unexpected response");
  }
  const data = parsed as Record<string, unknown>;
  const rawResults = Array.isArray(data.results) ? data.results : [];
  const results = rawResults
    .filter((item): item is Record<string, unknown> =>
      Boolean(item) && typeof item === "object" && !Array.isArray(item)
    )
    .slice(0, limit);
  const totalResults = Number(data.total_results ?? rawResults.length);

  return {
    provider: "tinyfish",
    query: typeof data.query === "string" ? data.query : query,
    domain_type: domainType ?? "web",
    page: Number.isFinite(Number(data.page))
      ? Number(data.page)
      : (page ?? 0),
    count: results.length,
    total_results: Number.isFinite(totalResults)
      ? totalResults
      : rawResults.length,
    results,
    latency_ms: latencyMs,
    request_id: requestId,
    searched_at: new Date().toISOString(),
    rate_limit: {
      limit: headerNumber(response.headers, "x-ratelimit-limit"),
      remaining: headerNumber(response.headers, "x-ratelimit-remaining"),
      reset: headerNumber(response.headers, "x-ratelimit-reset"),
    },
  };
}

export function tinyfishStatus(): Record<string, unknown> {
  const config = getTinyFishConfig();
  return {
    provider: "tinyfish",
    configured: Boolean(config.apiKey),
    search_url: config.searchUrl,
    timeout_ms: config.timeoutMs,
    defaults: {
      domain_type: "web",
      location: "US",
      language: "en",
      page: 0,
      limit: DEFAULT_LIMIT,
    },
    limits: {
      max_query_chars: MAX_TEXT_CHARS,
      max_domains_chars: MAX_DOMAINS_CHARS,
      max_recency_minutes: MAX_RECENCY_MINUTES,
      max_page: MAX_PAGE,
      max_results_per_page: MAX_LIMIT,
    },
    supported_domain_types: [...DOMAIN_TYPES],
    endpoints: {
      search: "/web/search",
      status: "/web/status",
    },
  };
}
