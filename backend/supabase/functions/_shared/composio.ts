import { errorMessage, HttpError } from "./http.ts";
import { COMPOSIO_FULL_CATALOG } from "./composio-catalog.ts";

const DEFAULT_MCP_URL = "https://connect.composio.dev/mcp";
const DEFAULT_TIMEOUT_MS = 120_000;
const MAX_COMPOSIO_TOOLS = 50;
const MAX_SEARCH_QUERIES = 20;
const TOOLKIT_SLUG_RE = /^[a-z0-9_][a-z0-9_-]{0,99}$/;
const TOOL_SLUG_RE = /^[A-Z0-9][A-Z0-9_]{0,119}$/;
const ACCOUNT_ID_RE = /^[A-Za-z0-9][A-Za-z0-9_.:-]{0,199}$/;
const PROXY_METHODS = ["GET", "POST", "PUT", "DELETE", "PATCH", "HEAD"];

export interface ComposioApp {
  slug: string;
  name: string;
  category: string;
  description: string;
}

/** Curated apps shown in the frontend "Connect apps" screen. */
export const COMPOSIO_APP_CATALOG: ComposioApp[] = [
  {
    slug: "gmail",
    name: "Gmail",
    category: "Email",
    description: "Read, search, draft and send Gmail messages.",
  },
  {
    slug: "googlecalendar",
    name: "Google Calendar",
    category: "Calendar",
    description: "Create, update and list calendar events.",
  },
  {
    slug: "googledocs",
    name: "Google Docs",
    category: "Documents",
    description: "Create and edit Google Docs documents.",
  },
  {
    slug: "googledrive",
    name: "Google Drive",
    category: "Storage",
    description: "Search, upload and share Google Drive files.",
  },
  {
    slug: "googlesheets",
    name: "Google Sheets",
    category: "Spreadsheets",
    description: "Read, write and format Google Sheets rows.",
  },
  {
    slug: "googlebigquery",
    name: "Google BigQuery",
    category: "Data",
    description: "Run queries and manage BigQuery datasets.",
  },
  {
    slug: "google_search_console",
    name: "Google Search Console",
    category: "SEO",
    description: "Inspect sites, sitemaps and search analytics.",
  },
  {
    slug: "google_stitch",
    name: "Google Stitch",
    category: "Design",
    description: "Generate UI designs and frontend screens with Stitch.",
  },
  {
    slug: "github",
    name: "GitHub",
    category: "Developer",
    description: "Manage repos, issues, pull requests and files.",
  },
  {
    slug: "notion",
    name: "Notion",
    category: "Productivity",
    description: "Search, read and update Notion pages and databases.",
  },
  {
    slug: "linkedin",
    name: "LinkedIn",
    category: "Social",
    description: "Share posts and manage LinkedIn content.",
  },
  {
    slug: "youtube",
    name: "YouTube",
    category: "Video",
    description: "Search videos, playlists and channel data.",
  },
  {
    slug: "elevenlabs",
    name: "ElevenLabs",
    category: "Audio",
    description: "Generate speech, clone voices and list audio assets.",
  },
  {
    slug: "retellai",
    name: "Retell AI",
    category: "Voice",
    description: "Manage voice agents, calls and phone numbers.",
  },
  {
    slug: "slack",
    name: "Slack",
    category: "Communication",
    description: "Send messages, read channels and manage threads.",
  },
  {
    slug: "linear",
    name: "Linear",
    category: "Project management",
    description: "Create and track Linear issues and projects.",
  },
  {
    slug: "figma",
    name: "Figma",
    category: "Design",
    description: "Inspect files, comments and design components.",
  },
];

export interface ComposioConfig {
  apiKey: string;
  mcpUrl: string;
  timeoutMs: number;
}

function timeoutSetting(): number {
  const raw = Deno.env.get("COMPOSIO_TIMEOUT_MS")?.trim();
  const parsed = raw ? Number(raw) : NaN;
  return Number.isFinite(parsed) && parsed >= 1_000 && parsed <= 380_000
    ? Math.floor(parsed)
    : DEFAULT_TIMEOUT_MS;
}

export function getComposioConfig(): ComposioConfig {
  return {
    apiKey: Deno.env.get("COMPOSIO_CONSUMER_API_KEY")?.trim() ?? "",
    mcpUrl: Deno.env.get("COMPOSIO_MCP_URL")?.trim() || DEFAULT_MCP_URL,
    timeoutMs: timeoutSetting(),
  };
}

export function isComposioConfigured(): boolean {
  return Boolean(getComposioConfig().apiKey);
}

function requireComposioConfig(): ComposioConfig {
  const config = getComposioConfig();
  if (!config.apiKey) {
    throw new HttpError(
      503,
      "Composio is not configured: set COMPOSIO_CONSUMER_API_KEY on the API function",
    );
  }
  return config;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function truncate(value: string, max = 400): string {
  const compact = value.replace(/\s+/g, " ").trim();
  return compact.length > max ? `${compact.slice(0, max - 3)}...` : compact;
}

function isBlankValue(value: unknown): boolean {
  return value === undefined || value === null ||
    (typeof value === "string" && value.trim() === "");
}

function requiredText(value: unknown, name: string, maxLength: number): string {
  if (typeof value !== "string" || !value.trim()) {
    throw new HttpError(400, `\`${name}\` is required`);
  }
  const text = value.trim();
  if (text.length > maxLength) {
    throw new HttpError(400, `\`${name}\` must be at most ${maxLength} characters`);
  }
  return text;
}

function optionalText(
  value: unknown,
  name: string,
  maxLength: number,
): string | null {
  if (value === undefined || value === null) return null;
  if (typeof value !== "string") {
    throw new HttpError(400, `\`${name}\` must be a string`);
  }
  const text = value.trim();
  if (!text) return null;
  if (text.length > maxLength) {
    throw new HttpError(400, `\`${name}\` must be at most ${maxLength} characters`);
  }
  return text;
}

function boolValue(value: unknown, fallback: boolean, name: string): boolean {
  if (value === undefined || value === null || value === "") return fallback;
  if (typeof value === "boolean") return value;
  if (typeof value === "string") {
    const normalized = value.trim().toLowerCase();
    if (["true", "1", "yes", "on"].includes(normalized)) return true;
    if (["false", "0", "no", "off"].includes(normalized)) return false;
  }
  throw new HttpError(400, `\`${name}\` must be true or false`);
}

function plainObject(
  value: unknown,
  name: string,
  allowEmpty = true,
): Record<string, unknown> {
  if (value === undefined || value === null) {
    if (allowEmpty) return {};
    throw new HttpError(400, `\`${name}\` is required`);
  }
  if (!isRecord(value)) {
    throw new HttpError(400, `\`${name}\` must be an object`);
  }
  return value;
}

function toolkitName(value: unknown, name = "toolkit"): string {
  if (typeof value !== "string" || !value.trim()) {
    throw new HttpError(400, `\`${name}\` is required`);
  }
  const slug = value.trim().toLowerCase();
  if (!TOOLKIT_SLUG_RE.test(slug)) {
    throw new HttpError(
      400,
      `\`${name}\` must be a valid Composio toolkit slug (e.g. gmail, slack, github)`,
    );
  }
  return slug;
}

function normalizeToolkitList(
  value: unknown,
  name: string,
  required: boolean,
  max = MAX_COMPOSIO_TOOLS,
): string[] {
  if (isBlankValue(value)) {
    if (required) throw new HttpError(400, `\`${name}\` is required`);
    return [];
  }
  let items: unknown[];
  if (typeof value === "string") {
    items = value.split(",");
  } else if (Array.isArray(value)) {
    items = value;
  } else {
    throw new HttpError(400, `\`${name}\` must be a string or array of toolkit slugs`);
  }
  const slugs: string[] = [];
  const seen = new Set<string>();
  for (let i = 0; i < items.length; i++) {
    const item = items[i];
    if (typeof item !== "string" || !item.trim()) {
      throw new HttpError(400, `\`${name}\` entries must be non-empty strings`);
    }
    const slug = toolkitName(item, `${name}[${i}]`);
    if (seen.has(slug)) continue;
    seen.add(slug);
    slugs.push(slug);
  }
  if (!slugs.length) {
    if (required) throw new HttpError(400, `\`${name}\` must contain at least one toolkit`);
    return [];
  }
  if (slugs.length > max) {
    throw new HttpError(400, `\`${name}\` can contain at most ${max} toolkits`);
  }
  return slugs;
}

function toolSlugValue(value: unknown, name = "tool_slug"): string {
  if (typeof value !== "string" || !value.trim()) {
    throw new HttpError(400, `\`${name}\` is required`);
  }
  const slug = value.trim().toUpperCase();
  if (!TOOL_SLUG_RE.test(slug)) {
    throw new HttpError(
      400,
      `\`${name}\` must be a valid Composio tool slug (e.g. GMAIL_SEND_EMAIL)`,
    );
  }
  return slug;
}

function normalizeToolSlugList(value: unknown, name = "tool_slugs"): string[] {
  if (isBlankValue(value)) throw new HttpError(400, `\`${name}\` is required`);
  let items: unknown[];
  if (typeof value === "string") items = value.split(",");
  else if (Array.isArray(value)) items = value;
  else throw new HttpError(400, `\`${name}\` must be a string or array of tool slugs`);
  const slugs: string[] = [];
  const seen = new Set<string>();
  for (let i = 0; i < items.length; i++) {
    const item = items[i];
    if (typeof item !== "string" || !item.trim()) {
      throw new HttpError(400, `\`${name}\` entries must be non-empty strings`);
    }
    const slug = toolSlugValue(item, `${name}[${i}]`);
    if (seen.has(slug)) continue;
    seen.add(slug);
    slugs.push(slug);
  }
  if (!slugs.length) throw new HttpError(400, `\`${name}\` must contain at least one tool`);
  if (slugs.length > MAX_COMPOSIO_TOOLS) {
    throw new HttpError(400, `\`${name}\` can contain at most ${MAX_COMPOSIO_TOOLS} tools`);
  }
  return slugs;
}

function normalizeSchemaInclude(value: unknown): string[] | null {
  if (isBlankValue(value)) return null;
  let items: unknown[];
  if (typeof value === "string") items = value.split(",");
  else if (Array.isArray(value)) items = value;
  else throw new HttpError(400, "`include` must be an array of input_schema/output_schema");
  const allowed = ["input_schema", "output_schema"];
  const out: string[] = [];
  for (let i = 0; i < items.length; i++) {
    const item = items[i];
    if (typeof item !== "string") {
      throw new HttpError(400, `\`include[${i}]\` must be a string`);
    }
    const normalized = item.trim().toLowerCase();
    if (!allowed.includes(normalized)) {
      throw new HttpError(400, "`include` values must be input_schema or output_schema");
    }
    if (!out.includes(normalized)) out.push(normalized);
  }
  return out.length ? out : null;
}

function accountIdValue(value: unknown): string {
  if (typeof value !== "string" || !value.trim()) {
    throw new HttpError(400, "`account_id` is required");
  }
  const id = value.trim();
  if (!ACCOUNT_ID_RE.test(id)) {
    throw new HttpError(400, "`account_id` is not a valid Composio account id");
  }
  return id;
}

function sessionIdValue(value: unknown): string | null {
  return optionalText(value, "session_id", 200);
}

export interface ComposioEnvelope {
  successful: boolean;
  data: unknown;
  error: string | null;
  log_id: string | null;
  [key: string]: unknown;
}

interface JsonRpcMessage {
  jsonrpc?: string;
  id?: unknown;
  result?: unknown;
  error?: { code?: unknown; message?: unknown };
}

function parseEventStream(raw: string): JsonRpcMessage[] {
  const messages: JsonRpcMessage[] = [];
  let dataLines: string[] = [];
  const flush = () => {
    if (!dataLines.length) return;
    const payload = dataLines.join("\n").trim();
    dataLines = [];
    if (!payload || payload === "[DONE]") return;
    try {
      const parsed = JSON.parse(payload);
      if (Array.isArray(parsed)) messages.push(...parsed as JsonRpcMessage[]);
      else if (isRecord(parsed)) messages.push(parsed as JsonRpcMessage);
    } catch {
      // Ignore non-JSON event data.
    }
  };
  for (const line of raw.split(/\r?\n/)) {
    if (line.startsWith("data:")) dataLines.push(line.slice(5).trimStart());
    else if (line.trim() === "") flush();
  }
  flush();
  return messages;
}

function parseMcpMessages(raw: string, contentType: string): JsonRpcMessage[] {
  const trimmed = raw.trim();
  if (!trimmed) return [];
  if (contentType.includes("text/event-stream") || /^data:/m.test(trimmed)) {
    const messages = parseEventStream(trimmed);
    if (messages.length) return messages;
  }
  try {
    const parsed = JSON.parse(trimmed);
    if (Array.isArray(parsed)) return parsed as JsonRpcMessage[];
    if (isRecord(parsed)) return [parsed as JsonRpcMessage];
  } catch {
    const messages = parseEventStream(trimmed);
    if (messages.length) return messages;
  }
  throw new HttpError(
    502,
    `Composio MCP returned an unreadable response: ${truncate(trimmed, 300)}`,
  );
}

async function callComposioRpc(
  method: string,
  params: Record<string, unknown>,
  timeoutMsOverride?: number,
): Promise<Record<string, unknown>> {
  const config = requireComposioConfig();
  const rpcId = crypto.randomUUID();
  const timeoutMs = timeoutMsOverride ?? config.timeoutMs;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  let status = 0;
  let raw = "";
  let contentType = "";
  try {
    const res = await fetch(config.mcpUrl, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "Accept": "application/json, text/event-stream",
        "x-consumer-api-key": config.apiKey,
      },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: rpcId,
        method,
        params,
      }),
      signal: controller.signal,
    });
    status = res.status;
    contentType = res.headers.get("content-type") ?? "";
    raw = await res.text();
  } catch (err) {
    if (controller.signal.aborted) {
      throw new HttpError(
        504,
        `Composio request timed out after ${Math.round(timeoutMs / 1000)}s`,
      );
    }
    throw new HttpError(502, `Composio request failed: ${errorMessage(err)}`);
  } finally {
    clearTimeout(timer);
  }

  if (status < 200 || status >= 300) {
    throw new HttpError(
      502,
      `Composio MCP request failed with HTTP ${status}${
        raw.trim() ? `: ${truncate(raw, 300)}` : ""
      }`,
    );
  }

  const messages = parseMcpMessages(raw, contentType);
  const message = messages.find((m) => m && m.id === rpcId) ??
    messages.find((m) => m && (m.result !== undefined || m.error !== undefined)) ??
    messages[messages.length - 1];
  if (!message) {
    throw new HttpError(502, "Composio MCP returned no JSON-RPC message");
  }
  if (message.error) {
    const code = message.error.code !== undefined ? ` ${message.error.code}` : "";
    const msg = message.error.message !== undefined
      ? String(message.error.message)
      : "unknown error";
    throw new HttpError(502, `Composio MCP error${code}: ${msg}`);
  }

  const result = isRecord(message.result) ? message.result : null;
  if (!result) {
    throw new HttpError(502, "Composio MCP returned an empty result");
  }
  return result;
}

async function callComposioTool(
  toolName: string,
  args: Record<string, unknown>,
  timeoutMsOverride?: number,
): Promise<ComposioEnvelope> {
  const result = await callComposioRpc(
    "tools/call",
    { name: toolName, arguments: args },
    timeoutMsOverride,
  );
  const isError = result.isError === true;
  const content = Array.isArray(result.content)
    ? result.content.filter(isRecord)
    : [];
  const text = content
    .filter((c) => c.type === "text" && typeof c.text === "string")
    .map((c) => c.text as string)
    .join("\n")
    .trim();

  let parsed: unknown = null;
  if (text) {
    try {
      parsed = JSON.parse(text);
    } catch {
      parsed = null;
    }
  }

  if (isRecord(parsed)) {
    const envelope = parsed;
    const errorText = envelope.error === undefined || envelope.error === null
      ? null
      : typeof envelope.error === "string"
      ? envelope.error
      : JSON.stringify(envelope.error);
    if (isError || envelope.successful === false) {
      throw new HttpError(
        422,
        errorText ||
          (isError && text ? truncate(text, 500) : "Composio tool call failed"),
      );
    }
    return {
      ...envelope,
      successful: envelope.successful !== false,
      data: envelope.data ?? null,
      error: errorText,
      log_id: typeof envelope.log_id === "string" ? envelope.log_id : null,
    };
  }

  if (isError) {
    throw new HttpError(422, text ? truncate(text, 500) : "Composio tool call failed");
  }
  return {
    successful: true,
    data: text ? { text } : (result.structuredContent ?? {}),
    error: null,
    log_id: null,
  };
}

/**
 * Discover every connected toolkit. Composio MCP only lists connections per
 * toolkit, but its COMPOSIO_SEARCH_TOOLS tool description includes the user's
 * connected apps, so tools/list exposes the complete connected set.
 */
export async function composioConnectedToolkits(): Promise<string[]> {
  const result = await callComposioRpc("tools/list", {});
  const tools = Array.isArray(result.tools) ? result.tools : [];
  const searchTool = tools.find(
    (tool) => isRecord(tool) && tool.name === "COMPOSIO_SEARCH_TOOLS",
  );
  const description = isRecord(searchTool) && typeof searchTool.description === "string"
    ? searchTool.description
    : "";
  const match = /manually connected the apps:\s*([^.\n]+)/i.exec(description);
  if (!match) return [];
  const slugs = match[1]
    .split(",")
    .map((slug) => slug.trim().toLowerCase())
    .filter((slug) => TOOLKIT_SLUG_RE.test(slug));
  return [...new Set(slugs)];
}

function normalizeSearchQueryItem(item: unknown, index: number): Record<string, unknown> {
  if (typeof item === "string") {
    return { use_case: requiredText(item, `queries[${index}]`, 1_024) };
  }
  if (!isRecord(item)) {
    throw new HttpError(400, `\`queries[${index}]\` must be a string or object`);
  }
  const useCase = requiredText(
    item.use_case ?? item.useCase ?? item.query,
    `queries[${index}].use_case`,
    1_024,
  );
  const known = optionalText(
    item.known_fields ?? item.knownFields,
    `queries[${index}].known_fields`,
    2_000,
  );
  return known ? { use_case: useCase, known_fields: known } : { use_case: useCase };
}

function normalizeSearchQueries(
  queryRaw: unknown,
  queriesRaw: unknown,
  knownFieldsRaw: unknown,
): Record<string, unknown>[] {
  let items: unknown[];
  if (!isBlankValue(queriesRaw)) {
    if (Array.isArray(queriesRaw)) items = queriesRaw;
    else if (isRecord(queriesRaw) || typeof queriesRaw === "string") items = [queriesRaw];
    else throw new HttpError(400, "`queries` must be an array of queries");
    const normalized = items.map((item, index) => normalizeSearchQueryItem(item, index));
    if (!normalized.length) {
      throw new HttpError(400, "`queries` must contain at least one query");
    }
    if (normalized.length > MAX_SEARCH_QUERIES) {
      throw new HttpError(400, `\`queries\` can contain at most ${MAX_SEARCH_QUERIES} queries`);
    }
    return normalized;
  }
  if (isBlankValue(queryRaw)) {
    throw new HttpError(400, "`query` (or `queries`) is required");
  }
  if (Array.isArray(queryRaw)) {
    const normalized = queryRaw.map((item, index) => normalizeSearchQueryItem(item, index));
    if (!normalized.length) {
      throw new HttpError(400, "`query` must contain at least one query");
    }
    if (normalized.length > MAX_SEARCH_QUERIES) {
      throw new HttpError(400, `\`query\` can contain at most ${MAX_SEARCH_QUERIES} queries`);
    }
    return normalized;
  }
  const useCase = requiredText(queryRaw, "query", 1_024);
  const known = optionalText(knownFieldsRaw, "known_fields", 2_000);
  return [known ? { use_case: useCase, known_fields: known } : { use_case: useCase }];
}

export interface ComposioSearchInput {
  query?: unknown;
  queries?: unknown;
  known_fields?: unknown;
  session_id?: unknown;
  model?: unknown;
  search_strategy?: unknown;
}

export async function composioSearch(
  input: ComposioSearchInput,
): Promise<ComposioEnvelope> {
  const queries = normalizeSearchQueries(
    input.query,
    input.queries,
    input.known_fields,
  );
  const sessionId = sessionIdValue(input.session_id);
  const model = optionalText(input.model, "model", 120);
  const strategyRaw = optionalText(input.search_strategy, "search_strategy", 40);
  let searchStrategy: string | null = null;
  if (strategyRaw) {
    const normalized = strategyRaw.toLowerCase();
    if (!["auto", "tool_search"].includes(normalized)) {
      throw new HttpError(400, "`search_strategy` must be one of: auto, tool_search");
    }
    searchStrategy = normalized;
  }
  const args: Record<string, unknown> = {
    queries,
    session: sessionId ? { id: sessionId } : { generate_id: true },
  };
  if (model) args.model = model;
  if (searchStrategy) args.search_strategy = searchStrategy;

  const envelope = await callComposioTool("COMPOSIO_SEARCH_TOOLS", args);
  const data = isRecord(envelope.data) ? envelope.data : {};
  const session = isRecord(data.session) ? data.session : null;
  const returnedSessionId = session && typeof session.id === "string"
    ? session.id
    : sessionId;
  return { ...envelope, session_id: returnedSessionId };
}

export async function composioGetToolSchemas(input: {
  tool_slugs?: unknown;
  include?: unknown;
  session_id?: unknown;
}): Promise<ComposioEnvelope> {
  const toolSlugs = normalizeToolSlugList(input.tool_slugs);
  const include = normalizeSchemaInclude(input.include);
  const sessionId = sessionIdValue(input.session_id);
  const args: Record<string, unknown> = { tool_slugs: toolSlugs };
  if (include) args.include = include;
  if (sessionId) args.session_id = sessionId;
  return await callComposioTool("COMPOSIO_GET_TOOL_SCHEMAS", args);
}

function normalizeAccounts(raw: unknown): Array<Record<string, unknown>> {
  if (!Array.isArray(raw)) return [];
  return raw.filter(isRecord).map((account) => {
    const status = String(account.status ?? "").toLowerCase();
    return {
      ...account,
      status,
      alias: account.alias ?? null,
      connected: status === "active",
    };
  });
}

function normalizeManageEntry(
  toolkitFallback: string,
  raw: unknown,
): Record<string, unknown> {
  const entry = isRecord(raw) ? raw : {};
  const accounts = normalizeAccounts(entry.accounts);
  const activeAccounts = accounts.filter((a) => a.connected === true);
  const rawStatus = String(entry.status ?? "").toLowerCase();
  const hasFailure = rawStatus === "failed" ||
    accounts.some((a) => a.status === "failed");
  const hasRedirect = typeof entry.redirect_url === "string" &&
    entry.redirect_url.length > 0;
  const connected = activeAccounts.length > 0 ||
    (rawStatus === "active" && accounts.length === 0 && !hasFailure);
  let status = "not_connected";
  if (connected) status = "active";
  else if (hasFailure) status = "failed";
  else if (accounts.length > 0 || hasRedirect) status = "pending";

  const out: Record<string, unknown> = {
    toolkit: typeof entry.toolkit === "string" ? entry.toolkit : toolkitFallback,
    status,
    connected,
    has_active_connection: connected,
    raw_status: rawStatus || null,
    accounts,
    account_id: accounts[0]?.id ?? null,
    redirect_url: hasRedirect ? entry.redirect_url : null,
    instruction: typeof entry.instruction === "string" ? entry.instruction : null,
  };
  if (typeof entry.message === "string") out.message = entry.message;
  return out;
}

function firstString(...values: unknown[]): string | null {
  for (const value of values) {
    if (typeof value === "string" && value.trim()) return value.trim();
  }
  return null;
}

/** Keep only the fields agents need; upstream embeds user_info/calendar blobs. */
function compactAccount(account: Record<string, unknown>): Record<string, unknown> {
  const userInfo = isRecord(account.user_info) ? account.user_info : {};
  const username = firstString(
    account.username,
    account.user_name,
    account.userName,
    userInfo.username,
    userInfo.name,
    userInfo.display_name,
  );
  const email = firstString(
    account.email,
    account.email_address,
    userInfo.email,
  );
  const out: Record<string, unknown> = {
    id: account.id ?? null,
    alias: account.alias ?? null,
    status: account.status ?? null,
    connected: account.connected === true,
  };
  if (username) out.username = username;
  if (email) out.email = email;
  return out;
}

function compactToolkitEntry(
  entry: Record<string, unknown>,
): Record<string, unknown> {
  const accounts = Array.isArray(entry.accounts)
    ? entry.accounts.filter(isRecord).map(compactAccount)
    : [];
  const primary = accounts.find((account) => account.username || account.email) ??
    accounts[0] ?? {};
  return {
    toolkit: entry.toolkit ?? entry.slug ?? null,
    slug: entry.slug ?? entry.toolkit ?? null,
    name: entry.name ?? null,
    status: entry.status ?? null,
    connected: entry.connected === true,
    accounts_count: accounts.length,
    username: primary.username ?? null,
    email: primary.email ?? null,
    // Account details (including provider blobs like calendar data) are only
    // returned with verbose: true.
  };
}

function compactToolkits(
  toolkits: Array<Record<string, unknown>>,
): Array<Record<string, unknown>> {
  return toolkits.map(compactToolkitEntry);
}

interface ManageOutcome {
  envelope: ComposioEnvelope;
  toolkits: Array<Record<string, unknown>>;
  summary: Record<string, number>;
  message: string | null;
}

async function manageConnections(
  entries: Array<Record<string, unknown>>,
  sessionId: string | null,
): Promise<ManageOutcome> {
  const args: Record<string, unknown> = { toolkits: entries };
  if (sessionId) args.session_id = sessionId;
  const envelope = await callComposioTool("COMPOSIO_MANAGE_CONNECTIONS", args);
  const data = isRecord(envelope.data) ? envelope.data : {};
  const rawResults = isRecord(data.results) ? data.results : {};
  const requested = entries.map((entry) => String(entry.name ?? ""));
  const ordered = [...requested];
  for (const name of Object.keys(rawResults)) {
    if (!ordered.includes(name)) ordered.push(name);
  }
  const seen = new Set<string>();
  const toolkits: Array<Record<string, unknown>> = [];
  for (const name of ordered) {
    if (seen.has(name)) continue;
    seen.add(name);
    toolkits.push(normalizeManageEntry(name, rawResults[name]));
  }
  const summary = {
    total_toolkits: toolkits.length,
    active_connections: toolkits.filter((t) => t.connected === true).length,
    pending_connections: toolkits.filter((t) => t.status === "pending").length,
    failed_connections: toolkits.filter((t) => t.status === "failed").length,
    not_connected: toolkits.filter((t) => t.status === "not_connected").length,
  };
  return {
    envelope,
    toolkits,
    summary,
    message: typeof data.message === "string" ? data.message : null,
  };
}

export async function composioListConnections(input: {
  toolkits?: unknown;
  session_id?: unknown;
  verbose?: unknown;
}): Promise<Record<string, unknown>> {
  const slugs = normalizeToolkitList(input.toolkits, "toolkits", false);
  const verbose = boolValue(input.verbose, false, "verbose");
  const catalogBySlug = new Map(COMPOSIO_APP_CATALOG.map((app) => [app.slug, app]));
  const requested = slugs.length
    ? slugs
    : COMPOSIO_APP_CATALOG.map((app) => app.slug);
  const sessionId = sessionIdValue(input.session_id);
  const outcome = await manageConnections(
    requested.map((name) => ({ name, action: "list" })),
    sessionId,
  );
  const detailed = outcome.toolkits.map((entry) => {
    const app = catalogBySlug.get(String(entry.toolkit));
    return app
      ? {
        ...entry,
        name: app.name,
        category: app.category,
        description: app.description,
      }
      : entry;
  });
  const toolkits = verbose ? detailed : compactToolkits(detailed);
  return {
    successful: outcome.envelope.successful,
    message: outcome.message,
    toolkits,
    connections: toolkits,
    summary: outcome.summary,
    error: outcome.envelope.error,
    log_id: outcome.envelope.log_id,
    ...(verbose
      ? {}
      : {
        verbose: false,
        hint:
          "Compact view: toolkit, name, status, account count, username, email. Pass verbose:true for full upstream account data.",
      }),
  };
}

export interface ComposioConnectInput {
  toolkit?: unknown;
  toolkits?: unknown;
  alias?: unknown;
  session_id?: unknown;
}

interface ConnectEntry {
  name: string;
  alias: string | null;
}

function parseConnectEntries(input: ComposioConnectInput): ConnectEntry[] {
  const aliasRaw = optionalText(input.alias, "alias", 255);
  const raw = input.toolkits ?? input.toolkit;
  if (isBlankValue(raw)) {
    throw new HttpError(400, "`toolkit` (or `toolkits`) is required");
  }
  let entries: ConnectEntry[];
  if (Array.isArray(raw)) {
    if (!raw.length) {
      throw new HttpError(400, "`toolkits` must contain at least one toolkit");
    }
    entries = raw.map((item, index) => {
      if (typeof item === "string") {
        return { name: toolkitName(item, `toolkits[${index}]`), alias: null };
      }
      if (!isRecord(item)) {
        throw new HttpError(
          400,
          `\`toolkits[${index}]\` must be a toolkit slug or {name, alias}`,
        );
      }
      return {
        name: toolkitName(
          item.name ?? item.toolkit ?? item.slug,
          `toolkits[${index}].name`,
        ),
        alias: optionalText(item.alias, `toolkits[${index}].alias`, 255),
      };
    });
  } else {
    entries = [{ name: toolkitName(raw, "toolkit"), alias: aliasRaw }];
  }
  if (entries.length > MAX_COMPOSIO_TOOLS) {
    throw new HttpError(400, `\`toolkits\` can contain at most ${MAX_COMPOSIO_TOOLS} toolkits`);
  }
  if (aliasRaw && entries.length > 1) {
    throw new HttpError(400, "`alias` can only be used with a single toolkit");
  }
  const seen = new Set<string>();
  for (const entry of entries) {
    if (seen.has(entry.name)) {
      throw new HttpError(
        400,
        `Duplicate toolkit \`${entry.name}\`: each toolkit may appear once per call`,
      );
    }
    seen.add(entry.name);
  }
  return entries;
}

export async function composioConnect(
  input: ComposioConnectInput,
): Promise<Record<string, unknown>> {
  const entries = parseConnectEntries(input);
  const sessionId = sessionIdValue(input.session_id);
  const outcome = await manageConnections(
    entries.map((entry) => ({
      name: entry.name,
      action: "add",
      ...(entry.alias ? { alias: entry.alias } : {}),
    })),
    sessionId,
  );
  const base: Record<string, unknown> = {
    successful: outcome.envelope.successful,
    message: outcome.message,
    toolkits: outcome.toolkits,
    summary: outcome.summary,
    error: outcome.envelope.error,
    log_id: outcome.envelope.log_id,
  };
  if (outcome.toolkits.length === 1) {
    const only = outcome.toolkits[0];
    return {
      ...base,
      toolkit: only.toolkit,
      status: only.status,
      connected: only.connected,
      redirect_url: only.redirect_url,
      instruction: only.instruction,
      account_id: only.account_id,
      accounts: only.accounts,
    };
  }
  return base;
}

export async function composioRenameConnection(input: {
  toolkit?: unknown;
  account_id?: unknown;
  alias?: unknown;
  session_id?: unknown;
}): Promise<Record<string, unknown>> {
  const toolkit = toolkitName(input.toolkit, "toolkit");
  const accountId = accountIdValue(input.account_id);
  const alias = requiredText(input.alias, "alias", 255);
  const sessionId = sessionIdValue(input.session_id);
  const outcome = await manageConnections(
    [{ name: toolkit, action: "rename", account_id: accountId, alias }],
    sessionId,
  );
  const only = outcome.toolkits[0] ?? {};
  return {
    successful: outcome.envelope.successful,
    message: outcome.message,
    toolkit: only.toolkit ?? toolkit,
    status: only.status ?? "unknown",
    connected: only.connected === true,
    account_id: accountId,
    alias,
    accounts: only.accounts ?? [],
    instruction: only.instruction ?? null,
    summary: outcome.summary,
    error: outcome.envelope.error,
    log_id: outcome.envelope.log_id,
  };
}

export async function composioRemoveConnection(input: {
  toolkit?: unknown;
  account_id?: unknown;
  session_id?: unknown;
}): Promise<Record<string, unknown>> {
  const toolkit = toolkitName(input.toolkit, "toolkit");
  const accountId = accountIdValue(input.account_id);
  const sessionId = sessionIdValue(input.session_id);
  const outcome = await manageConnections(
    [{ name: toolkit, action: "remove", account_id: accountId }],
    sessionId,
  );
  const only = outcome.toolkits[0] ?? {};
  return {
    successful: outcome.envelope.successful,
    message: outcome.message,
    toolkit: only.toolkit ?? toolkit,
    status: only.status ?? "unknown",
    connected: only.connected === true,
    account_id: accountId,
    accounts: only.accounts ?? [],
    instruction: only.instruction ?? null,
    summary: outcome.summary,
    error: outcome.envelope.error,
    log_id: outcome.envelope.log_id,
  };
}

export async function composioWaitConnections(input: {
  toolkits?: unknown;
  mode?: unknown;
  session_id?: unknown;
}): Promise<Record<string, unknown>> {
  const slugs = normalizeToolkitList(input.toolkits, "toolkits", true);
  const modeRaw = optionalText(input.mode, "mode", 16);
  let mode = "any";
  if (modeRaw) {
    const normalized = modeRaw.toLowerCase();
    if (!["any", "all"].includes(normalized)) {
      throw new HttpError(400, "`mode` must be one of: any, all");
    }
    mode = normalized;
  }
  const sessionId = sessionIdValue(input.session_id);
  const args: Record<string, unknown> = { toolkits: slugs, mode };
  if (sessionId) args.session_id = sessionId;
  const envelope = await callComposioTool("COMPOSIO_WAIT_FOR_CONNECTIONS", args);
  const data = isRecord(envelope.data) ? envelope.data : {};
  const rawResults = isRecord(data.results) ? data.results : {};
  const toolkits = slugs.map((slug) => {
    const raw = isRecord(rawResults[slug]) ? rawResults[slug] : {};
    const rawStatus = String(raw.status ?? "unknown").toLowerCase();
    const connected = rawStatus === "active" || raw.has_active_connection === true;
    return {
      ...raw,
      toolkit: typeof raw.toolkit === "string" ? raw.toolkit : slug,
      status: rawStatus,
      connected,
      has_active_connection: connected,
    };
  });
  return {
    successful: envelope.successful,
    message: typeof data.message === "string" ? data.message : null,
    toolkits,
    error: envelope.error,
    log_id: envelope.log_id,
  };
}

function normalizeExecuteTool(item: unknown, index: number): Record<string, unknown> {
  if (!isRecord(item)) {
    throw new HttpError(400, `\`tools[${index}]\` must be an object`);
  }
  const slug = toolSlugValue(
    item.tool_slug ?? item.toolSlug ?? item.slug,
    `tools[${index}].tool_slug`,
  );
  const args = plainObject(
    item.arguments ?? item.args,
    `tools[${index}].arguments`,
  );
  const account = optionalText(item.account, `tools[${index}].account`, 200);
  const out: Record<string, unknown> = { tool_slug: slug, arguments: args };
  if (account) out.account = account;
  return out;
}

export interface ComposioExecuteInput {
  tool_slug?: unknown;
  arguments?: unknown;
  account?: unknown;
  tools?: unknown;
  thought?: unknown;
  sync_response_to_workbench?: unknown;
  current_step?: unknown;
  current_step_metric?: unknown;
  session_id?: unknown;
}

export async function composioExecute(
  input: ComposioExecuteInput,
): Promise<ComposioEnvelope> {
  let tools: Array<Record<string, unknown>>;
  const rawTools = input.tools;
  if (rawTools !== undefined && rawTools !== null && rawTools !== "") {
    const items = Array.isArray(rawTools)
      ? rawTools
      : isRecord(rawTools)
      ? [rawTools]
      : null;
    if (!items) {
      throw new HttpError(400, "`tools` must be an array of {tool_slug, arguments}");
    }
    if (!items.length) {
      throw new HttpError(400, "`tools` must contain at least one tool");
    }
    if (items.length > MAX_COMPOSIO_TOOLS) {
      throw new HttpError(400, `\`tools\` can contain at most ${MAX_COMPOSIO_TOOLS} tools`);
    }
    tools = items.map((item, index) => normalizeExecuteTool(item, index));
  } else if (!isBlankValue(input.tool_slug)) {
    const slug = toolSlugValue(input.tool_slug);
    const args = plainObject(input.arguments, "arguments");
    const account = optionalText(input.account, "account", 200);
    const tool: Record<string, unknown> = {
      tool_slug: slug,
      arguments: args,
    };
    if (account) tool.account = account;
    tools = [tool];
  } else {
    throw new HttpError(400, "`tool_slug` (or `tools`) is required");
  }

  const syncToWorkbench = boolValue(
    input.sync_response_to_workbench,
    false,
    "sync_response_to_workbench",
  );
  const thought = optionalText(input.thought, "thought", 1_000);
  const currentStep = optionalText(input.current_step, "current_step", 200);
  const currentStepMetric = optionalText(
    input.current_step_metric,
    "current_step_metric",
    200,
  );
  const sessionId = sessionIdValue(input.session_id);
  const args: Record<string, unknown> = {
    tools,
    sync_response_to_workbench: syncToWorkbench,
  };
  if (thought) args.thought = thought;
  if (currentStep) args.current_step = currentStep;
  if (currentStepMetric) args.current_step_metric = currentStepMetric;
  if (sessionId) args.session_id = sessionId;

  const envelope = await callComposioTool("COMPOSIO_MULTI_EXECUTE_TOOL", args);
  return await attachExecuteSummary(envelope, tools.length === 1 ? tools[0].tool_slug : null);
}

async function attachExecuteSummary(
  envelope: ComposioEnvelope,
  singleToolSlug: unknown,
): Promise<ComposioEnvelope> {
  const data = isRecord(envelope.data) ? envelope.data : {};
  const session = isRecord(data.session) ? data.session : null;
  const sessionId = session && typeof session.id === "string"
    ? session.id
    : undefined;
  const out: ComposioEnvelope = {
    ...envelope,
    ...(sessionId ? { session_id: sessionId } : {}),
  };
  if (singleToolSlug && Array.isArray(data.results) && data.results.length) {
    out.tool_slug = String(singleToolSlug);
    out.result = data.results[0];
  }
  return out;
}

function normalizeProxyParameters(
  raw: unknown,
): Array<Record<string, string>> | null {
  if (isBlankValue(raw)) return null;
  if (!Array.isArray(raw)) {
    throw new HttpError(400, "`parameters` must be an array of {name, value, type}");
  }
  if (raw.length > 50) {
    throw new HttpError(400, "`parameters` can contain at most 50 items");
  }
  return raw.map((item, index) => {
    if (!isRecord(item)) {
      throw new HttpError(400, `\`parameters[${index}]\` must be an object`);
    }
    const name = requiredText(item.name, `parameters[${index}].name`, 200);
    if (typeof item.value !== "string") {
      throw new HttpError(400, `\`parameters[${index}].value\` must be a string`);
    }
    if (item.value.length > 4_000) {
      throw new HttpError(
        400,
        `\`parameters[${index}].value\` must be at most 4000 characters`,
      );
    }
    const type = requiredText(item.type, `parameters[${index}].type`, 16)
      .toLowerCase();
    if (!["header", "query"].includes(type)) {
      throw new HttpError(
        400,
        `\`parameters[${index}].type\` must be header or query`,
      );
    }
    return { name, value: item.value, type };
  });
}

export async function composioProxyExecute(input: {
  toolkit_slug?: unknown;
  toolkit?: unknown;
  endpoint?: unknown;
  method?: unknown;
  body?: unknown;
  parameters?: unknown;
}): Promise<ComposioEnvelope> {
  const toolkitSlug = toolkitName(
    input.toolkit_slug ?? input.toolkit,
    "toolkit_slug",
  );
  const endpoint = requiredText(input.endpoint, "endpoint", 2_000);
  const method = requiredText(input.method, "method", 10).toUpperCase();
  if (!PROXY_METHODS.includes(method)) {
    throw new HttpError(
      400,
      "`method` must be one of: GET, POST, PUT, DELETE, PATCH, HEAD",
    );
  }
  const parameters = normalizeProxyParameters(input.parameters);
  const args: Record<string, unknown> = {
    toolkit_slug: toolkitSlug,
    endpoint,
    method,
  };
  if (input.body !== undefined && input.body !== null) args.body = input.body;
  if (parameters) args.parameters = parameters;
  return await callComposioTool("COMPOSIO_PROXY_EXECUTE", args);
}

export async function composioRemoteBash(input: {
  command?: unknown;
  session_id?: unknown;
}): Promise<ComposioEnvelope> {
  const command = requiredText(input.command, "command", 20_000);
  const sessionId = sessionIdValue(input.session_id);
  const args: Record<string, unknown> = { command };
  if (sessionId) args.session_id = sessionId;
  return await callComposioTool("COMPOSIO_REMOTE_BASH_TOOL", args);
}

function titleFromSlug(slug: string): string {
  return slug
    .split(/[_-]+/)
    .filter(Boolean)
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(" ");
}

export async function composioStatus(
  extraToolkits?: unknown,
  verbose = false,
): Promise<Record<string, unknown>> {
  const config = getComposioConfig();
  const extras = normalizeToolkitList(extraToolkits, "toolkits", false);
  const catalogBySlug = new Map(
    COMPOSIO_FULL_CATALOG.map((app) => [app.slug, app]),
  );
  const catalogTotal = COMPOSIO_FULL_CATALOG.length;
  const orderedSlugs: string[] = [];
  const addSlug = (slug: string) => {
    if (!orderedSlugs.includes(slug)) orderedSlugs.push(slug);
  };
  for (const app of COMPOSIO_APP_CATALOG) addSlug(app.slug);
  for (const slug of extras) addSlug(slug);

  if (!config.apiKey) {
    const toolkits = orderedSlugs.map((slug) => {
      const app = catalogBySlug.get(slug);
      return {
        slug,
        id: slug,
        toolkit: slug,
        name: app?.name ?? titleFromSlug(slug),
        category: app?.category ?? "Other",
        description: app?.description ?? null,
        connected: false,
        status: "unconfigured",
        accounts_count: 0,
        accounts: [],
      };
    });
    const outputToolkits = verbose ? toolkits : compactToolkits(toolkits);
    return {
      configured: false,
      upstream_ok: false,
      mcp_url: config.mcpUrl,
      timeout_ms: config.timeoutMs,
      connected_count: 0,
      total_toolkits: catalogTotal,
      count: toolkits.length,
      returned_count: toolkits.length,
      catalog_count: catalogTotal,
      featured_count: COMPOSIO_APP_CATALOG.length,
      connected_toolkits: [],
      summary: {
        total: catalogTotal,
        returned: toolkits.length,
        featured: COMPOSIO_APP_CATALOG.length,
        connected: 0,
        active: 0,
        pending: 0,
        not_connected: 0,
        failed: 0,
        unconfigured: toolkits.length,
      },
      toolkits: outputToolkits,
      apps: outputToolkits,
      ...(verbose ? {} : { verbose: false }),
    };
  }

  try {
    const connectedSlugs = await composioConnectedToolkits();
    for (const slug of connectedSlugs) addSlug(slug);
  } catch {
    // Connection discovery is best-effort; explicit extras still work.
  }

  const bySlug = new Map<string, Record<string, unknown>>();
  let logId: unknown = null;
  for (let i = 0; i < orderedSlugs.length; i += MAX_COMPOSIO_TOOLS) {
    const chunk = orderedSlugs.slice(i, i + MAX_COMPOSIO_TOOLS);
    const list = await composioListConnections({
      toolkits: chunk,
      verbose,
    });
    if (logId === null && list.log_id !== undefined) logId = list.log_id;
    for (const entry of (Array.isArray(list.toolkits) ? list.toolkits : [])) {
      if (isRecord(entry) && typeof entry.toolkit === "string") {
        bySlug.set(entry.toolkit, entry);
      }
    }
  }
  const toolkits = orderedSlugs.map((slug) => {
    const app = catalogBySlug.get(slug);
    const conn = bySlug.get(slug) ?? {};
    const accounts = Array.isArray(conn.accounts) ? conn.accounts : [];
    return {
      slug,
      id: slug,
      toolkit: slug,
      name: app?.name ?? titleFromSlug(slug),
      category: app?.category ?? "Other",
      description: app?.description ?? null,
      connected: conn.connected === true,
      status: typeof conn.status === "string" ? conn.status : "not_connected",
      accounts_count: accounts.length,
      accounts,
    };
  });
  const countStatus = (status: string): number =>
    toolkits.filter((t) => t.status === status).length;
  const connectedCount = toolkits.filter((t) => t.connected).length;
  const outputToolkits = verbose ? toolkits : compactToolkits(toolkits);
  return {
    configured: true,
    upstream_ok: true,
    mcp_url: config.mcpUrl,
    timeout_ms: config.timeoutMs,
    connected_count: connectedCount,
    total_toolkits: catalogTotal,
    count: toolkits.length,
    returned_count: toolkits.length,
    catalog_count: catalogTotal,
    featured_count: COMPOSIO_APP_CATALOG.length,
    connected_toolkits: toolkits.filter((t) => t.connected).map((t) => t.slug),
    summary: {
      total: catalogTotal,
      returned: toolkits.length,
      featured: COMPOSIO_APP_CATALOG.length,
      connected: connectedCount,
      active: countStatus("active"),
      pending: countStatus("pending"),
      not_connected: countStatus("not_connected"),
      failed: countStatus("failed"),
      unconfigured: countStatus("unconfigured"),
    },
    toolkits: outputToolkits,
    apps: outputToolkits,
    log_id: logId,
    ...(verbose
      ? {}
      : {
        verbose: false,
        hint:
          "Compact view: toolkit, name, status, account count, username, email. Pass verbose:true for full upstream account data.",
      }),
  };
}

export function composioToolkits(input: {
  query?: unknown;
  category?: unknown;
  limit?: unknown;
  offset?: unknown;
} = {}): Record<string, unknown> {
  const query = typeof input.query === "string"
    ? input.query.trim().toLowerCase()
    : "";
  const category = typeof input.category === "string"
    ? input.category.trim().toLowerCase()
    : "";
  const limitRaw = typeof input.limit === "number" && Number.isFinite(input.limit)
    ? Math.floor(input.limit)
    : 60;
  const limit = Math.min(Math.max(limitRaw, 1), 200);
  const offsetRaw = typeof input.offset === "number" && Number.isFinite(input.offset)
    ? Math.floor(input.offset)
    : 0;
  const offset = Math.max(offsetRaw, 0);
  const categories = [...new Set(COMPOSIO_FULL_CATALOG.map((app) => app.category))]
    .sort((a, b) => a.localeCompare(b));

  const tokens = query ? query.split(/\s+/).filter(Boolean) : [];
  const filtered = COMPOSIO_FULL_CATALOG.filter((app) => {
    if (category && category !== "all" && app.category.toLowerCase() !== category) {
      return false;
    }
    if (!tokens.length) return true;
    const haystack = `${app.name} ${app.slug} ${app.category} ${app.description}`
      .toLowerCase();
    return tokens.every((token) => haystack.includes(token));
  });

  const page = filtered.slice(offset, offset + limit).map((app) => ({
    ...app,
    id: app.slug,
    toolkit: app.slug,
  }));
  return {
    count: page.length,
    total: filtered.length,
    catalog_total: COMPOSIO_FULL_CATALOG.length,
    limit,
    offset,
    has_more: offset + page.length < filtered.length,
    query: query || null,
    category: category || null,
    categories,
    toolkits: page,
    apps: page,
  };
}
