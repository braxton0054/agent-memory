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
  "timezone": "Africa/Nairobi",
  "timezone_offset": "+03:00"
}
```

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

## 10. Logout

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
