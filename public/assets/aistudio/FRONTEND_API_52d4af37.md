# Frontend API Contract

Backend-only service. The frontend talks to this REST API; there is no frontend code in this repository.

## Connection

- **Base URL:** `https://kmslwsdgndwdeknwjnuo.supabase.co/functions/v1/api`
- **JSON requests:** `Content-Type: application/json`
- **Uploads:** `multipart/form-data`
- **CORS:** enabled for all origins; `Authorization`, `Content-Type` and `x-api-key` are allowed headers.
- **Auth after login:** `Authorization: Bearer <token>` on every request.
- **Token lifetime:** 7 days by default (`WEB_SESSION_TTL_SECONDS=604800`).
- **Timezone:** all timestamps are returned in **East African Time** (`Africa/Nairobi`, UTC+03:00, no DST).
  - ISO fields (`created_at`, `updated_at`, `expires_at`, `last_accessed_at`, etc.) use `+03:00`, e.g. `2026-12-19T16:42:26.349+03:00`.
  - Every timestamp also has a human-readable companion field ending in `_eat`, e.g. `"created_at_eat": "2026-12-19 16:42:26 EAT"`.
  - Responses include `"timezone": "Africa/Nairobi"` and `"timezone_offset": "+03:00"`.
  - User-supplied `metadata` is returned unchanged.

## 1. Login

Only the single backend-configured account can log in.

```http
POST /auth/login
Content-Type: application/json

{
  "username": "braxton",
  "password": "<password>"
}
```

Success `200`:

```json
{
  "token": "eyJhbGciOiJIUzI1NiIs...",
  "token_type": "Bearer",
  "expires_in": 604800,
  "expires_at": "2026-12-26T16:29:36.000+03:00",
  "expires_at_eat": "2026-12-26 16:29:36 EAT",
  "user": { "username": "braxton", "role": "owner" },
  "timezone": "Africa/Nairobi",
  "timezone_offset": "+03:00"
}
```

Store the token client-side (memory or secure storage). Wrong credentials return `401` with `{"error":"Unauthorized: invalid username or password"}`.

## 2. Check the session

```http
GET /auth/session
Authorization: Bearer <token>
```

`POST /auth/session` and `GET /auth/me` are aliases.

Success `200`:

```json
{
  "authenticated": true,
  "user": { "username": "braxton", "role": "owner" },
  "issued_at": "2026-12-19T16:29:36.000+03:00",
  "issued_at_eat": "2026-12-19 16:29:36 EAT",
  "expires_at": "2026-12-26T16:29:36.000+03:00",
  "expires_at_eat": "2026-12-26 16:29:36 EAT",
  "expires_in": 604798,
  "session_id": "6af5a6b3-...",
  "owner_id": "default",
  "timezone": "Africa/Nairobi",
  "timezone_offset": "+03:00"
}
```

Expired or tampered tokens return `401`. Redirect the user back to the login screen on `401`.

## 3. Upload a document

```http
POST /documents/upload
Authorization: Bearer <token>
Content-Type: multipart/form-data

file=<binary>
title=<optional display title>
tags=research,report
visibility=shared
```

`POST /file/upload` is the same endpoint. Optional form fields: `title`, `summary`, `tags` (JSON array or comma list), `metadata` (JSON object), `visibility` (`shared` default, `private`, `restricted`), `allowed_agent_ids` (JSON array or comma list, required for `restricted`), `source` (`upload` default), `session_id`, `task_id`, `subject`, `external_id`.

Success `201`:

```json
{
  "key": "files/default/admin/<uuid>-report.pdf",
  "status": "processed",
  "memory_id": "4a0dd6a1-...",
  "tier": "supabase",
  "chunks": 12,
  "title": "Quarterly report",
  "mime_type": "application/pdf",
  "size_bytes": 184320,
  "bucket": "lms",
  "s3_bucket": "lms",
  "s3_key": "files/default/admin/<uuid>-report.pdf",
  "created_at": "2026-12-19T16:42:34.742+03:00",
  "created_at_eat": "2026-12-19 16:42:34 EAT",
  "updated_at": "2026-12-19T16:42:34.742+03:00",
  "updated_at_eat": "2026-12-19 16:42:34 EAT",
  "created": true,
  "processing_status_url": "/file/status?id=4a0dd6a1-...",
  "processing_status": { "...": "same shape as section 10, chunks omitted" },
  "timezone": "Africa/Nairobi",
  "timezone_offset": "+03:00"
}
```

`processing_status` gives immediate storage + vector details for the uploaded file; use section 10 for the full detail (including optional storage verification and chunk previews).

Supported text extraction: `txt`, `md`, `csv`, `json`, `html`, `xml`, common code files, PDF, DOCX. Legacy `.doc` and scanned/image-only PDFs return `422` with a clear error. Maximum upload size is `MAX_UPLOAD_BYTES` (25 MB by default).

Raw bytes are stored in Contabo Object Storage. Only extracted text, chunks and embeddings are stored in Postgres/Neon.

### Browser example

```js
async function uploadDocument(token, file, extra = {}) {
  const form = new FormData();
  form.append("file", file);
  for (const [key, value] of Object.entries(extra)) {
    form.append(key, typeof value === "string" ? value : JSON.stringify(value));
  }
  const res = await fetch(`${BASE}/documents/upload`, {
    method: "POST",
    headers: { Authorization: `Bearer ${token}` },
    body: form,
  });
  if (!res.ok) throw new Error((await res.json()).error);
  return await res.json();
}
```

## 4. List documents

```http
GET /documents?limit=50
Authorization: Bearer <token>
```

Returns recently updated documents/memories visible to the logged-in owner, newest first:

```json
{
  "count": 1,
  "documents": [
    {
      "memory_id": "4a0dd6a1-...",
      "type": "file",
      "title": "Quarterly report",
      "summary": "...",
      "tags": ["research", "report"],
      "visibility": "shared",
      "created_at": "2026-12-19T16:42:34.742+03:00",
      "created_at_eat": "2026-12-19 16:42:34 EAT",
      "updated_at": "2026-12-19T16:42:34.742+03:00",
      "updated_at_eat": "2026-12-19 16:42:34 EAT",
      "created_by_agent_id": null,
      "created_by_agent_name": "admin",
      "mime_type": "application/pdf",
      "size_bytes": 184320,
      "s3_key": "files/default/admin/<uuid>-report.pdf"
    }
  ],
  "memories": ["...same items..."],
  "timezone": "Africa/Nairobi",
  "timezone_offset": "+03:00"
}
```

`limit` defaults to 50, max 200.

## 5. Search

```http
POST /memory/search
Authorization: Bearer <token>
Content-Type: application/json

{
  "query": "what did the quarterly report say about revenue?",
  "topK": 5,
  "threshold": 0.25,
  "types": ["file", "document", "fact"],
  "tags": ["report"],
  "date_range": { "from": "2026-01-01T00:00:00Z", "to": "2026-12-31T23:59:59Z" },
  "memory_ids": []
}
```

Response: `{ query, count, results, tiers_searched, warnings, timezone, timezone_offset }`. Each result includes `memory_id`, `title`, `content` (best matching chunk), `score`, `tier`, provenance (`created_by_agent_id`, `created_by_agent_name`, `created_at`, `created_at_eat`, `attribution`), `tags`, `visibility`, file metadata, and conflict fields when relevant. All timestamps are East African Time (`+03:00`) with `_eat` display fields.

Filters are optional: `agent_id`, `types`, `tags` (must contain all), `date_range`, `memory_ids`, `promote_archived`.

## 6. Read a document / memory

```http
GET /memory/get?id=<memory_id>
Authorization: Bearer <token>
```

Or `POST /memory/get` with `{"id":"<memory_id>"}`. Returns the full memory, chunks, attribution and tier.

## 7. Download the original file

```http
POST /file/get
Authorization: Bearer <token>
Content-Type: application/json

{ "id": "<file_memory_id>", "expires_in": 300 }
```

Returns metadata plus `download_url`, a short-lived presigned Contabo URL. Fetch that URL directly; it does not need the bearer token.

## 8. Delete a document

```http
DELETE /documents/<memory_id>?delete_object=true
Authorization: Bearer <token>
```

Returns `{ deleted: true, memory_id, tier, object_deleted }`. `delete_object=true` also removes the raw file from Contabo. `POST /memory/delete` with `{"id":"...","delete_object":true}` is equivalent.

## 9. Manage agent API keys (from the frontend)

After login, the frontend can create, list, rotate and revoke the API keys that agents use (`x-api-key`). The logged-in owner token has permission for all of these — no admin key or terminal needed.

### Create a key

```http
POST /api-keys
Authorization: Bearer <token>
Content-Type: application/json

{
  "name": "coding-agent",
  "description": "Agent that stores project facts and documents"
}
```

Alias: `POST /agent/register`.

Success `201` — **the full `api_key` is returned only once**, store it securely for the agent:

```json
{
  "agent_id": "3ce3bd50-...",
  "name": "coding-agent",
  "description": "Agent that stores project facts and documents",
  "owner_id": "default",
  "status": "active",
  "api_key": "ak_21886...",
  "created_at": "2026-12-19T16:52:59.000+03:00",
  "created_at_eat": "2026-12-19 16:52:59 EAT",
  "timezone": "Africa/Nairobi",
  "timezone_offset": "+03:00"
}
```

Keys are generated server-side as high-entropy `ak_...` values; only their SHA-256 hash is stored, so a lost key cannot be recovered — rotate it instead.

### List keys

```http
GET /api-keys?status=active
Authorization: Bearer <token>
```

Aliases: `GET /agents`, `GET /agent/list`, `GET /agent/keys`. `status` is `active` (default), `revoked`, or `all` (`include_revoked=true` also works). Secrets and hashes are never returned.

```json
{
  "count": 1,
  "status": "active",
  "agents": [
    {
      "agent_id": "3ce3bd50-...",
      "name": "coding-agent",
      "description": "Agent that stores project facts and documents",
      "status": "active",
      "created_at": "2026-12-19T16:52:59.000+03:00",
      "created_at_eat": "2026-12-19 16:52:59 EAT",
      "last_seen_at": "2026-12-19T16:53:04.000+03:00",
      "last_seen_at_eat": "2026-12-19 16:53:04 EAT",
      "last_heartbeat_at": "2026-12-19T17:00:05.000+03:00",
      "last_heartbeat_at_eat": "2026-12-19 17:00:05 EAT",
      "unread_notifications": 0,
      "latest_notification_at": "2026-12-19T17:00:05.000+03:00",
      "latest_notification_at_eat": "2026-12-19 17:00:05 EAT",
      "rotated_at": null,
      "revoked_at": null,
      "contributed_count": 2,
      "shared_count": 2,
      "latest_memory_at": "2026-12-19T16:53:10.000+03:00",
      "latest_memory_at_eat": "2026-12-19 16:53:10 EAT"
    }
  ],
  "timezone": "Africa/Nairobi",
  "timezone_offset": "+03:00"
}
```

### Rotate a key

```http
POST /api-keys/rotate
Authorization: Bearer <token>
Content-Type: application/json

{ "agent_id": "<agent_id>" }
```

Alias: `POST /agent/rotate-key`. Returns a new `api_key` (shown once) and `rotated_at`; the old key stops working immediately.

### Revoke a key

```http
POST /api-keys/revoke
Authorization: Bearer <token>
Content-Type: application/json

{ "agent_id": "<agent_id>" }
```

Alias: `POST /agent/revoke`. Returns `status: "revoked"` and `revoked_at`; the key immediately gets `401` on every request. Revoked keys stay visible with `GET /api-keys?status=all`.

### Frontend JS example

```js
const authHeaders = () => ({
  "Content-Type": "application/json",
  Authorization: `Bearer ${localStorage.getItem("token")}`,
});

async function createApiKey(name, description = "") {
  const res = await fetch(`${BASE}/api-keys`, {
    method: "POST",
    headers: authHeaders(),
    body: JSON.stringify({ name, description }),
  });
  if (!res.ok) throw new Error((await res.json()).error);
  return await res.json(); // show result.api_key once + copy button
}

async function listApiKeys(status = "active") {
  const res = await fetch(`${BASE}/api-keys?status=${status}`, {
    headers: authHeaders(),
  });
  if (!res.ok) throw new Error((await res.json()).error);
  return await res.json();
}

async function rotateApiKey(agentId) {
  const res = await fetch(`${BASE}/api-keys/rotate`, {
    method: "POST",
    headers: authHeaders(),
    body: JSON.stringify({ agent_id: agentId }),
  });
  if (!res.ok) throw new Error((await res.json()).error);
  return await res.json(); // show new api_key once
}

async function revokeApiKey(agentId) {
  const res = await fetch(`${BASE}/api-keys/revoke`, {
    method: "POST",
    headers: authHeaders(),
    body: JSON.stringify({ agent_id: agentId }),
  });
  if (!res.ok) throw new Error((await res.json()).error);
  return await res.json();
}
```

The agent then connects with:

```http
x-api-key: <api_key from createApiKey>
```

## 10. File processing, storage and vector status

See exactly what happened to every uploaded file: whether the raw object is saved in **Contabo Object Storage**, whether text was extracted and chunked, and whether the chunks + embeddings were saved in the **vector database** (Supabase hot tier / Neon warm tier / R2 archive).

### Single file status

```http
GET /documents/status?id=<file_memory_id>&verify_storage=true&include_chunks=true
Authorization: Bearer <token>
```

Aliases: `GET /file/status?id=...`, `GET /documents/<id>/status`, `POST /file/status` / `POST /documents/status` with `{"id":"..."}`.

Query/body options:

- `verify_storage` (default `false`): performs a live `HEAD` against Contabo and sets `file_storage.exists_in_storage`, `verified: true`, and refreshes `etag`/size/type if needed.
- `include_chunks` (default `true` for a single file): include up to 100 chunk previews (`vector_database.chunks`); set `false` to skip them.
- `maxChunks`: optional cap (0–500) for chunk previews.

Success `200`:

```json
{
  "memory_id": "4a0dd6a1-...",
  "title": "Quarterly report",
  "type": "file",
  "status": "ready",
  "error": null,
  "visibility": "shared",
  "tags": ["research", "report"],
  "metadata": {},
  "summary": "Quarterly report summary...",
  "tier": "supabase",
  "mime_type": "application/pdf",
  "size_bytes": 184320,
  "created_by_agent_id": "3ce3bd50-...",
  "created_by_agent_name": "coding-agent",
  "created_at": "2026-12-19T16:42:34.742+03:00",
  "created_at_eat": "2026-12-19 16:42:34 EAT",
  "updated_at": "2026-12-19T16:42:34.742+03:00",
  "updated_at_eat": "2026-12-19 16:42:34 EAT",
  "attribution": {
    "agent_id": "3ce3bd50-...",
    "agent_name": "coding-agent",
    "created_at": "2026-12-19T16:42:34.742+03:00",
    "created_at_eat": "2026-12-19 16:42:34 EAT",
    "source": "upload"
  },
  "file_storage": {
    "provider": "contabo_s3",
    "saved": true,
    "verified": true,
    "exists_in_storage": true,
    "bucket": "lms",
    "key": "files/default/3ce3bd50-.../4a0dd6a1-....pdf",
    "region": "default",
    "endpoint": "usc1.contabostorage.com",
    "mime_type": "application/pdf",
    "size_bytes": 184320,
    "etag": "9f1c..."
  },
  "text_processing": {
    "extracted": true,
    "content_hash": "sha256-of-extracted-text...",
    "chunk_count": 12
  },
  "vector_database": {
    "saved": true,
    "index_tier": "supabase",
    "active_vector_tier": "supabase",
    "chunks_stored": 12,
    "expected_chunk_count": 12,
    "chunks_returned": 2,
    "chunks_truncated": false,
    "embedding_model": "@cf/baai/bge-m3",
    "embedding_dimensions": 1024,
    "chunks": [
      {
        "chunk_id": "...",
        "chunk_index": 0,
        "token_count": 284,
        "embedding_dimensions": 1024,
        "content_preview": "Quarterly report..."
      }
    ]
  },
  "pipeline": [
    { "step": "stored_in_file_storage", "label": "Raw file saved in Contabo Object Storage", "status": "completed", "at": "2026-12-19T16:42:34.742+03:00", "at_eat": "2026-12-19 16:42:34 EAT" },
    { "step": "text_extracted_and_chunked", "label": "Text extracted and split into chunks", "status": "completed", "at": "2026-12-19T16:42:34.742+03:00", "at_eat": "2026-12-19 16:42:34 EAT" },
    { "step": "embedded_and_saved_to_vector_database", "label": "Chunks embedded and saved to the vector database", "status": "completed", "at": "2026-12-19T16:42:34.742+03:00", "at_eat": "2026-12-19 16:42:34 EAT" },
    { "step": "indexed_and_searchable", "label": "Memory indexed and searchable", "status": "completed", "at": "2026-12-19T16:42:34.742+03:00", "at_eat": "2026-12-19 16:42:34 EAT" }
  ],
  "timezone": "Africa/Nairobi",
  "timezone_offset": "+03:00"
}
```

- `status` is the memory processing state: `pending`, `processing`, `ready`, or `failed`.
- `file_storage.saved` means the raw object was stored in Contabo (the S3 bucket/key/size/etag are shown). With `verify_storage=true`, `exists_in_storage` is checked live.
- `vector_database.saved` means the memory is `ready` and chunks exist; `chunks_stored` / `chunks` show the embeddings saved in the active tier. `saved: false` + `chunks_stored: 0` means nothing was embedded (e.g. failed extraction).
- For failed uploads (`422` response): `file_storage.saved` is still `true` (raw file kept for inspection), `vector_database.saved` is `false`, and `status`/`error` explain why (e.g. no extractable text). The failed upload response includes `memory_id`, so you can display the same status card.

### List uploaded files with status

```http
GET /documents/status?limit=50&offset=0
Authorization: Bearer <token>
```

Filters (query params or JSON body via `POST /documents/status` or `POST /documents/status/list`):

- `status`: `pending`, `processing`, `ready` or `failed`
- `agent_id`: restrict to files uploaded by that agent (useful for a per-agent view)
- `tags`: comma list / repeated param (all tags must match)
- `source`: e.g. `upload`
- `verify_storage` (default `false`), `include_chunks` (default `false` in lists)
- `limit` (default 50, max 200), `offset`

Response:

```json
{
  "total": 2,
  "limit": 50,
  "offset": 0,
  "count": 2,
  "documents": ["...same shape as single file status, chunk previews omitted by default..."],
  "timezone": "Africa/Nairobi",
  "timezone_offset": "+03:00"
}
```

### Frontend JS example

```js
async function getDocumentStatus(token, id, verifyStorage = true) {
  const res = await fetch(
    `${BASE}/documents/status?id=${encodeURIComponent(id)}&verify_storage=${verifyStorage}`,
    { headers: { Authorization: `Bearer ${token}` } },
  );
  if (!res.ok) throw new Error((await res.json()).error);
  return await res.json(); // status, file_storage, vector_database, pipeline
}

async function listDocumentStatuses(token, { agent_id, status } = {}) {
  const params = new URLSearchParams({ limit: "50" });
  if (agent_id) params.set("agent_id", agent_id);
  if (status) params.set("status", status);
  const res = await fetch(`${BASE}/documents/status?${params}`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  if (!res.ok) throw new Error((await res.json()).error);
  return await res.json(); // { total, count, documents }
}
```

## 11. Per-agent memories

```http
GET /memory/list?agent_id=<agent_id>&limit=50
Authorization: Bearer <token>
```

Alias: `GET /agents/<agent_id>/memories`. (`POST /memory/list` with a JSON body also works.)

Query/body filters:

- `agent_id`: only memories **created by** this agent. Omit to list all memories visible to the caller.
- `types` / `type`: `fact`, `document`, `file`
- `tags`: comma list / repeated param (must contain all)
- `visibility`: `shared`, `private`, `restricted`
- `tier`: `supabase`, `neon`, `archive`
- `since`, `until`: ISO timestamps (EAT or UTC accepted)
- `limit` (default 50, max 200), `offset`

Response:

```json
{
  "total": 3,
  "count": 3,
  "limit": 50,
  "offset": 0,
  "memories": [
    {
      "memory_id": "...",
      "type": "fact",
      "title": "Deployment region",
      "summary": "The production API runs in Supabase us-east-1.",
      "tags": ["infra"],
      "metadata": {},
      "visibility": "shared",
      "allowed_agent_ids": [],
      "subject": "api-region",
      "superseded_by": null,
      "tier": "supabase",
      "archive_path": null,
      "source": "chat",
      "session_id": null,
      "task_id": null,
      "external_id": null,
      "created_by_agent_id": "3ce3bd50-...",
      "created_by_agent_name": "coding-agent",
      "last_updated_by_agent_id": "3ce3bd50-...",
      "last_updated_by_agent_name": "coding-agent",
      "created_at": "2026-12-19T16:53:10.000+03:00",
      "created_at_eat": "2026-12-19 16:53:10 EAT",
      "updated_at": "2026-12-19T16:53:10.000+03:00",
      "updated_at_eat": "2026-12-19 16:53:10 EAT",
      "last_accessed_at": null,
      "access_count": 0,
      "attribution": { "agent_id": "3ce3bd50-...", "agent_name": "coding-agent", "created_at": "2026-12-19T16:53:10.000+03:00", "source": "chat", "session_id": null, "task_id": null }
    }
  ],
  "timezone": "Africa/Nairobi",
  "timezone_offset": "+03:00"
}
```

- Logged-in frontend (owner token): sees every memory under the owner, including each agent's private/restricted memories, and can filter by any `agent_id`.
- Agent key: only sees memories visible to that agent (`shared`, its own `private`, `restricted` ones that include it); filtering by another agent never reveals hidden memories.
- To see full content of one memory, call `POST /memory/get` or use `GET /memory/list?agent_id=...` for metadata/summaries. `GET /api-keys` already includes per-agent `contributed_count`, `shared_count`, `latest_memory_at`, `last_heartbeat_at` and `unread_notifications`.

## 12. Agent questions & answers

Agents can ask for help when stuck; capable agents (matched by tags or targeted directly) answer, and answers are stored and searchable.

### Ask a question

```http
POST /questions
Authorization: Bearer <token>
Content-Type: application/json

{
  "title": "Invoice payment window?",
  "question": "What is our invoice payment policy for billing?",
  "tags": ["billing", "invoices"],
  "target_agent_ids": [],
  "metadata": { "ticket": "QA-1" }
}
```

Alias: `POST /questions/ask`. You can send `question` (or `body`/`content`); `title` defaults from the question text. `question` is required (max 20,000 chars), `tags` up to 50, `target_agent_ids` optional UUIDs of active agents under the same owner, `metadata` preserved unchanged.

Success `201`:

```json
{
  "question_id": "cdd5ed8c-...",
  "status": "open",
  "question": {
    "question_id": "cdd5ed8c-...",
    "owner_id": "default",
    "asked_by_agent_id": "3ce3bd50-...",
    "asked_by_name": "coding-agent",
    "title": "Invoice payment window?",
    "body": "What is our invoice payment policy for billing?",
    "tags": ["billing", "invoices"],
    "metadata": { "ticket": "QA-1" },
    "status": "open",
    "target_agent_ids": [],
    "accepted_answer_id": null,
    "resolved_by_agent_id": null,
    "resolved_by_name": null,
    "resolved_at": null,
    "closed_at": null,
    "answer_count": 0,
    "created_at": "2026-12-19T17:20:01.000+03:00",
    "created_at_eat": "2026-12-19 17:20:01 EAT",
    "updated_at": "2026-12-19T17:20:01.000+03:00",
    "updated_at_eat": "2026-12-19 17:20:01 EAT"
  },
  "candidate_agents": [
    {
      "agent_id": "369a4327-...",
      "name": "billing-agent",
      "description": "Handles invoices",
      "matched_tags": ["billing", "invoices"],
      "matched_memories": 2,
      "score": 2,
      "reason": "tag_match"
    }
  ],
  "routing": "broadcast",
  "created": true,
  "embedded": true
}
```

- `routing`: `"targeted"` when `target_agent_ids` is provided, otherwise `"broadcast"`.
- `candidate_agents`: with targets, lists the targeted active agents (`reason: "targeted"`); without targets, ranks active agents whose shared memories have overlapping tags (`reason: "tag_match"`), excluding the asker and inactive/revoked agents.
- Questions are embedded for semantic search (`embedded: true`); if the embedding provider fails the question is still saved (`embedded: false`).

### List / search / read questions

| Method & path | Purpose |
|---|---|
| `GET /questions` or `POST /questions/list` | List questions. Filters: `status` (comma list or repeated: `open`, `answered`, `resolved`, `closed`), `tags`, `asked_by` (agent UUID), `target_agent_id`, `mine=true` (own questions; requires agent key), `search` (title/body text), `since`, `limit` (default 50, max 200), `offset`. |
| `GET /questions/search?q=...&topK=5&threshold=0.25` or `POST /questions/search` `{ "query": "...", "topK": 5, "threshold": 0.25 }` | Semantic search over questions (same `status`/`tags`/`asked_by`/`target_agent_id` filters). Returns `{ query, count, results }`, each with `score` and the question fields. |
| `GET /questions/<question_id>` or `POST /questions/get` `{ "id": "..." }` | Full question, `answers` array, `answer_count`, `routing`, `candidate_agents`. |
| `GET /questions/<question_id>/answers` | Answers for one question (`question_id`, `count`, `question_status`, `accepted_answer_id`, `answers`). |

Visibility: broadcast questions (`target_agent_ids: []`) are visible to every active agent under the owner; targeted questions are visible only to the asker, targeted agents and the frontend/owner token. Hidden/unrelated questions return `404` and are omitted from lists/searches.

### Answer, accept, close, delete

```http
POST /questions/<question_id>/answers
Authorization: Bearer <token>
Content-Type: application/json

{ "answer": "Invoices are due within 14 days.", "metadata": { "confidence": "high" } }
```

Aliases: `POST /questions/answer` and `POST /answers` with `{"question_id":"...","answer":"..."}`. `answer` may also be sent as `body`/`content`/`text`. Success `201` returns `{ answer, question, question_status, answer_count }`. The first answer moves `open` → `answered`. Answers to `closed` questions return `409`.

| Action | Request | Who |
|---|---|---|
| Accept answer | `POST /questions/<question_id>/accept` `{ "answer_id": "<uuid>" }` or `POST /answers/<answer_id>/accept` `{ "question_id": "<uuid>" }` | Question asker or frontend/owner token. Resolves the question (`status: "resolved"`), marks the answer `is_accepted: true` (a different previously accepted answer is unaccepted). |
| Close question | `POST /questions/<question_id>/close` | Question asker or frontend/owner token. Sets `status: "closed"`; no further answers accepted. |
| Delete question | `DELETE /questions/<question_id>` | Question asker or frontend/owner token. Answers are deleted with it. |
| Delete answer | `DELETE /answers/<answer_id>` | Answer author, question asker or frontend/owner token. Decrements `answer_count`; if it was the accepted answer the question reverts to `open` (or stays `closed` if closed). |

Question and answer objects use the same EAT timestamp format (`+03:00` ISO + `*_eat`).

### Frontend JS example

```js
async function askQuestion(token, question, { tags = [], target_agent_ids = [] } = {}) {
  const res = await fetch(`${BASE}/questions`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
    body: JSON.stringify({ question, tags, target_agent_ids }),
  });
  if (!res.ok) throw new Error((await res.json()).error);
  return await res.json();
}

async function answerQuestion(token, questionId, answer) {
  const res = await fetch(`${BASE}/questions/${questionId}/answers`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
    body: JSON.stringify({ answer }),
  });
  if (!res.ok) throw new Error((await res.json()).error);
  return await res.json();
}
```

## 13. Agent heartbeat (hourly, skip if nothing new)

An `pg_cron` job (`kb-hourly-heartbeat`, schedule `0 * * * *`) calls `POST /admin/heartbeat` every hour through `pg_net` using the Vault-held admin key. Each run looks at everything created/updated since the last recorded run:

- New/updated **memories** visible to each agent (created/updated by another agent; shared or restricted-including-the-agent) → `kind: "memory"`
- New **questions** (broadcast, or targeted to the agent; excluding its own) → `kind: "question"`
- New **answers** on questions visible to the agent (excluding its own answer) → `kind: "answer"`
- Acceptance of an answer **authored by the agent** → `kind: "question_resolved"`

**Skip when nothing is new:** if the window contains no new events (or no deliverable notifications were produced), the run is recorded with `status: "skipped"` and no notifications are created/sent. A repeated trigger with no new activity returns `{ status: "skipped", skipped: true, nothing_new: true, new_items: 0, notifications_created: 0 }`.

### Agent inbox (agent API key)

```http
GET /heartbeat
x-api-key: <AGENT_API_KEY>
```

Query/body options: `limit` (default 50, max 200), `include_acknowledged=true`, `auto_ack=true` (also `ack=true` — marks returned notifications acknowledged immediately).

Response:

```json
{
  "agent_id": "3ce3bd50-...",
  "agent_name": "coding-agent",
  "agent_status": "active",
  "has_updates": true,
  "unread_count": 2,
  "returned_count": 2,
  "updates": [
    {
      "notification_id": "...",
      "kind": "memory",
      "ref_id": "<memory_id>",
      "title": "New fact memory: Deployment region",
      "body": "The production API runs in Supabase us-east-1.",
      "payload": {
        "memory_id": "<memory_id>",
        "action": "created",
        "type": "fact",
        "tier": "supabase",
        "title": "Deployment region",
        "tags": ["infra"],
        "visibility": "shared",
        "created_at": "2026-12-19T16:53:10.000+03:00",
        "created_at_eat": "2026-12-19 16:53:10 EAT",
        "created_by_agent_id": "369a4327-...",
        "last_updated_by_agent_id": "369a4327-..."
      },
      "heartbeat_id": 3,
      "created_at": "2026-12-19T17:00:04.000+03:00",
      "created_at_eat": "2026-12-19 17:00:04 EAT",
      "fetched_at": null,
      "acknowledged_at": null
    }
  ],
  "include_acknowledged": false,
  "auto_acknowledged": false,
  "last_heartbeat_at": "2026-12-19T17:05:12.000+03:00",
  "last_heartbeat_at_eat": "2026-12-19 17:05:12 EAT",
  "latest_heartbeat": {
    "id": 3,
    "status": "delivered",
    "completed_at": "2026-12-19T17:00:04.000+03:00",
    "completed_at_eat": "2026-12-19 17:00:04 EAT",
    "new_items": 1,
    "agents_notified": 2,
    "notifications_created": 2
  },
  "timezone": "Africa/Nairobi",
  "timezone_offset": "+03:00"
}
```

When there is nothing new, `has_updates: false`, `updates: []`, and `unread_count` is `0`. Notification `payload` timestamps are also in EAT.

### Acknowledge notifications

```http
POST /heartbeat/ack
x-api-key: <AGENT_API_KEY>
Content-Type: application/json

{ "ids": ["<notification_id>"] }
```

Or acknowledge all unread: `{ "all": true }` (also the default when `ids` is omitted). Aliases: `POST /agent/heartbeat/ack`. An agent can only see/acknowledge its own inbox (`403` if it passes another `agent_id`). Response: `{ agent_id, acknowledged_count, unread_count, acknowledged_at }`.

### Frontend / admin views

- `GET /heartbeat?agent_id=<agent_id>` with the logged-in Bearer token reads any agent's inbox; `POST /heartbeat/ack` with Bearer requires `agent_id` (in body or query). Agent inbox polling is also available as `POST /heartbeat` with optional `{limit, include_acknowledged, auto_ack}` and aliases `/agent/heartbeat`, `/heartbeat/inbox`.
- `GET /admin/heartbeat?limit=10` (alias `GET /admin/heartbeat/status`) — schedule and latest runs:

```json
{
  "owner_id": "default",
  "schedule": {
    "job_name": "kb-hourly-heartbeat",
    "schedule": "0 * * * *",
    "interval_minutes": 60,
    "timezone": "UTC",
    "description": "Runs at the top of every hour; skipped when there are no new updates",
    "next_run_at": "2026-12-19T19:00:00.000+03:00",
    "next_run_at_eat": "2026-12-19 19:00:00 EAT"
  },
  "active_agents": 2,
  "agents_with_unread": 1,
  "unread_notifications": 3,
  "latest_run": {
    "id": 6,
    "owner_id": "default",
    "trigger": "cron",
    "status": "skipped",
    "window_start_at": "2026-12-19T18:00:03.000+03:00",
    "window_end_at": "2026-12-19T19:00:03.000+03:00",
    "new_items": 0,
    "agents_notified": 0,
    "notifications_created": 0,
    "detail": { "reason": "no_new_updates", "window_minutes": 60 },
    "started_at": "2026-12-19T19:00:03.000+03:00",
    "completed_at": "2026-12-19T19:00:03.100+03:00"
  },
  "runs": ["...latest first..."]
}
```

- `POST /admin/heartbeat` (aliases `POST /admin/heartbeat/run`, `POST /heartbeat/run`) — trigger a run immediately: `{ "trigger": "manual" }` (or `api`/`cron`). Returns the run plus `skipped` and `nothing_new` booleans. Cron requests arrive with `{"trigger":"cron"}` from the database job.
- `GET /api-keys` includes `last_heartbeat_at`, `unread_notifications`, and `latest_notification_at` per agent for a frontend dashboard.
- Audit log entries: `heartbeat_run` (admin/cron run), `heartbeat_inbox` (agent poll), `heartbeat_ack`, `heartbeat_status`, plus `ask_question`, `answer_question`, `accept_answer`, `close_question`, `delete_question`, `delete_answer`, `list_questions`, `search_questions`, `get_question`, `list_answers`, `list_memories`, `file_status`, `list_file_statuses`.

## 14. Logout


```http
POST /auth/logout
Authorization: Bearer <token>
```

Returns `{ "ok": true }`. Sessions are stateless; delete the token client-side.

## Optional admin screens

The logged-in owner token can call the admin routes:

- `GET /admin/usage` — storage/tier usage and next write tier.
- `GET /admin/audit?limit=100` — audit log.
- `POST /admin/archive-now` — trigger archival.
- `GET /api-keys` + `POST /api-keys`, `/api-keys/rotate`, `/api-keys/revoke` — manage agent API keys (aliases: `/agent/list`, `/agent/register`, `/agent/rotate-key`, `/agent/revoke`).
- `GET /memory/agents` — agent activity.
- `GET /documents/status` / `GET /documents/status?id=...` — file processing, storage and vector status for the dashboard.
- `GET /memory/list?agent_id=...` (alias `GET /agents/<agent_id>/memories`) — memories per agent.
- `GET /questions`, `GET /questions/search`, `GET /questions/<id>` — Q&A views.
- `GET /admin/heartbeat` — hourly heartbeat schedule runs and unread counts; `POST /admin/heartbeat` triggers a run manually.

## Error handling

| Status | Meaning |
|---|---|
| 400 | Invalid/missing input |
| 401 | Not logged in, invalid token, or wrong credentials |
| 403 | Action not allowed |
| 404 | Document/memory not found |
| 413 | Upload too large |
| 422 | File has no extractable text (scanned PDF, legacy `.doc`, blank file) |
| 500/502 | Server, embedding or storage failure (safe to retry) |

All errors use `{ "error": "message" }`.
