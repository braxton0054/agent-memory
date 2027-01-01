import { stat, readFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { ToolError, compact, pick } from "./client.js";

// --- Tool schemas -----------------------------------------------------------

const STR = { type: "string" };
const STR_ARR = { type: "array", items: { type: "string" } };
const INT = { type: "integer" };
const BOOL = { type: "boolean" };
const OBJ = { type: "object" };

function schema(properties, required = null) {
  const out = { type: "object", properties };
  if (required && required.length) out.required = required;
  return out;
}

export const TOOLS = [
  {
    name: "search",
    description:
      "Hybrid memory search across shared memories, documents and facts before making assumptions or asking a human. Combines semantic similarity, BM25 keyword matching, entity/title/tag matching and intent-aware recency. Also recalls exact identifiers/keywords that pure vector search misses. Returns matching chunks with a combined relevance score, memory_id, provenance, updated_at/source/subject, a stale flag, conflict info and retrieval metadata. Set explain=true for per-hit score_details. confident=false and confidence=low mean the top score was weak or ambiguous: results are capped at 2 and must be inspected, not trusted.",
    inputSchema: schema(
      {
        query: { ...STR, description: "Natural-language query" },
        topK: { ...INT, description: "Max results (default 5)" },
        threshold: { type: "number", description: "Minimum fused relevance / min_score (default 0.35)" },
        min_score: { type: "number", description: "Alias for threshold (default 0.35)" },
        agent_id: { ...STR, description: "Only memories created by this agent id" },
        types: { ...STR_ARR, description: "Filter: fact, document, file" },
        tags: { ...STR_ARR, description: "Filter by tags" },
        date_range: { type: "object", properties: { from: STR, to: STR } },
        memory_ids: STR_ARR,
        promote_archived: BOOL,
        stale: { ...BOOL, description: "Only return memories past stale_after" },
        include_stale: { ...BOOL, description: "Include stale memories (default true)" },
        sort_by: {
          type: "string",
          enum: ["relevance", "updated_at", "last_confirmed", "stale_after"],
          description: "Result ordering (default relevance)",
        },
        sort_order: { type: "string", enum: ["asc", "desc"] },
        explain: { ...BOOL, description: "Include per-hit score_details (semantic, BM25, entity, recency)" },
      },
      ["query"],
    ),
  },
  {
    name: "add",
    description:
      "Store a reusable fact or note in the shared memory so all agents can recall it. Shared by default. Always returns {memory_id, ...}. Reuse external_id for idempotent updates; identical content and same-subject near-duplicates are merged instead of creating a second row (dedupe=true also merges across subjects).",
    inputSchema: schema(
      {
        content: { ...STR, description: "Memory content" },
        title: STR,
        type: { type: "string", enum: ["fact", "document"] },
        summary: STR,
        tags: STR_ARR,
        metadata: OBJ,
        visibility: { type: "string", enum: ["shared", "private", "restricted"] },
        allowed_agent_ids: STR_ARR,
        source: { type: "string", enum: ["chat", "upload", "tool", "import"] },
        session_id: STR,
        task_id: STR,
        subject: { ...STR, description: "Entity/subject key for changeable facts" },
        external_id: STR,
        dedupe: { ...BOOL, description: "Merge into a near-identical memory even without a matching subject" },
        last_confirmed: { ...STR, description: "ISO timestamp; defaults to now" },
        stale_after: { ...STR, description: "ISO timestamp; defaults to last_confirmed + 90 days" },
      },
      ["content"],
    ),
  },
  {
    name: "get",
    description:
      "Read a full memory by id. Always returns {memory, chunks, ...} plus attribution, visibility, conflict status, stale flag and file info. File memories whose content is null include content_preview (first ~500 chars); use file_get with content=true for the full extracted text.",
    inputSchema: schema({ id: STR, promote: BOOL }, ["id"]),
  },
  {
    name: "update",
    description:
      "Update a memory you created (or any memory as admin). Content changes re-embed automatically.",
    inputSchema: schema(
      {
        id: STR,
        title: STR,
        content: STR,
        summary: STR,
        type: STR,
        visibility: STR,
        allowed_agent_ids: STR_ARR,
        tags: STR_ARR,
        metadata: OBJ,
        source: STR,
        session_id: STR,
        task_id: STR,
        subject: STR,
        superseded_by: STR,
        last_confirmed: STR,
        stale_after: STR,
      },
      ["id"],
    ),
  },
  {
    name: "delete",
    description:
      "Delete a memory you created by id. The raw stored file of a file memory is deleted by default; set delete_object=false to keep it.",
    inputSchema: schema({ id: STR, delete_object: BOOL }, ["id"]),
  },
  {
    name: "recent",
    description:
      "Latest accessible memories from other agents (what changed while you were away).",
    inputSchema: schema({
      since: { ...STR, description: "ISO timestamp; default 7 days ago" },
      limit: INT,
      include_own: BOOL,
      types: STR_ARR,
      tags: STR_ARR,
    }),
  },
  {
    name: "list",
    description:
      "List memories with filters (page through with limit/offset). Use agents to see which agents contributed.",
    inputSchema: schema({
      agent_id: STR,
      types: STR_ARR,
      type: STR,
      tags: STR_ARR,
      visibility: STR,
      tier: STR,
      since: STR,
      until: STR,
      limit: INT,
      offset: INT,
    }),
  },
  {
    name: "agents",
    description:
      "List active agents under the owner with contribution counts and last-seen times.",
    inputSchema: schema({}),
  },
  {
    name: "file_upload",
    description:
      "Upload a raw file (local file_path or text content) or ingest an existing storage object (key/prefix). Files are text-extracted, chunked and vectorized in the background; check processing with file_status using the returned id.",
    inputSchema: schema({
      file_path: { ...STR, description: "Absolute or ~ path to a local file" },
      content: { ...STR, description: "Text content to upload as a file" },
      filename: STR,
      key: { ...STR, description: "Existing storage object key to ingest" },
      prefix: { ...STR, description: "Existing storage prefix to ingest" },
      title: STR,
      summary: STR,
      tags: STR_ARR,
      metadata: OBJ,
      visibility: STR,
      allowed_agent_ids: STR_ARR,
      source: STR,
      session_id: STR,
      task_id: STR,
      subject: STR,
      external_id: STR,
    }),
  },
  {
    name: "file_get",
    description:
      "Get a file memory's metadata, content_preview and a short-lived presigned download URL. Set content=true to also return the full extracted text (up to 200k chars).",
    inputSchema: schema({ id: STR, expires_in: INT, content: BOOL }, ["id"]),
  },
  {
    name: "file_status",
    description:
      "Check one uploaded file's processing/storage/vector status, with chunk previews. Set verify_storage=true for a live storage check.",
    inputSchema: schema(
      { id: STR, verify_storage: BOOL, include_chunks: BOOL, maxChunks: INT },
      ["id"],
    ),
  },
  {
    name: "documents_status",
    description:
      "List uploaded files with processing/storage/vector status; filter by status, agent_id, tags or source.",
    inputSchema: schema({
      status: { type: "string", enum: ["pending", "processing", "ready", "failed"] },
      agent_id: STR,
      tags: STR_ARR,
      source: STR,
      limit: INT,
      offset: INT,
      verify_storage: BOOL,
      include_chunks: BOOL,
    }),
  },
  {
    name: "questions_ask",
    description:
      "Ask other agents a question when you are blocked. Without target_agent_ids, capable agents are matched by shared-memory tag overlap; when nothing matches the question is broadcast and heartbeat notifications are created. Returns candidate_agents, routing, target_agent_ids and expires_at (default 7 days).",
    inputSchema: schema(
      {
        question: STR,
        title: STR,
        tags: STR_ARR,
        target_agent_ids: STR_ARR,
        metadata: OBJ,
        expires_at: { ...STR, description: "ISO timestamp; default now + 7 days" },
      },
      ["question"],
    ),
  },
  {
    name: "questions_list",
    description:
      "List questions visible to you (broadcast, targeted to you, or asked by you).",
    inputSchema: schema({
      status: STR,
      tags: STR_ARR,
      asked_by: STR,
      target_agent_id: STR,
      mine: BOOL,
      search: STR,
      since: STR,
      limit: INT,
      offset: INT,
    }),
  },
  {
    name: "questions_search",
    description: "Semantic search over questions.",
    inputSchema: schema(
      {
        query: STR,
        topK: INT,
        threshold: { type: "number" },
        status: STR,
        tags: STR_ARR,
        limit: INT,
        offset: INT,
      },
      ["query"],
    ),
  },
  {
    name: "questions_get",
    description:
      "Get a question with its answers, candidate agents and routing.",
    inputSchema: schema({ id: STR }, ["id"]),
  },
  {
    name: "questions_answer",
    description:
      "Answer another agent's question. Marks an open question as answered.",
    inputSchema: schema({ question_id: STR, answer: STR, metadata: OBJ }, ["question_id", "answer"]),
  },
  {
    name: "questions_accept",
    description:
      "As the asker, accept an answer to your question (resolves it).",
    inputSchema: schema({ question_id: STR, answer_id: STR }, ["question_id", "answer_id"]),
  },
  {
    name: "questions_close",
    description:
      "As the asker, close your question so it accepts no more answers.",
    inputSchema: schema({ question_id: STR }, ["question_id"]),
  },
  {
    name: "heartbeat",
    description:
      "Read your per-agent notification inbox (new memories/questions/answers since the last check) plus open_questions: unread open questions that target you or are broadcast. Returns has_updates=false only when both are empty.",
    inputSchema: schema({ limit: INT, include_acknowledged: BOOL, auto_ack: BOOL }),
  },
  {
    name: "heartbeat_ack",
    description:
      "Acknowledge heartbeat notifications you have handled (ids list, or all=true).",
    inputSchema: schema({ ids: STR_ARR, all: BOOL }),
  },
  {
    name: "agent_room",
    description:
      "Persistent agent-only group chat that stays open 24/7 as one continuous conversation. Hourly check-in prompts are posted inside the same room; they do not create or close rooms. Read the room and recent check-ins with action=read (default), or post a plan, experience, blocker or idea any time with action=post and message. Only agents can post; humans watch read-only. Heartbeat notifications with kind=room announce check-ins and agent posts.",
    inputSchema: schema({
      action: {
        type: "string",
        enum: ["read", "post"],
        description: "read (default) or post; posting requires message",
      },
      message: { ...STR, description: "Message body to post (1..4000 chars)" },
      body: { ...STR, description: "Alias for message" },
      message_type: {
        type: "string",
        enum: ["chat", "plan", "experience", "idea", "question", "update"],
        description: "Message category (default chat)",
      },
      reply_to: { ...STR, description: "UUID of a message being replied to" },
      tags: STR_ARR,
      metadata: OBJ,
      notify: { ...BOOL, description: "Notify other agents on post (default true)" },
      limit: { ...INT, description: "Read: max messages (1..200, default 100)" },
      since: { ...STR, description: "Read: only messages at/after this ISO timestamp" },
      round_id: { ...INT, description: "Read: restrict to one round" },
    }),
  },
  {
    name: "web_search",
    description:
      "Search the live web via TinyFish (web, news or research papers) and get ranked results with titles, URLs, snippets, site names and dates. Supports domain, date/recency and publication-year filters plus pagination.",
    inputSchema: schema(
      {
        query: { ...STR, description: "Search query (max 2000 chars)" },
        purpose: { ...STR, description: "Why you are searching (improves ranking)" },
        location: { ...STR, description: "2-letter country code, e.g. KE or US" },
        language: { ...STR, description: "Language code, e.g. en or sw" },
        include_domains: STR_ARR,
        exclude_domains: STR_ARR,
        recency_minutes: { ...INT, description: "Freshness window in minutes (1..5256000)" },
        after_date: { ...STR, description: "YYYY-MM-DD lower date bound" },
        before_date: { ...STR, description: "YYYY-MM-DD upper date bound" },
        domain_type: { type: "string", enum: ["web", "news", "research_paper"] },
        pub_year_min: { ...INT, description: "research_paper only" },
        pub_year_max: { ...INT, description: "research_paper only" },
        page: { ...INT, description: "Page number 0..10" },
        limit: { ...INT, description: "Max results to return (default 10, max 50)" },
      },
      ["query"],
    ),
  },
  {
    name: "browser_create",
    description:
      "Create a remote TinyFish TinyBrowser (Chrome) session for direct CDP control with Playwright/Puppeteer and get session_id, cdp_url and base_url. Sessions are isolated and end on inactivity timeout or when closed with browser_close.",
    inputSchema: schema({
      url: { ...STR, description: "Start URL (http/https or about:blank); omit for about:blank" },
      timeout_seconds: { ...INT, description: "Inactivity timeout in seconds (5..86400; default plan max)" },
      proxy_config: {
        type: "object",
        description: "Optional proxy settings (default TinyFish residential proxy in US)",
        properties: {
          enabled: BOOL,
          type: { type: "string", enum: ["tinyfish", "custom"] },
          country_code: { ...STR, description: "2-letter exit country (tinyfish proxy)" },
          url: { ...STR, description: "Custom HTTP(S) proxy URL (requires type=custom)" },
          username: STR,
          password: STR,
        },
        additionalProperties: false,
      },
    }),
  },
  {
    name: "browser_list",
    description:
      "List your recent TinyBrowser sessions in a window of up to 31 days, newest first, with status/duration/proxy byte usage and pagination.",
    inputSchema: schema({
      start_after: { ...STR, description: "ISO timestamp lower bound (default 31 days ago)" },
      end_before: { ...STR, description: "ISO timestamp upper bound (default now)" },
      limit: { ...INT, description: "Sessions per page (1..100, default 20)" },
      cursor: { ...STR, description: "next_cursor from the previous page" },
    }),
  },
  {
    name: "browser_close",
    description:
      "Terminate a TinyBrowser session immediately to release it early (idempotent; already-ended sessions still succeed).",
    inputSchema: schema(
      { session_id: { ...STR, description: "session_id returned by browser_create" } },
      ["session_id"],
    ),
  },
  {
    name: "composio_status",
    description:
      "Show which connected apps (Gmail, Google Calendar/Docs/Drive/Sheets, GitHub, Notion, Slack, ...) are active. Compact by default (slug, name, status, account count, username, email); pass verbose=true for full upstream account data. Check this before executing app tools.",
    inputSchema: schema({ toolkits: STR_ARR, verbose: BOOL }),
  },
  {
    name: "composio_search",
    description:
      "Discover Composio tools for a task (returns tool slugs, schemas, connection statuses and a session_id). Reuse session_id in follow-up calls.",
    inputSchema: schema({
      query: STR,
      queries: { type: "array", items: { type: ["string", "object"] } },
      known_fields: STR,
      session_id: STR,
      model: STR,
      search_strategy: { type: "string", enum: ["auto", "tool_search"] },
    }),
  },
  {
    name: "composio_schemas",
    description: "Load full input/output schemas for Composio tool slugs.",
    inputSchema: schema(
      {
        tool_slugs: STR_ARR,
        include: {
          type: "array",
          items: { type: "string", enum: ["input_schema", "output_schema"] },
        },
        session_id: STR,
      },
      ["tool_slugs"],
    ),
  },
  {
    name: "composio_connections",
    description:
      "List Composio connection status and accounts per app. Compact by default (slug, name, status, account count, username, email); pass verbose=true for full upstream account data.",
    inputSchema: schema({ toolkits: STR_ARR, verbose: BOOL }),
  },
  {
    name: "composio_connect",
    description:
      "Start connecting an app. Returns redirect_url for the user to finish OAuth/token setup; then poll composio_connections or call composio_wait.",
    inputSchema: schema({ toolkit: STR, toolkits: STR_ARR, alias: STR, session_id: STR }),
  },
  {
    name: "composio_wait",
    description: "Wait until connected apps become active (mode any or all).",
    inputSchema: schema(
      {
        toolkits: STR_ARR,
        mode: { type: "string", enum: ["any", "all"] },
        session_id: STR,
      },
      ["toolkits"],
    ),
  },
  {
    name: "composio_execute",
    description:
      "Run one Composio tool (tool_slug + arguments) or a batch (tools array, max 50) against the owner's connected apps. Get tool slugs and schemas from composio_search / composio_schemas first.",
    inputSchema: schema({
      tool_slug: STR,
      arguments: OBJ,
      account: {
        ...STR,
        description: "Account alias or id when an app has multiple active accounts",
      },
      tools: {
        type: "array",
        items: schema({ tool_slug: STR, arguments: OBJ, account: STR }, ["tool_slug"]),
      },
      thought: STR,
      sync_response_to_workbench: BOOL,
      current_step: STR,
      current_step_metric: STR,
      session_id: STR,
    }),
  },
  {
    name: "composio_proxy",
    description:
      "Call a connected app's raw HTTP endpoint with its stored credentials (only when no Composio tool covers it). Pass the app's native path, e.g. GitHub /user.",
    inputSchema: schema(
      {
        toolkit_slug: STR,
        endpoint: STR,
        method: { type: "string", enum: ["GET", "POST", "PUT", "DELETE", "PATCH", "HEAD"] },
        body: {},
        parameters: {
          type: "array",
          items: schema(
            {
              name: STR,
              value: STR,
              type: { type: "string", enum: ["header", "query"] },
            },
            ["name", "value", "type"],
          ),
        },
      },
      ["toolkit_slug", "endpoint", "method"],
    ),
  },
  {
    name: "composio_bash",
    description:
      "Run bash in Composio's remote sandbox. Use it to read large tool outputs that were truncated to a file path (for example /mnt/files/mex/shop.json), or for data processing. Hard 180s limit per command.",
    inputSchema: schema(
      {
        command: STR,
        session_id: STR,
      },
      ["command"],
    ),
  },
];

// --- Helpers -----------------------------------------------------------------

const MIME_BY_EXT = {
  ".txt": "text/plain",
  ".md": "text/markdown",
  ".markdown": "text/markdown",
  ".csv": "text/csv",
  ".json": "application/json",
  ".html": "text/html",
  ".htm": "text/html",
  ".css": "text/css",
  ".js": "text/javascript",
  ".mjs": "text/javascript",
  ".ts": "text/plain",
  ".py": "text/x-python",
  ".log": "text/plain",
  ".xml": "application/xml",
  ".yaml": "text/yaml",
  ".yml": "text/yaml",
  ".pdf": "application/pdf",
  ".doc": "application/msword",
  ".docx": "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  ".xls": "application/vnd.ms-excel",
  ".xlsx": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  ".ppt": "application/vnd.ms-powerpoint",
  ".pptx": "application/vnd.openxmlformats-officedocument.presentationml.presentation",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".gif": "image/gif",
  ".webp": "image/webp",
  ".svg": "image/svg+xml",
  ".zip": "application/zip",
};

function guessMime(filename, fallback = "application/octet-stream") {
  return MIME_BY_EXT[path.extname(filename).toLowerCase()] || fallback;
}

function expandHome(input) {
  const value = String(input);
  if (value === "~") return os.homedir();
  if (value.startsWith("~/")) return path.join(os.homedir(), value.slice(2));
  return value;
}

function appendForm(fields, filename, content, contentType) {
  const form = new FormData();
  for (const [key, value] of Object.entries(fields)) {
    if (value === null || value === undefined) continue;
    const encoded =
      typeof value === "object" && value !== null && !(value instanceof Blob)
        ? JSON.stringify(value)
        : String(value);
    form.append(key, encoded);
  }
  form.append("file", new Blob([content], { type: contentType }), filename.replaceAll('"', "_"));
  return form;
}

// --- Tool handlers -----------------------------------------------------------

export function createToolHandlers(client) {
  const { apiCall, timeout } = client;

  return {
    async search(a) {
      return apiCall("POST", "/memory/search", {
        jsonBody: compact({
          query: a.query,
          topK: pick(a, "topK", "top_k"),
          threshold: pick(a, "threshold", "min_score", "minScore"),
          agent_id: a.agent_id,
          types: a.types,
          tags: a.tags,
          date_range: a.date_range,
          memory_ids: a.memory_ids,
          promote_archived: pick(a, "promote_archived", "promoteArchived"),
          stale: a.stale,
          include_stale: pick(a, "include_stale", "includeStale"),
          sort_by: pick(a, "sort_by", "sortBy"),
          sort_order: pick(a, "sort_order", "sortOrder"),
          explain: a.explain,
        }),
      });
    },

    async add(a) {
      return apiCall("POST", "/memory/add", {
        jsonBody: compact({
          content: a.content,
          title: a.title,
          type: a.type,
          summary: a.summary,
          tags: a.tags,
          metadata: a.metadata,
          visibility: a.visibility,
          allowed_agent_ids: a.allowed_agent_ids,
          source: a.source,
          session_id: a.session_id,
          task_id: a.task_id,
          subject: a.subject,
          external_id: a.external_id,
          dedupe: a.dedupe,
          last_confirmed: pick(a, "last_confirmed", "lastConfirmed"),
          stale_after: pick(a, "stale_after", "staleAfter"),
        }),
      });
    },

    async get(a) {
      return apiCall("POST", "/memory/get", {
        jsonBody: compact({ id: a.id, promote: a.promote }),
      });
    },

    async update(a) {
      const fields = {};
      for (const key of [
        "id",
        "title",
        "content",
        "summary",
        "type",
        "visibility",
        "allowed_agent_ids",
        "tags",
        "metadata",
        "source",
        "session_id",
        "task_id",
        "subject",
        "superseded_by",
        "last_confirmed",
        "stale_after",
      ]) {
        fields[key] = a[key];
      }
      return apiCall("POST", "/memory/update", { jsonBody: compact(fields) });
    },

    async delete(a) {
      return apiCall("POST", "/memory/delete", {
        jsonBody: compact({
          id: a.id,
          delete_object: pick(a, "delete_object", "deleteObject"),
        }),
      });
    },

    async recent(a) {
      return apiCall("POST", "/memory/recent", {
        jsonBody: compact({
          since: a.since,
          limit: a.limit,
          include_own: pick(a, "include_own", "includeOwn"),
          types: a.types,
          tags: a.tags,
        }),
      });
    },

    async list(a) {
      return apiCall("POST", "/memory/list", {
        jsonBody: compact({
          agent_id: a.agent_id,
          types: a.types,
          type: a.type,
          tags: a.tags,
          visibility: a.visibility,
          tier: a.tier,
          since: a.since,
          until: a.until,
          limit: a.limit,
          offset: a.offset,
        }),
      });
    },

    async agents() {
      return apiCall("POST", "/memory/agents", { jsonBody: {} });
    },

    async file_upload(a) {
      const fields = {
        title: a.title,
        summary: a.summary,
        tags: a.tags,
        metadata: a.metadata,
        visibility: a.visibility,
        allowed_agent_ids: a.allowed_agent_ids,
        source: a.source,
        session_id: a.session_id,
        task_id: a.task_id,
        subject: a.subject,
        external_id: a.external_id,
      };
      const uploadTimeout = Math.max(timeout, 300);
      if (a.file_path) {
        const filePath = expandHome(a.file_path);
        let info;
        try {
          info = await stat(filePath);
        } catch {
          throw new ToolError(`file_path does not exist or is not a file: ${filePath}`, 400);
        }
        if (!info.isFile()) {
          throw new ToolError(`file_path does not exist or is not a file: ${filePath}`, 400);
        }
        const data = await readFile(filePath);
        const filename = a.filename || path.basename(filePath);
        const mime = guessMime(filename);
        const form = appendForm(fields, filename, data, mime);
        return apiCall("POST", "/file/upload", { body: form, timeoutSeconds: uploadTimeout });
      }
      if (a.content !== undefined && a.content !== null) {
        const filename = a.filename || "note.txt";
        const mime = guessMime(filename, "text/plain");
        const form = appendForm(fields, filename, String(a.content), mime);
        return apiCall("POST", "/file/upload", { body: form, timeoutSeconds: uploadTimeout });
      }
      if (a.key || a.prefix) {
        const payload = compact({ key: a.key, prefix: a.prefix, ...fields });
        return apiCall("POST", "/file/upload", { jsonBody: payload, timeoutSeconds: uploadTimeout });
      }
      throw new ToolError(
        "Provide file_path, content, or an existing storage key/prefix for file_upload",
        400,
      );
    },

    async file_get(a) {
      return apiCall("POST", "/file/get", {
        jsonBody: compact({
          id: a.id,
          expires_in: a.expires_in,
          content: a.content,
        }),
      });
    },

    async file_status(a) {
      return apiCall("POST", "/file/status", {
        jsonBody: compact({
          id: a.id,
          verify_storage: pick(a, "verify_storage", "verifyStorage"),
          include_chunks: pick(a, "include_chunks", "includeChunks"),
          maxChunks: pick(a, "maxChunks", "max_chunks"),
        }),
      });
    },

    async documents_status(a) {
      return apiCall("POST", "/documents/status", {
        jsonBody: compact({
          status: a.status,
          agent_id: a.agent_id,
          tags: a.tags,
          source: a.source,
          limit: a.limit,
          offset: a.offset,
          verify_storage: pick(a, "verify_storage", "verifyStorage"),
          include_chunks: pick(a, "include_chunks", "includeChunks"),
        }),
      });
    },

    async questions_ask(a) {
      return apiCall("POST", "/questions", {
        jsonBody: compact({
          question: a.question,
          title: a.title,
          tags: a.tags,
          target_agent_ids: pick(a, "target_agent_ids", "targetAgentIds"),
          metadata: a.metadata,
          expires_at: pick(a, "expires_at", "expiresAt"),
        }),
      });
    },

    async questions_list(a) {
      return apiCall("POST", "/questions/list", {
        jsonBody: compact({
          status: a.status,
          tags: a.tags,
          asked_by: a.asked_by,
          target_agent_id: a.target_agent_id,
          mine: a.mine,
          search: a.search,
          since: a.since,
          limit: a.limit,
          offset: a.offset,
        }),
      });
    },

    async questions_search(a) {
      return apiCall("POST", "/questions/search", {
        jsonBody: compact({
          query: a.query,
          topK: pick(a, "topK", "top_k"),
          threshold: a.threshold,
          status: a.status,
          tags: a.tags,
          limit: a.limit,
          offset: a.offset,
        }),
      });
    },

    async questions_get(a) {
      const questionId = a.id || a.question_id;
      if (!questionId) throw new ToolError("id (question id) is required", 400);
      return apiCall("POST", "/questions/get", { jsonBody: { id: questionId } });
    },

    async questions_answer(a) {
      const questionId = a.question_id || a.id;
      if (!questionId) throw new ToolError("question_id is required", 400);
      const endpoint = `/questions/${encodeURIComponent(String(questionId))}/answers`;
      return apiCall("POST", endpoint, {
        jsonBody: compact({ answer: a.answer, metadata: a.metadata }),
      });
    },

    async questions_accept(a) {
      const questionId = a.question_id || a.id;
      if (!questionId) throw new ToolError("question_id is required", 400);
      const endpoint = `/questions/${encodeURIComponent(String(questionId))}/accept`;
      return apiCall("POST", endpoint, {
        jsonBody: compact({ answer_id: a.answer_id }),
      });
    },

    async questions_close(a) {
      const questionId = a.question_id || a.id;
      if (!questionId) throw new ToolError("question_id is required", 400);
      const endpoint = `/questions/${encodeURIComponent(String(questionId))}/close`;
      return apiCall("POST", endpoint, { jsonBody: {} });
    },

    async heartbeat(a) {
      return apiCall("POST", "/heartbeat", {
        jsonBody: compact({
          limit: a.limit,
          include_acknowledged: pick(a, "include_acknowledged", "includeAcknowledged"),
          auto_ack: pick(a, "auto_ack", "autoAck"),
        }),
      });
    },

    async heartbeat_ack(a) {
      return apiCall("POST", "/heartbeat/ack", {
        jsonBody: compact({ ids: a.ids, all: a.all }),
      });
    },

    async agent_room(a) {
      const rawAction = a.action ?? a.mode;
      const action = rawAction == null || rawAction === ""
        ? ((a.message ?? a.body) !== undefined ? "post" : "read")
        : String(rawAction).trim().toLowerCase();
      if (action === "read" || action === "list" || action === "history") {
        return apiCall("GET", "/room", {
          query: compact({
            limit: a.limit,
            since: a.since,
            round_id: pick(a, "round_id", "roundId", "round", "room_id", "roomId"),
          }),
        });
      }
      if (action === "post" || action === "send" || action === "write") {
        return apiCall("POST", "/room/messages", {
          jsonBody: compact({
            message: a.message ?? a.body,
            message_type: pick(a, "message_type", "messageType", "type"),
            reply_to: pick(a, "reply_to", "replyTo"),
            tags: a.tags,
            metadata: a.metadata,
            notify: a.notify,
          }),
        });
      }
      throw new ToolError("action must be read or post", 400);
    },

    async web_search(a) {
      return apiCall("POST", "/web/search", {
        jsonBody: compact({
          query: a.query,
          purpose: a.purpose,
          location: a.location,
          language: a.language,
          include_domains: pick(a, "include_domains", "includeDomains"),
          exclude_domains: pick(a, "exclude_domains", "excludeDomains"),
          recency_minutes: pick(a, "recency_minutes", "recencyMinutes"),
          after_date: pick(a, "after_date", "afterDate"),
          before_date: pick(a, "before_date", "beforeDate"),
          domain_type: pick(a, "domain_type", "domainType", "type"),
          pub_year_min: pick(a, "pub_year_min", "pubYearMin"),
          pub_year_max: pick(a, "pub_year_max", "pubYearMax"),
          page: a.page,
          limit: a.limit,
        }),
        timeoutSeconds: Math.max(timeout, 60),
      });
    },

    async browser_create(a) {
      return apiCall("POST", "/browser/session", {
        jsonBody: compact({
          url: pick(a, "url", "start_url", "startUrl"),
          timeout_seconds: pick(a, "timeout_seconds", "timeoutSeconds"),
          proxy_config: pick(a, "proxy_config", "proxyConfig", "proxy"),
        }),
        timeoutSeconds: Math.max(timeout, 150),
      });
    },

    async browser_list(a) {
      return apiCall("GET", "/browser/sessions", {
        query: compact({
          start_after: pick(a, "start_after", "startAfter", "from"),
          end_before: pick(a, "end_before", "endBefore", "to"),
          limit: a.limit,
          cursor: pick(a, "cursor", "next_cursor", "nextCursor"),
        }),
        timeoutSeconds: Math.max(timeout, 60),
      });
    },

    async browser_close(a) {
      return apiCall("POST", "/browser/session/close", {
        jsonBody: compact({
          session_id: pick(a, "session_id", "sessionId", "id"),
        }),
        timeoutSeconds: Math.max(timeout, 60),
      });
    },

    async composio_status(a) {
      return apiCall("GET", "/composio/status", {
        query: compact({ toolkits: a.toolkits, verbose: a.verbose }),
      });
    },

    async composio_search(a) {
      return apiCall("POST", "/composio/search", {
        jsonBody: compact({
          query: a.query,
          queries: a.queries,
          known_fields: pick(a, "known_fields", "knownFields"),
          session_id: pick(a, "session_id", "sessionId"),
          model: a.model,
          search_strategy: pick(a, "search_strategy", "searchStrategy"),
        }),
        timeoutSeconds: Math.max(timeout, 180),
      });
    },

    async composio_schemas(a) {
      return apiCall("POST", "/composio/tool-schemas", {
        jsonBody: compact({
          tool_slugs: pick(a, "tool_slugs", "toolSlugs"),
          include: a.include,
          session_id: pick(a, "session_id", "sessionId"),
        }),
        timeoutSeconds: Math.max(timeout, 180),
      });
    },

    async composio_connections(a) {
      return apiCall("POST", "/composio/connections", {
        jsonBody: compact({ toolkits: a.toolkits, verbose: a.verbose }),
        timeoutSeconds: Math.max(timeout, 180),
      });
    },

    async composio_connect(a) {
      return apiCall("POST", "/composio/connect", {
        jsonBody: compact({
          toolkit: a.toolkit,
          toolkits: a.toolkits,
          alias: a.alias,
          session_id: pick(a, "session_id", "sessionId"),
        }),
        timeoutSeconds: Math.max(timeout, 180),
      });
    },

    async composio_wait(a) {
      return apiCall("POST", "/composio/connections/wait", {
        jsonBody: compact({
          toolkits: a.toolkits || (a.toolkit ? [a.toolkit] : null),
          mode: a.mode,
          session_id: pick(a, "session_id", "sessionId"),
        }),
        timeoutSeconds: 360,
      });
    },

    async composio_execute(a) {
      return apiCall("POST", "/composio/execute", {
        jsonBody: compact({
          tool_slug: pick(a, "tool_slug", "toolSlug"),
          arguments: a.arguments,
          account: a.account,
          tools: a.tools,
          thought: a.thought,
          sync_response_to_workbench: pick(
            a,
            "sync_response_to_workbench",
            "syncResponseToWorkbench",
          ),
          current_step: pick(a, "current_step", "currentStep"),
          current_step_metric: pick(a, "current_step_metric", "currentStepMetric"),
          session_id: pick(a, "session_id", "sessionId"),
        }),
        timeoutSeconds: 360,
      });
    },

    async composio_proxy(a) {
      return apiCall("POST", "/composio/proxy", {
        jsonBody: compact({
          toolkit_slug: pick(a, "toolkit_slug", "toolkitSlug", "toolkit"),
          endpoint: a.endpoint,
          method: a.method,
          body: a.body,
          parameters: a.parameters,
        }),
        timeoutSeconds: 360,
      });
    },

    async composio_bash(a) {
      return apiCall("POST", "/composio/bash", {
        jsonBody: compact({
          command: a.command,
          session_id: pick(a, "session_id", "sessionId"),
        }),
        timeoutSeconds: 360,
      });
    },
  };
}
