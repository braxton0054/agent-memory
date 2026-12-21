import { errorMessage, HttpError } from "./http.ts";
import { toEastAfricaDateTime, toEastAfricaIso } from "./time.ts";

const DEFAULT_BROWSER_URL = "https://api.browser.tinyfish.ai";
const DEFAULT_BROWSER_TIMEOUT_MS = 90_000;
const MIN_BROWSER_TIMEOUT_SECONDS = 5;
const MAX_BROWSER_TIMEOUT_SECONDS = 86_400;
const MAX_URL_CHARS = 2048;
const MAX_PROXY_FIELD_CHARS = 1024;
const MAX_SESSION_ID_CHARS = 128;
const MAX_CURSOR_CHARS = 512;
const MAX_LIST_LIMIT = 100;
const DEFAULT_LIST_LIMIT = 20;
const MAX_LIST_WINDOW_MS = 31 * 24 * 60 * 60 * 1000;
const CLIENT_NAME = "universal-ai-memory-layer";
const CLIENT_VERSION = "1.0.2";

export interface TinyBrowserConfig {
  apiKey: string;
  browserUrl: string;
  timeoutMs: number;
}

export interface TinyBrowserCreateInput {
  url?: unknown;
  timeout_seconds?: unknown;
  proxy_config?: unknown;
}

export interface TinyBrowserListInput {
  start_after?: unknown;
  end_before?: unknown;
  limit?: unknown;
  cursor?: unknown;
}

function timeoutSetting(): number {
  const raw = Deno.env.get("TINYFISH_BROWSER_TIMEOUT_MS")?.trim();
  const parsed = raw ? Number(raw) : NaN;
  return Number.isFinite(parsed) && parsed >= 5_000 && parsed <= 150_000
    ? Math.floor(parsed)
    : DEFAULT_BROWSER_TIMEOUT_MS;
}

export function getTinyBrowserConfig(): TinyBrowserConfig {
  const rawUrl = Deno.env.get("TINYFISH_BROWSER_URL")?.trim() ||
    DEFAULT_BROWSER_URL;
  return {
    apiKey: Deno.env.get("TINYFISH_API_KEY")?.trim() ?? "",
    browserUrl: rawUrl.replace(/\/+$/, ""),
    timeoutMs: timeoutSetting(),
  };
}

export function isTinyBrowserConfigured(): boolean {
  return Boolean(getTinyBrowserConfig().apiKey);
}

function requireTinyBrowserConfig(): TinyBrowserConfig {
  const config = getTinyBrowserConfig();
  if (!config.apiKey) {
    throw new HttpError(
      503,
      "TinyFish browser is not configured: set TINYFISH_API_KEY on the API function",
    );
  }
  return config;
}

function isBlank(value: unknown): boolean {
  return value === undefined || value === null ||
    (typeof value === "string" && value.trim() === "");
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

function parseOptionalUrl(value: unknown): string | undefined {
  if (isBlank(value)) return undefined;
  if (typeof value !== "string") {
    throw new HttpError(400, "`url` must be a string");
  }
  const text = value.trim();
  if (text.length > MAX_URL_CHARS) {
    throw new HttpError(400, `\`url\` must be at most ${MAX_URL_CHARS} characters`);
  }
  if (/\s/.test(text)) {
    throw new HttpError(400, "`url` must not contain whitespace");
  }
  if (text === "about:blank") return text;

  let candidate = text;
  if (!/^[A-Za-z][A-Za-z0-9+.-]*:/.test(candidate)) {
    if (!/^[A-Za-z0-9.-]+(?::\d+)?(?:\/.*)?$/.test(candidate)) {
      throw new HttpError(400, "`url` must be a valid http(s) URL or about:blank");
    }
    candidate = `https://${candidate}`;
  }
  let parsed: URL;
  try {
    parsed = new URL(candidate);
  } catch {
    throw new HttpError(400, "`url` must be a valid http(s) URL or about:blank");
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw new HttpError(400, "`url` must be a valid http(s) URL or about:blank");
  }
  return parsed.toString();
}

function parseProxyUrl(value: unknown): string {
  if (typeof value !== "string" || !value.trim()) {
    throw new HttpError(400, "`proxy_config.url` is required when type=custom");
  }
  const text = value.trim();
  if (text.length > MAX_URL_CHARS || /\s/.test(text)) {
    throw new HttpError(400, "`proxy_config.url` must be a valid http(s) proxy URL");
  }
  let parsed: URL;
  try {
    parsed = new URL(text);
  } catch {
    throw new HttpError(400, "`proxy_config.url` must be a valid http(s) proxy URL");
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw new HttpError(400, "`proxy_config.url` must be a valid http(s) proxy URL");
  }
  return text;
}

function parseOptionalText(
  value: unknown,
  name: string,
  maxChars: number,
  trim = true,
): string | undefined {
  if (isBlank(value)) return undefined;
  if (typeof value !== "string") {
    throw new HttpError(400, `\`${name}\` must be a string`);
  }
  const text = trim ? value.trim() : value;
  if (text.length > maxChars) {
    throw new HttpError(400, `\`${name}\` must be at most ${maxChars} characters`);
  }
  return text;
}

interface ProxyConfig {
  enabled?: boolean;
  type?: "tinyfish" | "custom";
  country_code?: string;
  url?: string;
  username?: string;
  password?: string;
}

function parseProxyConfig(value: unknown): ProxyConfig | undefined {
  if (isBlank(value)) return undefined;
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new HttpError(400, "`proxy_config` must be an object");
  }
  const raw = value as Record<string, unknown>;
  const allowed = new Set([
    "enabled",
    "type",
    "country_code",
    "url",
    "username",
    "password",
  ]);
  for (const key of Object.keys(raw)) {
    if (!allowed.has(key)) {
      throw new HttpError(
        400,
        `Unknown proxy_config field: ${key}. Allowed: enabled, type, country_code, url, username, password`,
      );
    }
  }

  const out: ProxyConfig = {};
  if (raw.enabled !== undefined && raw.enabled !== null) {
    if (typeof raw.enabled !== "boolean") {
      throw new HttpError(400, "`proxy_config.enabled` must be a boolean");
    }
    out.enabled = raw.enabled;
  }

  if (raw.type !== undefined && raw.type !== null && raw.type !== "") {
    if (typeof raw.type !== "string") {
      throw new HttpError(400, "`proxy_config.type` must be tinyfish or custom");
    }
    const type = raw.type.trim().toLowerCase();
    if (type !== "tinyfish" && type !== "custom") {
      throw new HttpError(400, "`proxy_config.type` must be tinyfish or custom");
    }
    out.type = type;
  }

  if (!isBlank(raw.country_code)) {
    if (typeof raw.country_code !== "string") {
      throw new HttpError(
        400,
        "`proxy_config.country_code` must be a 2-letter country code",
      );
    }
    const code = raw.country_code.trim();
    if (!/^[A-Za-z]{2}$/.test(code)) {
      throw new HttpError(
        400,
        "`proxy_config.country_code` must be a 2-letter country code",
      );
    }
    out.country_code = code.toUpperCase();
  }

  const hasUrl = !isBlank(raw.url);
  if (hasUrl) {
    out.url = parseProxyUrl(raw.url);
  } else if (out.type === "custom") {
    throw new HttpError(
      400,
      "`proxy_config.url` is required when proxy_config.type=custom",
    );
  }

  if (out.type === "custom" && out.country_code) {
    throw new HttpError(
      400,
      "`proxy_config.country_code` is not allowed when proxy_config.type=custom",
    );
  }
  if (out.url && out.type !== "custom") {
    throw new HttpError(
      400,
      "`proxy_config.url` requires proxy_config.type=custom",
    );
  }

  const username = parseOptionalText(
    raw.username,
    "proxy_config.username",
    MAX_PROXY_FIELD_CHARS,
    false,
  );
  if (username !== undefined) out.username = username;
  const password = parseOptionalText(
    raw.password,
    "proxy_config.password",
    MAX_PROXY_FIELD_CHARS,
    false,
  );
  if (password !== undefined) out.password = password;
  if ((username !== undefined || password !== undefined) && out.type !== "custom") {
    throw new HttpError(
      400,
      "`proxy_config.username`/`proxy_config.password` require proxy_config.type=custom",
    );
  }

  return Object.keys(out).length > 0 ? out : undefined;
}

function parseSessionId(value: unknown): string {
  if (typeof value !== "string" || !value.trim()) {
    throw new HttpError(400, "`session_id` is required");
  }
  const id = value.trim();
  if (id.length > MAX_SESSION_ID_CHARS) {
    throw new HttpError(
      400,
      `\`session_id\` must be at most ${MAX_SESSION_ID_CHARS} characters`,
    );
  }
  if (!/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(id)) {
    throw new HttpError(400, "`session_id` contains invalid characters");
  }
  return id;
}

function parseTimestamp(
  value: unknown,
  name: string,
): number | undefined {
  if (isBlank(value)) return undefined;
  if (typeof value !== "string") {
    throw new HttpError(400, `\`${name}\` must be an ISO-8601 timestamp`);
  }
  const text = value.trim();
  if (!/(Z|[+-]\d{2}:?\d{2})$/i.test(text)) {
    throw new HttpError(
      400,
      `\`${name}\` must be an ISO-8601 timestamp with a timezone`,
    );
  }
  const ms = Date.parse(text);
  if (!Number.isFinite(ms)) {
    throw new HttpError(400, `\`${name}\` must be a valid ISO-8601 timestamp`);
  }
  return ms;
}

function upstreamError(raw: string): { code: string | null; message: string | null } {
  try {
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed === "object") {
      const row = parsed as Record<string, unknown>;
      const nested = row.error;
      if (nested && typeof nested === "object" && !Array.isArray(nested)) {
        const err = nested as Record<string, unknown>;
        return {
          code: typeof err.code === "string" ? err.code : null,
          message: typeof err.message === "string"
            ? err.message.trim().slice(0, 300)
            : null,
        };
      }
      if (typeof nested === "string" && nested.trim()) {
        return { code: null, message: nested.trim().slice(0, 300) };
      }
      for (const key of ["message", "detail"]) {
        const value = row[key];
        if (typeof value === "string" && value.trim()) {
          return { code: null, message: value.trim().slice(0, 300) };
        }
      }
    }
  } catch {
    // Fall back to plain text below.
  }
  const text = raw.replace(/\s+/g, " ").trim();
  return { code: null, message: text ? text.slice(0, 300) : null };
}

function upstreamDetail(
  action: string,
  status: number,
  raw: string,
): string {
  const parsed = upstreamError(raw);
  const prefix = parsed.code ? `${parsed.code}: ` : "";
  const message = parsed.message ? `${prefix}${parsed.message}` : "";
  return message ? `: ${message}` : ` (HTTP ${status})`;
}

async function browserFetch(
  config: TinyBrowserConfig,
  action: string,
  path: string,
  init: RequestInit,
): Promise<{ response: Response; raw: string; latencyMs: number }> {
  const started = Date.now();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), config.timeoutMs);
  let response: Response;
  try {
    response = await fetch(`${config.browserUrl}${path}`, {
      ...init,
      headers: {
        "X-API-Key": config.apiKey,
        "Accept": "application/json",
        "X-TF-Client-Name": CLIENT_NAME,
        "X-TF-Client-Version": CLIENT_VERSION,
        ...(init.headers as Record<string, string> | undefined),
      },
      signal: controller.signal,
    });
  } catch (err) {
    if (controller.signal.aborted) {
      throw new HttpError(
        504,
        `TinyFish browser ${action} timed out after ${config.timeoutMs}ms`,
      );
    }
    throw new HttpError(
      502,
      `TinyFish browser ${action} failed: ${errorMessage(err)}`,
    );
  } finally {
    clearTimeout(timer);
  }

  let raw = "";
  try {
    raw = await response.text();
  } catch (err) {
    if (controller.signal.aborted) {
      throw new HttpError(
        504,
        `TinyFish browser ${action} timed out after ${config.timeoutMs}ms`,
      );
    }
    throw new HttpError(
      502,
      `TinyFish browser ${action} response failed: ${errorMessage(err)}`,
    );
  }
  return { response, raw, latencyMs: Date.now() - started };
}

function throwUpstreamError(
  action: string,
  response: Response,
  raw: string,
  allowNotFound = false,
): never {
  const status = response.status;
  const detail = upstreamDetail(action, status, raw);
  if (status === 401 || status === 403) {
    throw new HttpError(
      502,
      "TinyFish authentication failed: check the TINYFISH_API_KEY secret",
    );
  }
  if (status === 402) {
    throw new HttpError(402, `TinyFish credits insufficient${detail}`);
  }
  if (status === 429) {
    const retryAfter = response.headers.get("retry-after");
    throw new HttpError(
      429,
      `TinyFish browser rate limit reached${
        retryAfter ? ` (retry after ${retryAfter}s)` : ""
      }`,
    );
  }
  if (status === 400 || status === 422) {
    throw new HttpError(
      400,
      `TinyFish browser rejected the ${action} request${detail}`,
    );
  }
  if (status === 404 && allowNotFound) {
    throw new HttpError(
      404,
      `TinyFish browser session not found (or not owned by this API key)${detail}`,
    );
  }
  if (status === 504) {
    throw new HttpError(504, `TinyFish browser ${action} timed out${detail}`);
  }
  throw new HttpError(
    502,
    `TinyFish browser ${action} failed${detail}`,
  );
}

function parseJsonObject(raw: string, action: string): Record<string, unknown> {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new HttpError(
      502,
      `TinyFish returned an invalid JSON response for browser ${action}`,
    );
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new HttpError(
      502,
      `TinyFish returned an unexpected response for browser ${action}`,
    );
  }
  return parsed as Record<string, unknown>;
}

export async function tinybrowserCreate(
  input: TinyBrowserCreateInput,
): Promise<Record<string, unknown>> {
  const config = requireTinyBrowserConfig();
  const parsedUrl = parseOptionalUrl(input.url);
  // The provider rejects an explicit about:blank start URL; omitting `url`
  // already starts the session on about:blank.
  const url = parsedUrl === "about:blank" ? undefined : parsedUrl;
  const timeoutSeconds = parseInteger(
    input.timeout_seconds,
    "timeout_seconds",
    MIN_BROWSER_TIMEOUT_SECONDS,
    MAX_BROWSER_TIMEOUT_SECONDS,
  );
  const proxyConfig = parseProxyConfig(input.proxy_config);

  const payload: Record<string, unknown> = {};
  if (url !== undefined) payload.url = url;
  if (timeoutSeconds !== undefined) payload.timeout_seconds = timeoutSeconds;
  if (proxyConfig !== undefined) payload.proxy_config = proxyConfig;

  const { response, raw, latencyMs } = await browserFetch(
    config,
    "create",
    "",
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    },
  );
  if (!response.ok) {
    throwUpstreamError("create", response, raw);
  }
  const data = parseJsonObject(raw, "create");
  const sessionId = typeof data.session_id === "string"
    ? data.session_id.trim()
    : "";
  const cdpUrl = typeof data.cdp_url === "string" ? data.cdp_url.trim() : "";
  const baseUrl = typeof data.base_url === "string"
    ? data.base_url.trim()
    : "";
  if (!sessionId || !cdpUrl || !baseUrl) {
    throw new HttpError(
      502,
      "TinyFish returned an incomplete browser session response",
    );
  }

  const proxySummary: Record<string, unknown> = {};
  if (proxyConfig) {
    if (proxyConfig.enabled !== undefined) {
      proxySummary.enabled = proxyConfig.enabled;
    }
    proxySummary.type = proxyConfig.type ?? "tinyfish";
    if (proxyConfig.country_code) {
      proxySummary.country_code = proxyConfig.country_code;
    }
    if (proxyConfig.type === "custom") proxySummary.custom = true;
  } else {
    proxySummary.type = "tinyfish";
    proxySummary.country_code = "US";
  }

  return {
    provider: "tinyfish",
    service: "tinybrowser",
    session_id: sessionId,
    cdp_url: cdpUrl,
    base_url: baseUrl,
    start_url: url ?? "about:blank",
    timeout_seconds: timeoutSeconds ?? null,
    proxy: proxySummary,
    connect: {
      protocol: "cdp",
      websocket: cdpUrl,
      playwright: "chromium.connectOverCDP(cdp_url)",
      note:
        "Connect with Playwright/Puppeteer over CDP. Sessions are isolated; use browser_close or DELETE /browser/session/{session_id} when done.",
    },
    latency_ms: latencyMs,
    request_id: response.headers.get("x-request-id") ??
      (typeof data.request_id === "string" ? data.request_id : null),
    created_at: new Date().toISOString(),
  };
}

export async function tinybrowserClose(
  sessionIdRaw: unknown,
): Promise<Record<string, unknown>> {
  const config = requireTinyBrowserConfig();
  const sessionId = parseSessionId(sessionIdRaw);
  const { response, raw, latencyMs } = await browserFetch(
    config,
    "close",
    `/${encodeURIComponent(sessionId)}`,
    {
      method: "DELETE",
      headers: {},
    },
  );
  if (!response.ok) {
    throwUpstreamError("close", response, raw, true);
  }
  return {
    provider: "tinyfish",
    service: "tinybrowser",
    session_id: sessionId,
    closed: true,
    status: "terminated",
    latency_ms: latencyMs,
    request_id: response.headers.get("x-request-id"),
    closed_at: new Date().toISOString(),
  };
}

export async function tinybrowserList(
  input: TinyBrowserListInput,
): Promise<Record<string, unknown>> {
  const config = requireTinyBrowserConfig();
  const startRaw = parseTimestamp(input.start_after, "start_after");
  const endRaw = parseTimestamp(input.end_before, "end_before");
  const endMs = endRaw ?? Date.now();
  const startMs = startRaw ??
    endMs - (MAX_LIST_WINDOW_MS - 60_000);
  if (startMs >= endMs) {
    throw new HttpError(400, "`start_after` must be before `end_before`");
  }
  if (endMs - startMs > MAX_LIST_WINDOW_MS) {
    throw new HttpError(
      400,
      "`start_after` and `end_before` must be within a 31-day window",
    );
  }
  const limit = parseInteger(input.limit, "limit", 1, MAX_LIST_LIMIT) ??
    DEFAULT_LIST_LIMIT;
  const cursor = isBlank(input.cursor)
    ? undefined
    : parseOptionalText(input.cursor, "cursor", MAX_CURSOR_CHARS);

  const params = new URLSearchParams({
    start_after: new Date(startMs).toISOString(),
    end_before: new Date(endMs).toISOString(),
    limit: String(limit),
  });
  if (cursor) params.set("cursor", cursor);

  const { response, raw, latencyMs } = await browserFetch(
    config,
    "list",
    `/runs?${params.toString()}`,
    { method: "GET", headers: {} },
  );
  if (!response.ok) {
    throwUpstreamError("list", response, raw);
  }
  const data = parseJsonObject(raw, "list");
  const rawItems = Array.isArray(data.items) ? data.items : [];
  const items = rawItems.filter((item): item is Record<string, unknown> =>
    Boolean(item) && typeof item === "object" && !Array.isArray(item)
  );
  const startIso = new Date(startMs).toISOString();
  const endIso = new Date(endMs).toISOString();
  return {
    provider: "tinyfish",
    service: "tinybrowser",
    window: {
      start_after: toEastAfricaIso(startIso),
      start_after_eat: toEastAfricaDateTime(startIso),
      end_before: toEastAfricaIso(endIso),
      end_before_eat: toEastAfricaDateTime(endIso),
    },
    count: items.length,
    items,
    owner: typeof data.owner === "string" ? data.owner : "me",
    next_cursor: typeof data.next_cursor === "string" ? data.next_cursor : null,
    has_more: data.has_more === true,
    latency_ms: latencyMs,
    request_id: response.headers.get("x-request-id"),
    retrieved_at: new Date().toISOString(),
  };
}

export function tinybrowserStatus(): Record<string, unknown> {
  const config = getTinyBrowserConfig();
  return {
    provider: "tinyfish",
    service: "tinybrowser",
    configured: Boolean(config.apiKey),
    browser_url: config.browserUrl,
    timeout_ms: config.timeoutMs,
    defaults: {
      start_url: "about:blank",
      proxy: { type: "tinyfish", country_code: "US" },
      list_limit: DEFAULT_LIST_LIMIT,
      list_window_days: 31,
    },
    limits: {
      timeout_seconds_min: MIN_BROWSER_TIMEOUT_SECONDS,
      timeout_seconds_max: MAX_BROWSER_TIMEOUT_SECONDS,
      max_url_chars: MAX_URL_CHARS,
      list_limit_min: 1,
      list_limit_max: MAX_LIST_LIMIT,
      max_list_window_days: 31,
    },
    supported_proxy_types: ["tinyfish", "custom"],
    endpoints: {
      create: "/browser/session",
      list: "/browser/sessions",
      close: "/browser/session/{session_id}",
      close_body: "/browser/session/close",
      status: "/browser/status",
    },
    connect: {
      protocol: "cdp",
      playwright: "chromium.connectOverCDP(cdp_url)",
    },
  };
}
