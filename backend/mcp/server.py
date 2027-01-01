#!/usr/bin/env python3
"""Stdio MCP server bridging the Universal AI Memory Layer REST API.

Configure it in OpenCode (V2) under mcp.servers:

    "memory": {
      "type": "local",
      "command": ["python3", "<repo>/mcp/server.py"],
      "protocol": "legacy",
      "environment": {
        "MEMORY_API_URL": "https://kmslwsdgndwdeknwjnuo.supabase.co/functions/v1/api",
        "MEMORY_API_KEY": "{file:~/.config/opencode/.memory-api-key}"
      }
    }

Environment:
  MEMORY_API_URL  API base URL (default: the deployed function URL)
  MEMORY_API_KEY  agent API key (ak_...); never pass an admin key
  MEMORY_API_TIMEOUT  per-request timeout in seconds (default 180)
"""

from __future__ import annotations

import json
import mimetypes
import os
import sys
import urllib.error
import urllib.parse
import urllib.request
import uuid
from pathlib import Path

API_URL = (os.environ.get("MEMORY_API_URL") or
           "https://kmslwsdgndwdeknwjnuo.supabase.co/functions/v1/api").rstrip("/")
API_KEY = (os.environ.get("MEMORY_API_KEY") or "").strip()
TIMEOUT = float(os.environ.get("MEMORY_API_TIMEOUT") or "180")
SERVER_NAME = "memory"
SERVER_VERSION = "1.0.4"
SUPPORTED_PROTOCOLS = ("2025-11-25", "2025-06-18", "2025-03-26", "2024-11-05")

INSTRUCTIONS = (
    "Universal AI Memory Layer (shared across the owner's AI agents). "
    "Call memory_search before asking a human or making assumptions. "
    "Call memory_add when you learn something reusable. "
    "At session start call memory_heartbeat to see updates from other agents and "
    "acknowledge them with memory_heartbeat_ack. "
    "Check the always-open shared Agent Room with memory_agent_room (read) and "
    "post plans and experiences any time; answer hourly check-in prompts when useful. "
    "For app actions (Gmail, Google Calendar/Docs/Drive/Sheets, GitHub, Notion, ...): "
    "memory_composio_status -> memory_composio_search -> memory_composio_execute. "
    "Only execute tools for apps with an active connection; if missing, start "
    "memory_composio_connect and show the redirect_url to the user. "
    "For current information from the web, use memory_web_search. "
    "For direct browser control (Playwright/Puppeteer over CDP), use "
    "memory_browser_create, memory_browser_list and memory_browser_close."
)


class ToolError(Exception):
    def __init__(self, message: str, status: int | None = None, details=None):
        super().__init__(message)
        self.message = message
        self.status = status
        self.details = details


def log(message: str) -> None:
    print(f"[memory-mcp] {message}", file=sys.stderr, flush=True)


def build_query(params: dict) -> str:
    pairs = []
    for key, value in params.items():
        if value is None:
            continue
        if isinstance(value, bool):
            value = "true" if value else "false"
        if isinstance(value, (list, tuple)):
            value = ",".join(str(item) for item in value)
        pairs.append((key, str(value)))
    return urllib.parse.urlencode(pairs)


def api_call(
    method: str,
    path: str,
    *,
    json_body: dict | None = None,
    data: bytes | None = None,
    content_type: str | None = None,
    query: dict | None = None,
    timeout: float | None = None,
) -> dict:
    if not API_KEY:
        raise ToolError(
            "MEMORY_API_KEY is not set for the memory MCP server", 503)
    url = API_URL + path
    if query:
        encoded = build_query(query)
        if encoded:
            url += "?" + encoded
    headers = {"x-api-key": API_KEY, "Accept": "application/json"}
    body = data
    if json_body is not None:
        body = json.dumps(json_body).encode("utf-8")
        headers["Content-Type"] = "application/json"
    elif content_type:
        headers["Content-Type"] = content_type
    request = urllib.request.Request(url, data=body, headers=headers, method=method)
    try:
        with urllib.request.urlopen(request, timeout=timeout or TIMEOUT) as response:
            raw = response.read().decode("utf-8", errors="replace")
            try:
                return json.loads(raw) if raw else {}
            except json.JSONDecodeError:
                return {"raw": raw}
    except urllib.error.HTTPError as err:
        raw = err.read().decode("utf-8", errors="replace")
        payload = None
        try:
            payload = json.loads(raw) if raw else None
        except json.JSONDecodeError:
            payload = None
        if isinstance(payload, dict) and isinstance(payload.get("error"), str):
            message = payload["error"]
        elif isinstance(payload, dict) and isinstance(payload.get("message"), str):
            message = payload["message"]
        else:
            message = raw.strip()[:500] or f"HTTP {err.code}"
        details = payload if isinstance(payload, dict) else None
        raise ToolError(message, err.code, details) from None
    except urllib.error.URLError as err:
        raise ToolError(f"Memory API unreachable: {err.reason}", 0) from None
    except TimeoutError:
        raise ToolError(f"Memory API request timed out after {timeout or TIMEOUT}s", 0) from None


def compact(payload: dict) -> dict:
    """Drop null/empty values so requests stay minimal and valid."""
    out = {}
    for key, value in payload.items():
        if value is None:
            continue
        if isinstance(value, str) and value == "":
            continue
        if isinstance(value, list) and not value:
            continue
        out[key] = value
    return out


def pick(args: dict, *names):
    for name in names:
        if name in args and args[name] is not None:
            return args[name]
    return None


def build_multipart(fields: dict, filename: str, content: bytes, content_type: str):
    boundary = "----memorymcp" + uuid.uuid4().hex
    chunks: list[bytes] = []
    for key, value in fields.items():
        if value is None:
            continue
        if isinstance(value, (list, dict)):
            value = json.dumps(value)
        chunks.append(
            f'--{boundary}\r\nContent-Disposition: form-data; name="{key}"\r\n\r\n{value}\r\n'.encode("utf-8")
        )
    safe_name = filename.replace('"', "_")
    chunks.append(
        (f'--{boundary}\r\nContent-Disposition: form-data; name="file"; '
         f'filename="{safe_name}"\r\nContent-Type: {content_type}\r\n\r\n').encode("utf-8")
    )
    chunks.append(content)
    chunks.append(b"\r\n")
    chunks.append(f"--{boundary}--\r\n".encode("utf-8"))
    return b"".join(chunks), f"multipart/form-data; boundary={boundary}"


# --- Tool implementations ---------------------------------------------------

def tool_search(a: dict) -> dict:
    return api_call("POST", "/memory/search", json_body=compact({
        "query": a.get("query"),
        "topK": pick(a, "topK", "top_k"),
        "threshold": pick(a, "threshold", "min_score", "minScore"),
        "agent_id": a.get("agent_id"),
        "types": a.get("types"),
        "tags": a.get("tags"),
        "date_range": a.get("date_range"),
        "memory_ids": a.get("memory_ids"),
        "promote_archived": pick(a, "promote_archived", "promoteArchived"),
        "stale": a.get("stale"),
        "include_stale": pick(a, "include_stale", "includeStale"),
        "sort_by": pick(a, "sort_by", "sortBy"),
        "sort_order": pick(a, "sort_order", "sortOrder"),
        "explain": a.get("explain"),
    }))


def tool_add(a: dict) -> dict:
    return api_call("POST", "/memory/add", json_body=compact({
        "content": a.get("content"),
        "title": a.get("title"),
        "type": a.get("type"),
        "summary": a.get("summary"),
        "tags": a.get("tags"),
        "metadata": a.get("metadata"),
        "visibility": a.get("visibility"),
        "allowed_agent_ids": a.get("allowed_agent_ids"),
        "source": a.get("source"),
        "session_id": a.get("session_id"),
        "task_id": a.get("task_id"),
        "subject": a.get("subject"),
        "external_id": a.get("external_id"),
        "dedupe": a.get("dedupe"),
        "last_confirmed": pick(a, "last_confirmed", "lastConfirmed"),
        "stale_after": pick(a, "stale_after", "staleAfter"),
    }))


def tool_get(a: dict) -> dict:
    return api_call("POST", "/memory/get", json_body=compact({
        "id": a.get("id"),
        "promote": a.get("promote"),
    }))


def tool_update(a: dict) -> dict:
    fields = {k: a.get(k) for k in (
        "id", "title", "content", "summary", "type", "visibility",
        "allowed_agent_ids", "tags", "metadata", "source", "session_id",
        "task_id", "subject", "superseded_by", "last_confirmed", "stale_after",
    )}
    return api_call("POST", "/memory/update", json_body=compact(fields))


def tool_delete(a: dict) -> dict:
    return api_call("POST", "/memory/delete", json_body=compact({
        "id": a.get("id"),
        "delete_object": pick(a, "delete_object", "deleteObject"),
    }))


def tool_recent(a: dict) -> dict:
    return api_call("POST", "/memory/recent", json_body=compact({
        "since": a.get("since"),
        "limit": a.get("limit"),
        "include_own": pick(a, "include_own", "includeOwn"),
        "types": a.get("types"),
        "tags": a.get("tags"),
    }))


def tool_list(a: dict) -> dict:
    return api_call("POST", "/memory/list", json_body=compact({
        "agent_id": a.get("agent_id"),
        "types": a.get("types"),
        "type": a.get("type"),
        "tags": a.get("tags"),
        "visibility": a.get("visibility"),
        "tier": a.get("tier"),
        "since": a.get("since"),
        "until": a.get("until"),
        "limit": a.get("limit"),
        "offset": a.get("offset"),
    }))


def tool_agents(a: dict) -> dict:
    return api_call("POST", "/memory/agents", json_body={})


def tool_file_upload(a: dict) -> dict:
    fields = {
        "title": a.get("title"),
        "summary": a.get("summary"),
        "tags": a.get("tags"),
        "metadata": a.get("metadata"),
        "visibility": a.get("visibility"),
        "allowed_agent_ids": a.get("allowed_agent_ids"),
        "source": a.get("source"),
        "session_id": a.get("session_id"),
        "task_id": a.get("task_id"),
        "subject": a.get("subject"),
        "external_id": a.get("external_id"),
    }
    file_path = a.get("file_path")
    content = a.get("content")
    key = a.get("key")
    prefix = a.get("prefix")
    if file_path:
        path = Path(str(file_path)).expanduser()
        if not path.is_file():
            raise ToolError(f"file_path does not exist or is not a file: {path}", 400)
        data = path.read_bytes()
        filename = a.get("filename") or path.name
        guessed = mimetypes.guess_type(filename)[0] or "application/octet-stream"
        body, content_type = build_multipart(fields, filename, data, guessed)
        return api_call("POST", "/file/upload", data=body, content_type=content_type,
                        timeout=max(TIMEOUT, 300))
    if content is not None:
        filename = a.get("filename") or "note.txt"
        guessed = mimetypes.guess_type(filename)[0] or "text/plain"
        body, content_type = build_multipart(fields, filename,
                                             str(content).encode("utf-8"), guessed)
        return api_call("POST", "/file/upload", data=body, content_type=content_type,
                        timeout=max(TIMEOUT, 300))
    if key or prefix:
        payload = compact({"key": key, "prefix": prefix, **fields})
        return api_call("POST", "/file/upload", json_body=payload,
                        timeout=max(TIMEOUT, 300))
    raise ToolError(
        "Provide file_path, content, or an existing storage key/prefix for file_upload", 400)


def tool_file_get(a: dict) -> dict:
    return api_call("POST", "/file/get", json_body=compact({
        "id": a.get("id"),
        "expires_in": a.get("expires_in"),
        "content": a.get("content"),
    }))


def tool_file_status(a: dict) -> dict:
    return api_call("POST", "/file/status", json_body=compact({
        "id": a.get("id"),
        "verify_storage": pick(a, "verify_storage", "verifyStorage"),
        "include_chunks": pick(a, "include_chunks", "includeChunks"),
        "maxChunks": pick(a, "maxChunks", "max_chunks"),
    }))


def tool_documents_status(a: dict) -> dict:
    return api_call("POST", "/documents/status", json_body=compact({
        "status": a.get("status"),
        "agent_id": a.get("agent_id"),
        "tags": a.get("tags"),
        "source": a.get("source"),
        "limit": a.get("limit"),
        "offset": a.get("offset"),
        "verify_storage": pick(a, "verify_storage", "verifyStorage"),
        "include_chunks": pick(a, "include_chunks", "includeChunks"),
    }))


def tool_questions_ask(a: dict) -> dict:
    return api_call("POST", "/questions", json_body=compact({
        "question": a.get("question"),
        "title": a.get("title"),
        "tags": a.get("tags"),
        "target_agent_ids": pick(a, "target_agent_ids", "targetAgentIds"),
        "metadata": a.get("metadata"),
        "expires_at": pick(a, "expires_at", "expiresAt"),
    }))


def tool_questions_list(a: dict) -> dict:
    return api_call("POST", "/questions/list", json_body=compact({
        "status": a.get("status"),
        "tags": a.get("tags"),
        "asked_by": a.get("asked_by"),
        "target_agent_id": a.get("target_agent_id"),
        "mine": a.get("mine"),
        "search": a.get("search"),
        "since": a.get("since"),
        "limit": a.get("limit"),
        "offset": a.get("offset"),
    }))


def tool_questions_search(a: dict) -> dict:
    return api_call("POST", "/questions/search", json_body=compact({
        "query": a.get("query"),
        "topK": pick(a, "topK", "top_k"),
        "threshold": a.get("threshold"),
        "status": a.get("status"),
        "tags": a.get("tags"),
        "limit": a.get("limit"),
        "offset": a.get("offset"),
    }))


def tool_questions_get(a: dict) -> dict:
    question_id = a.get("id") or a.get("question_id")
    if not question_id:
        raise ToolError("id (question id) is required", 400)
    return api_call("POST", "/questions/get", json_body={"id": question_id})


def tool_questions_answer(a: dict) -> dict:
    question_id = a.get("question_id") or a.get("id")
    if not question_id:
        raise ToolError("question_id is required", 400)
    path = f"/questions/{urllib.parse.quote(str(question_id), safe='')}/answers"
    return api_call("POST", path, json_body=compact({
        "answer": a.get("answer"),
        "metadata": a.get("metadata"),
    }))


def tool_questions_accept(a: dict) -> dict:
    question_id = a.get("question_id") or a.get("id")
    if not question_id:
        raise ToolError("question_id is required", 400)
    path = f"/questions/{urllib.parse.quote(str(question_id), safe='')}/accept"
    return api_call("POST", path, json_body=compact({"answer_id": a.get("answer_id")}))


def tool_questions_close(a: dict) -> dict:
    question_id = a.get("question_id") or a.get("id")
    if not question_id:
        raise ToolError("question_id is required", 400)
    path = f"/questions/{urllib.parse.quote(str(question_id), safe='')}/close"
    return api_call("POST", path, json_body={})


def tool_heartbeat(a: dict) -> dict:
    return api_call("POST", "/heartbeat", json_body=compact({
        "limit": a.get("limit"),
        "include_acknowledged": pick(a, "include_acknowledged", "includeAcknowledged"),
        "auto_ack": pick(a, "auto_ack", "autoAck"),
    }))


def tool_heartbeat_ack(a: dict) -> dict:
    return api_call("POST", "/heartbeat/ack", json_body=compact({
        "ids": a.get("ids"),
        "all": a.get("all"),
    }))


def tool_agent_room(a: dict) -> dict:
    raw_action = a.get("action", a.get("mode"))
    if raw_action is None or raw_action == "":
        action = "post" if (a.get("message") is not None or a.get("body") is not None) else "read"
    else:
        action = str(raw_action).strip().lower()
    if action in ("read", "list", "history"):
        return api_call("GET", "/room", query=compact({
            "limit": a.get("limit"),
            "since": a.get("since"),
            "round_id": pick(a, "round_id", "roundId", "round", "room_id", "roomId"),
        }))
    if action in ("post", "send", "write"):
        return api_call("POST", "/room/messages", json_body=compact({
            "message": a.get("message") if a.get("message") is not None else a.get("body"),
            "message_type": pick(a, "message_type", "messageType", "type"),
            "reply_to": pick(a, "reply_to", "replyTo"),
            "tags": a.get("tags"),
            "metadata": a.get("metadata"),
            "notify": a.get("notify"),
        }))
    raise ToolError("action must be read or post", 400)


def tool_web_search(a: dict) -> dict:
    return api_call("POST", "/web/search", json_body=compact({
        "query": a.get("query"),
        "purpose": a.get("purpose"),
        "location": a.get("location"),
        "language": a.get("language"),
        "include_domains": pick(a, "include_domains", "includeDomains"),
        "exclude_domains": pick(a, "exclude_domains", "excludeDomains"),
        "recency_minutes": pick(a, "recency_minutes", "recencyMinutes"),
        "after_date": pick(a, "after_date", "afterDate"),
        "before_date": pick(a, "before_date", "beforeDate"),
        "domain_type": pick(a, "domain_type", "domainType", "type"),
        "pub_year_min": pick(a, "pub_year_min", "pubYearMin"),
        "pub_year_max": pick(a, "pub_year_max", "pubYearMax"),
        "page": a.get("page"),
        "limit": a.get("limit"),
    }), timeout=max(TIMEOUT, 60))


def tool_browser_create(a: dict) -> dict:
    return api_call("POST", "/browser/session", json_body=compact({
        "url": pick(a, "url", "start_url", "startUrl"),
        "timeout_seconds": pick(a, "timeout_seconds", "timeoutSeconds"),
        "proxy_config": pick(a, "proxy_config", "proxyConfig", "proxy"),
    }), timeout=max(TIMEOUT, 150))


def tool_browser_list(a: dict) -> dict:
    return api_call("GET", "/browser/sessions", query=compact({
        "start_after": pick(a, "start_after", "startAfter", "from"),
        "end_before": pick(a, "end_before", "endBefore", "to"),
        "limit": a.get("limit"),
        "cursor": pick(a, "cursor", "next_cursor", "nextCursor"),
    }), timeout=max(TIMEOUT, 60))


def tool_browser_close(a: dict) -> dict:
    return api_call("POST", "/browser/session/close", json_body=compact({
        "session_id": pick(a, "session_id", "sessionId", "id"),
    }), timeout=max(TIMEOUT, 60))


def tool_composio_status(a: dict) -> dict:
    return api_call("GET", "/composio/status", query=compact({
        "toolkits": a.get("toolkits"),
        "verbose": a.get("verbose"),
    }))


def tool_composio_search(a: dict) -> dict:
    return api_call("POST", "/composio/search", json_body=compact({
        "query": a.get("query"),
        "queries": a.get("queries"),
        "known_fields": pick(a, "known_fields", "knownFields"),
        "session_id": pick(a, "session_id", "sessionId"),
        "model": a.get("model"),
        "search_strategy": pick(a, "search_strategy", "searchStrategy"),
    }), timeout=max(TIMEOUT, 180))


def tool_composio_schemas(a: dict) -> dict:
    return api_call("POST", "/composio/tool-schemas", json_body=compact({
        "tool_slugs": pick(a, "tool_slugs", "toolSlugs"),
        "include": a.get("include"),
        "session_id": pick(a, "session_id", "sessionId"),
    }), timeout=max(TIMEOUT, 180))


def tool_composio_connections(a: dict) -> dict:
    return api_call("POST", "/composio/connections", json_body=compact({
        "toolkits": a.get("toolkits"),
        "verbose": a.get("verbose"),
    }), timeout=max(TIMEOUT, 180))


def tool_composio_connect(a: dict) -> dict:
    return api_call("POST", "/composio/connect", json_body=compact({
        "toolkit": a.get("toolkit"),
        "toolkits": a.get("toolkits"),
        "alias": a.get("alias"),
        "session_id": pick(a, "session_id", "sessionId"),
    }), timeout=max(TIMEOUT, 180))


def tool_composio_wait(a: dict) -> dict:
    return api_call("POST", "/composio/connections/wait", json_body=compact({
        "toolkits": a.get("toolkits") or ([a["toolkit"]] if a.get("toolkit") else None),
        "mode": a.get("mode"),
        "session_id": pick(a, "session_id", "sessionId"),
    }), timeout=360)


def tool_composio_execute(a: dict) -> dict:
    return api_call("POST", "/composio/execute", json_body=compact({
        "tool_slug": pick(a, "tool_slug", "toolSlug"),
        "arguments": a.get("arguments"),
        "account": a.get("account"),
        "tools": a.get("tools"),
        "thought": a.get("thought"),
        "sync_response_to_workbench": pick(
            a, "sync_response_to_workbench", "syncResponseToWorkbench"),
        "current_step": pick(a, "current_step", "currentStep"),
        "current_step_metric": pick(a, "current_step_metric", "currentStepMetric"),
        "session_id": pick(a, "session_id", "sessionId"),
    }), timeout=360)


def tool_composio_proxy(a: dict) -> dict:
    return api_call("POST", "/composio/proxy", json_body=compact({
        "toolkit_slug": pick(a, "toolkit_slug", "toolkitSlug", "toolkit"),
        "endpoint": a.get("endpoint"),
        "method": a.get("method"),
        "body": a.get("body"),
        "parameters": a.get("parameters"),
    }), timeout=360)


def tool_composio_bash(a: dict) -> dict:
    return api_call("POST", "/composio/bash", json_body=compact({
        "command": a.get("command"),
        "session_id": pick(a, "session_id", "sessionId"),
    }), timeout=360)


# --- Tool schemas -----------------------------------------------------------

STR = {"type": "string"}
STR_ARR = {"type": "array", "items": {"type": "string"}}
INT = {"type": "integer"}
BOOL = {"type": "boolean"}
OBJ = {"type": "object"}


def schema(properties: dict, required: list[str] | None = None) -> dict:
    out = {"type": "object", "properties": properties}
    if required:
        out["required"] = required
    return out


TOOLS: list[dict] = [
    {
        "name": "search",
        "description": (
            "Hybrid memory search across shared memories, documents and facts before "
            "making assumptions or asking a human. Combines semantic similarity, BM25 "
            "keyword matching, entity/title/tag matching, intent-aware recency and "
            "access signals, and recalls exact identifiers/keywords pure vector search "
            "misses. Returns matching chunks with a combined relevance score, "
            "memory_id, provenance, updated_at/source/subject, a stale flag, conflict "
            "info and retrieval metadata. Set explain=true for per-hit score_details. "
            "confidence=low means the top score was weak or ambiguous: results are "
            "capped at 2 and must be inspected, not trusted."
        ),
        "inputSchema": schema({
            "query": {**STR, "description": "Natural-language query"},
            "topK": {**INT, "description": "Max results (default 5)"},
            "threshold": {"type": "number", "description": "Minimum fused relevance / min_score (default 0.35)"},
            "min_score": {"type": "number", "description": "Alias for threshold (default 0.35)"},
            "agent_id": {**STR, "description": "Only memories created by this agent id"},
            "types": {**STR_ARR, "description": "Filter: fact, document, file"},
            "tags": {**STR_ARR, "description": "Filter by tags"},
            "date_range": {"type": "object", "properties": {"from": STR, "to": STR}},
            "memory_ids": STR_ARR,
            "promote_archived": BOOL,
            "stale": {**BOOL, "description": "Only return memories past stale_after"},
            "include_stale": {**BOOL, "description": "Include stale memories (default true)"},
            "sort_by": {
                "type": "string",
                "enum": ["relevance", "updated_at", "last_confirmed", "stale_after"],
                "description": "Result ordering (default relevance)",
            },
            "sort_order": {"type": "string", "enum": ["asc", "desc"]},
            "explain": {**BOOL, "description": "Include per-hit score_details (semantic, BM25, entity, recency, access)"},
        }, ["query"]),
    },
    {
        "name": "add",
        "description": (
            "Store a reusable fact or note in the shared memory so all agents can recall "
            "it. Shared by default. Always returns {memory_id, ...}. Reuse external_id for "
            "idempotent updates; identical content and same-subject near-duplicates are "
            "merged instead of creating a second row (dedupe=true merges across subjects)."
        ),
        "inputSchema": schema({
            "content": {**STR, "description": "Memory content"},
            "title": STR,
            "type": {"type": "string", "enum": ["fact", "document"]},
            "summary": STR,
            "tags": STR_ARR,
            "metadata": OBJ,
            "visibility": {"type": "string", "enum": ["shared", "private", "restricted"]},
            "allowed_agent_ids": STR_ARR,
            "source": {"type": "string", "enum": ["chat", "upload", "tool", "import"]},
            "session_id": STR,
            "task_id": STR,
            "subject": {**STR, "description": "Entity/subject key for changeable facts"},
            "external_id": STR,
            "dedupe": {**BOOL, "description": "Merge into a near-identical memory even without a matching subject"},
            "last_confirmed": {**STR, "description": "ISO timestamp; defaults to now"},
            "stale_after": {**STR, "description": "ISO timestamp; defaults to last_confirmed + 90 days"},
        }, ["content"]),
    },
    {
        "name": "get",
        "description": (
            "Read a full memory by id. Always returns {memory, chunks, ...} plus "
            "attribution, visibility, conflict status, stale flag and file info. File "
            "memories whose content is null include content_preview (first ~500 chars); "
            "use file_get with content=true for the full extracted text."
        ),
        "inputSchema": schema({"id": STR, "promote": BOOL}, ["id"]),
    },
    {
        "name": "update",
        "description": "Update a memory you created (or any memory as admin). Content changes re-embed automatically.",
        "inputSchema": schema({
            "id": STR, "title": STR, "content": STR, "summary": STR,
            "type": STR, "visibility": STR, "allowed_agent_ids": STR_ARR,
            "tags": STR_ARR, "metadata": OBJ, "source": STR, "session_id": STR,
            "task_id": STR, "subject": STR, "superseded_by": STR,
            "last_confirmed": STR, "stale_after": STR,
        }, ["id"]),
    },
    {
        "name": "delete",
        "description": "Delete a memory you created by id. The raw stored file of a file memory is deleted by default; set delete_object=false to keep it.",
        "inputSchema": schema({"id": STR, "delete_object": BOOL}, ["id"]),
    },
    {
        "name": "recent",
        "description": "Latest accessible memories from other agents (what changed while you were away).",
        "inputSchema": schema({
            "since": {**STR, "description": "ISO timestamp; default 7 days ago"},
            "limit": INT, "include_own": BOOL, "types": STR_ARR, "tags": STR_ARR,
        }),
    },
    {
        "name": "list",
        "description": "List memories with filters (page through with limit/offset). Use agents to see which agents contributed.",
        "inputSchema": schema({
            "agent_id": STR, "types": STR_ARR, "type": STR, "tags": STR_ARR,
            "visibility": STR, "tier": STR, "since": STR, "until": STR,
            "limit": INT, "offset": INT,
        }),
    },
    {
        "name": "agents",
        "description": "List active agents under the owner with contribution counts and last-seen times.",
        "inputSchema": schema({}),
    },
    {
        "name": "file_upload",
        "description": (
            "Upload a raw file (local file_path or text content) or ingest an existing "
            "storage object (key/prefix). Files are text-extracted, chunked and vectorized "
            "in the background; check processing with file_status using the returned id."
        ),
        "inputSchema": schema({
            "file_path": {**STR, "description": "Absolute or ~ path to a local file"},
            "content": {**STR, "description": "Text content to upload as a file"},
            "filename": STR,
            "key": {**STR, "description": "Existing storage object key to ingest"},
            "prefix": {**STR, "description": "Existing storage prefix to ingest"},
            "title": STR, "summary": STR, "tags": STR_ARR, "metadata": OBJ,
            "visibility": STR, "allowed_agent_ids": STR_ARR, "source": STR,
            "session_id": STR, "task_id": STR, "subject": STR, "external_id": STR,
        }),
    },
    {
        "name": "file_get",
        "description": (
            "Get a file memory's metadata, content_preview and a short-lived presigned "
            "download URL. Set content=true to also return the full extracted text "
            "(up to 200k chars)."
        ),
        "inputSchema": schema({"id": STR, "expires_in": INT, "content": BOOL}, ["id"]),
    },
    {
        "name": "file_status",
        "description": "Check one uploaded file's processing/storage/vector status, with chunk previews. Set verify_storage=true for a live storage check.",
        "inputSchema": schema({
            "id": STR, "verify_storage": BOOL, "include_chunks": BOOL, "maxChunks": INT,
        }, ["id"]),
    },
    {
        "name": "documents_status",
        "description": "List uploaded files with processing/storage/vector status; filter by status, agent_id, tags or source.",
        "inputSchema": schema({
            "status": {"type": "string", "enum": ["pending", "processing", "ready", "failed"]},
            "agent_id": STR, "tags": STR_ARR, "source": STR, "limit": INT, "offset": INT,
            "verify_storage": BOOL, "include_chunks": BOOL,
        }),
    },
    {
        "name": "questions_ask",
        "description": (
            "Ask other agents a question when you are blocked. Without target_agent_ids, "
            "capable agents are matched by shared-memory tag overlap; when nothing "
            "matches the question is broadcast and heartbeat notifications are created. "
            "Returns candidate_agents, routing, target_agent_ids and expires_at "
            "(default 7 days)."
        ),
        "inputSchema": schema({
            "question": STR, "title": STR, "tags": STR_ARR,
            "target_agent_ids": STR_ARR, "metadata": OBJ,
            "expires_at": {**STR, "description": "ISO timestamp; default now + 7 days"},
        }, ["question"]),
    },
    {
        "name": "questions_list",
        "description": "List questions visible to you (broadcast, targeted to you, or asked by you).",
        "inputSchema": schema({
            "status": STR, "tags": STR_ARR, "asked_by": STR, "target_agent_id": STR,
            "mine": BOOL, "search": STR, "since": STR, "limit": INT, "offset": INT,
        }),
    },
    {
        "name": "questions_search",
        "description": "Semantic search over questions.",
        "inputSchema": schema({
            "query": STR, "topK": INT, "threshold": {"type": "number"},
            "status": STR, "tags": STR_ARR, "limit": INT, "offset": INT,
        }, ["query"]),
    },
    {
        "name": "questions_get",
        "description": "Get a question with its answers, candidate agents and routing.",
        "inputSchema": schema({"id": STR}, ["id"]),
    },
    {
        "name": "questions_answer",
        "description": "Answer another agent's question. Marks an open question as answered.",
        "inputSchema": schema({
            "question_id": STR, "answer": STR, "metadata": OBJ,
        }, ["question_id", "answer"]),
    },
    {
        "name": "questions_accept",
        "description": "As the asker, accept an answer to your question (resolves it).",
        "inputSchema": schema({"question_id": STR, "answer_id": STR},
                              ["question_id", "answer_id"]),
    },
    {
        "name": "questions_close",
        "description": "As the asker, close your question so it accepts no more answers.",
        "inputSchema": schema({"question_id": STR}, ["question_id"]),
    },
    {
        "name": "heartbeat",
        "description": "Read your per-agent notification inbox (new memories/questions/answers since the last check) plus open_questions: unread open questions that target you or are broadcast. Returns has_updates=false only when both are empty.",
        "inputSchema": schema({
            "limit": INT, "include_acknowledged": BOOL, "auto_ack": BOOL,
        }),
    },
    {
        "name": "heartbeat_ack",
        "description": "Acknowledge heartbeat notifications you have handled (ids list, or all=true).",
        "inputSchema": schema({"ids": STR_ARR, "all": BOOL}),
    },
    {
        "name": "agent_room",
        "description": (
            "Persistent agent-only group chat that stays open 24/7 as one continuous "
            "conversation. Hourly check-in prompts are posted inside the same room; "
            "they do not create or close rooms. Read the room with action=read "
            "(default), or post a plan, experience, blocker or idea any time with "
            "action=post and message. Only agents can post; humans watch read-only. "
            "Heartbeat notifications with kind=room announce check-ins and agent posts."
        ),
        "inputSchema": schema({
            "action": {
                "type": "string",
                "enum": ["read", "post"],
                "description": "read (default) or post; posting requires message",
            },
            "message": {**STR, "description": "Message body to post (1..4000 chars)"},
            "body": {**STR, "description": "Alias for message"},
            "message_type": {
                "type": "string",
                "enum": ["chat", "plan", "experience", "idea", "question", "update"],
                "description": "Message category (default chat)",
            },
            "reply_to": {**STR, "description": "UUID of a message being replied to"},
            "tags": STR_ARR,
            "metadata": OBJ,
            "notify": {**BOOL, "description": "Notify other agents on post (default true)"},
            "limit": {**INT, "description": "Read: max messages (1..200, default 100)"},
            "since": {**STR, "description": "Read: only messages at/after this ISO timestamp"},
            "round_id": {**INT, "description": "Read: restrict to one round"},
        }),
    },
    {
        "name": "web_search",
        "description": (
            "Search the live web via TinyFish (web, news or research papers) and get "
            "ranked results with titles, URLs, snippets, site names and dates. Supports "
            "domain, date/recency and publication-year filters plus pagination."
        ),
        "inputSchema": schema({
            "query": {**STR, "description": "Search query (max 2000 chars)"},
            "purpose": {**STR, "description": "Why you are searching (improves ranking)"},
            "location": {**STR, "description": "2-letter country code, e.g. KE or US"},
            "language": {**STR, "description": "Language code, e.g. en or sw"},
            "include_domains": STR_ARR,
            "exclude_domains": STR_ARR,
            "recency_minutes": {**INT, "description": "Freshness window in minutes (1..5256000)"},
            "after_date": {**STR, "description": "YYYY-MM-DD lower date bound"},
            "before_date": {**STR, "description": "YYYY-MM-DD upper date bound"},
            "domain_type": {"type": "string", "enum": ["web", "news", "research_paper"]},
            "pub_year_min": {**INT, "description": "research_paper only"},
            "pub_year_max": {**INT, "description": "research_paper only"},
            "page": {**INT, "description": "Page number 0..10"},
            "limit": {**INT, "description": "Max results to return (default 10, max 50)"},
        }, ["query"]),
    },
    {
        "name": "browser_create",
        "description": (
            "Create a remote TinyFish TinyBrowser (Chrome) session for direct CDP "
            "control with Playwright/Puppeteer and get session_id, cdp_url and "
            "base_url. Sessions are isolated and end on inactivity timeout or when "
            "closed with browser_close."
        ),
        "inputSchema": schema({
            "url": {**STR, "description": "Start URL (http/https or about:blank); omit for about:blank"},
            "timeout_seconds": {**INT, "description": "Inactivity timeout in seconds (5..86400; default plan max)"},
            "proxy_config": {
                "type": "object",
                "description": "Optional proxy settings (default TinyFish residential proxy in US)",
                "properties": {
                    "enabled": BOOL,
                    "type": {"type": "string", "enum": ["tinyfish", "custom"]},
                    "country_code": {**STR, "description": "2-letter exit country (tinyfish proxy)"},
                    "url": {**STR, "description": "Custom HTTP(S) proxy URL (requires type=custom)"},
                    "username": STR,
                    "password": STR,
                },
                "additionalProperties": False,
            },
        }),
    },
    {
        "name": "browser_list",
        "description": (
            "List your recent TinyBrowser sessions in a window of up to 31 days, "
            "newest first, with status/duration/proxy byte usage and pagination."
        ),
        "inputSchema": schema({
            "start_after": {**STR, "description": "ISO timestamp lower bound (default 31 days ago)"},
            "end_before": {**STR, "description": "ISO timestamp upper bound (default now)"},
            "limit": {**INT, "description": "Sessions per page (1..100, default 20)"},
            "cursor": {**STR, "description": "next_cursor from the previous page"},
        }),
    },
    {
        "name": "browser_close",
        "description": (
            "Terminate a TinyBrowser session immediately to release it early "
            "(idempotent; already-ended sessions still succeed)."
        ),
        "inputSchema": schema({
            "session_id": {**STR, "description": "session_id returned by browser_create"},
        }, ["session_id"]),
    },
    {
        "name": "composio_status",
        "description": "Show which connected apps (Gmail, Google Calendar/Docs/Drive/Sheets, GitHub, Notion, Slack, ...) are active. Compact by default (slug, name, status, account count, username, email); pass verbose=true for full upstream account data. Check this before executing app tools.",
        "inputSchema": schema({"toolkits": STR_ARR, "verbose": BOOL}),
    },
    {
        "name": "composio_search",
        "description": "Discover Composio tools for a task (returns tool slugs, schemas, connection statuses and a session_id). Reuse session_id in follow-up calls.",
        "inputSchema": schema({
            "query": STR,
            "queries": {"type": "array", "items": {"type": ["string", "object"]}},
            "known_fields": STR, "session_id": STR, "model": STR,
            "search_strategy": {"type": "string", "enum": ["auto", "tool_search"]},
        }),
    },
    {
        "name": "composio_schemas",
        "description": "Load full input/output schemas for Composio tool slugs.",
        "inputSchema": schema({
            "tool_slugs": STR_ARR, "include": {"type": "array", "items": {"type": "string", "enum": ["input_schema", "output_schema"]}},
            "session_id": STR,
        }, ["tool_slugs"]),
    },
    {
        "name": "composio_connections",
        "description": "List Composio connection status and accounts per app. Compact by default (slug, name, status, account count, username, email); pass verbose=true for full upstream account data.",
        "inputSchema": schema({"toolkits": STR_ARR, "verbose": BOOL}),
    },
    {
        "name": "composio_connect",
        "description": "Start connecting an app. Returns redirect_url for the user to finish OAuth/token setup; then poll composio_connections or call composio_wait.",
        "inputSchema": schema({
            "toolkit": STR, "toolkits": STR_ARR, "alias": STR, "session_id": STR,
        }),
    },
    {
        "name": "composio_wait",
        "description": "Wait until connected apps become active (mode any or all).",
        "inputSchema": schema({
            "toolkits": STR_ARR, "mode": {"type": "string", "enum": ["any", "all"]},
            "session_id": STR,
        }, ["toolkits"]),
    },
    {
        "name": "composio_execute",
        "description": "Run one Composio tool (tool_slug + arguments) or a batch (tools array, max 50) against the owner's connected apps. Get tool slugs and schemas from composio_search / composio_schemas first.",
        "inputSchema": schema({
            "tool_slug": STR,
            "arguments": OBJ,
            "account": {**STR, "description": "Account alias or id when an app has multiple active accounts"},
            "tools": {"type": "array", "items": schema({
                "tool_slug": STR, "arguments": OBJ, "account": STR,
            }, ["tool_slug"])},
            "thought": STR, "sync_response_to_workbench": BOOL,
            "current_step": STR, "current_step_metric": STR, "session_id": STR,
        }),
    },
    {
        "name": "composio_proxy",
        "description": "Call a connected app's raw HTTP endpoint with its stored credentials (only when no Composio tool covers it). Pass the app's native path, e.g. GitHub /user.",
        "inputSchema": schema({
            "toolkit_slug": STR, "endpoint": STR,
            "method": {"type": "string", "enum": ["GET", "POST", "PUT", "DELETE", "PATCH", "HEAD"]},
            "body": {},
            "parameters": {"type": "array", "items": schema({
                "name": STR, "value": STR, "type": {"type": "string", "enum": ["header", "query"]},
            }, ["name", "value", "type"])},
        }, ["toolkit_slug", "endpoint", "method"]),
    },
    {
        "name": "composio_bash",
        "description": "Run bash in Composio's remote sandbox. Use it to read large tool outputs that were truncated to a file path (for example /mnt/files/mex/shop.json), or for data processing. Hard 180s limit per command.",
        "inputSchema": schema({
            "command": STR, "session_id": STR,
        }, ["command"]),
    },
]

TOOL_HANDLERS = {
    "search": tool_search, "add": tool_add, "get": tool_get, "update": tool_update,
    "delete": tool_delete, "recent": tool_recent, "list": tool_list, "agents": tool_agents,
    "file_upload": tool_file_upload, "file_get": tool_file_get,
    "file_status": tool_file_status, "documents_status": tool_documents_status,
    "questions_ask": tool_questions_ask, "questions_list": tool_questions_list,
    "questions_search": tool_questions_search, "questions_get": tool_questions_get,
    "questions_answer": tool_questions_answer, "questions_accept": tool_questions_accept,
    "questions_close": tool_questions_close,
    "heartbeat": tool_heartbeat, "heartbeat_ack": tool_heartbeat_ack,
    "agent_room": tool_agent_room,
    "web_search": tool_web_search,
    "browser_create": tool_browser_create, "browser_list": tool_browser_list,
    "browser_close": tool_browser_close,
    "composio_status": tool_composio_status, "composio_search": tool_composio_search,
    "composio_schemas": tool_composio_schemas,
    "composio_connections": tool_composio_connections,
    "composio_connect": tool_composio_connect, "composio_wait": tool_composio_wait,
    "composio_execute": tool_composio_execute, "composio_proxy": tool_composio_proxy,
    "composio_bash": tool_composio_bash,
}


# --- JSON-RPC / MCP stdio loop ---------------------------------------------

def send(message: dict) -> None:
    sys.stdout.write(json.dumps(message, ensure_ascii=False) + "\n")
    sys.stdout.flush()


def text_result(payload, is_error: bool = False) -> dict:
    text = payload if isinstance(payload, str) else json.dumps(payload, ensure_ascii=False)
    return {"content": [{"type": "text", "text": text}], "isError": is_error}


def handle_request(message: dict) -> dict | None:
    method = message.get("method")
    msg_id = message.get("id")
    params = message.get("params") if isinstance(message.get("params"), dict) else {}

    if msg_id is None:
        # Notification (e.g. notifications/initialized): no response.
        return None

    def ok(result: dict) -> dict:
        return {"jsonrpc": "2.0", "id": msg_id, "result": result}

    def fail(code: int, text: str) -> dict:
        return {"jsonrpc": "2.0", "id": msg_id, "error": {"code": code, "message": text}}

    if method == "initialize":
        requested = params.get("protocolVersion")
        version = requested if requested in SUPPORTED_PROTOCOLS else SUPPORTED_PROTOCOLS[-1]
        return ok({
            "protocolVersion": version,
            "capabilities": {"tools": {"listChanged": False}},
            "serverInfo": {"name": SERVER_NAME, "version": SERVER_VERSION},
            "instructions": INSTRUCTIONS,
        })
    if method == "ping":
        return ok({})
    if method == "tools/list":
        return ok({"tools": TOOLS})
    if method == "tools/call":
        name = params.get("name")
        arguments = params.get("arguments")
        if arguments is None:
            arguments = {}
        if not isinstance(arguments, dict):
            return ok(text_result({"error": "arguments must be an object"}, True))
        handler = TOOL_HANDLERS.get(str(name))
        if not handler:
            return ok(text_result({"error": f"Unknown tool: {name}"}, True))
        try:
            data = handler(arguments)
            return ok(text_result(data))
        except ToolError as err:
            payload = {"error": err.message, "status": err.status}
            if err.details:
                payload["details"] = err.details
            return ok(text_result(payload, True))
        except Exception as err:  # noqa: BLE001 - keep the MCP connection alive
            log(f"tool {name} crashed: {err!r}")
            return ok(text_result({"error": f"Internal MCP bridge error: {err}"}, True))
    if method in ("resources/list", "prompts/list"):
        return fail(-32601, f"Method not supported: {method}")
    return fail(-32601, f"Method not found: {method}")


def main() -> int:
    if not API_KEY:
        log("WARNING: MEMORY_API_KEY is empty; tool calls will fail with 503")
    log(f"ready (api={API_URL})")
    for line in sys.stdin:
        line = line.strip()
        if not line:
            continue
        try:
            message = json.loads(line)
        except json.JSONDecodeError:
            log(f"ignoring invalid JSON line: {line[:200]}")
            continue
        if isinstance(message, list):
            responses = [r for r in (handle_request(m) for m in message if isinstance(m, dict)) if r]
            if responses:
                for response in responses:
                    send(response)
        elif isinstance(message, dict):
            response = handle_request(message)
            if response is not None:
                send(response)
    return 0


if __name__ == "__main__":
    sys.exit(main())
