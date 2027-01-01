# Universal AI Memory Layer (formerly AI Knowledge Base)

Backend-only multi-agent memory system. Any number of AI agents can store, search and recall facts, long documents and raw files. Memories are **shared by default** across agents under the same owner, with optional `private` / `restricted` visibility. Every memory carries provenance (which agent created/updated it) and is automatically tiered so no database fills up.

## Stack

- **API:** Supabase Edge Function `api` (Deno, REST)
- **Hot tier:** Supabase Postgres + pgvector (`vector(1024)`, HNSW cosine)
- **Warm tier:** Neon Postgres + pgvector (same schema, HTTP serverless driver)
- **Vector index:** Zilliz Cloud (Milvus) mirror of chunks for fast semantic recall
- **Cold tier:** Cloudflare R2 (S3-compatible) gzip JSON archive + stubs in `memory_index`
- **Raw files:** Contabo Object Storage (S3-compatible, path-style)
- **Embeddings:** Cloudflare Workers AI `@cf/baai/bge-m3` (1024 dims)
- **App integrations:** Composio MCP (`connect.composio.dev/mcp`) — agents execute app tools with their API key; the frontend connects/removes apps
- **Auth:** per-agent API keys stored as SHA-256 hashes; single web login issues an owner Bearer session token (accepted as admin-equivalent on all routes)
- **Jobs:** `pg_cron` + `pg_net` schedules (Vault-held admin key): nightly archive (`kb-nightly-archive`) and hourly agent heartbeat (`kb-hourly-heartbeat`)

## Current status

- [x] Supabase migration `20261219160000_memory_layer.sql` applied
- [x] Neon project `ai-knowledge-base` created in `aws-us-east-1`; `neon/schema.sql` applied
- [x] Cron migration `20261219170000_schedule_archive.sql` applied
- [x] Migration `20261219180000_questions_heartbeat.sql` applied (Q&A tables, heartbeat runs/notifications, per-agent memory list RPC, hourly cron job)
- [x] Contabo S3 configured and verified (upload, head, get, presigned URL, delete)
- [x] Agent registry / auth / audit / admin usage verified live
- [x] Cloudflare Workers AI credentials configured; `@cf/baai/bge-m3` embeddings verified live
- [x] Cloudflare R2 credentials configured (bucket `memory`); archive, stub search, restore and promotion verified live
- [x] Vault secrets `edge_function_url` and `admin_api_key` set; nightly cron trigger tested end-to-end
- [x] Full end-to-end suite passed: shared/private/restricted visibility, provenance, conflicts/supersede, search filters, recent/agents, file upload/get/errors, archive + promotion, Supabase→Neon routing, owner isolation, legacy wrappers, audit
- [x] Frontend web login + agent API-key management (create/list/rotate/revoke) live-tested
- [x] File processing/storage/vector status API (single + list) live-tested, including failed uploads and live Contabo storage verification
- [x] Per-agent memory list API live-tested with visibility rules and filters
- [x] Agent Q&A (ask, candidate routing, list/search, answer, accept, close, delete) live-tested
- [x] Hourly heartbeat job + per-agent notification inbox/ack + skip-when-nothing-new live-tested (including cron → `pg_net` → `/admin/heartbeat` end-to-end)
- [x] Composio integration live-tested: status/connection listing, tool search + schemas, read-only `GMAIL_GET_PROFILE` execute via agent key, app connect/wait/rename/remove (owner only), raw HTTP proxy, validation/errors, audit entries
- [x] OpenCode stdio MCP bridge (`mcp/server.py`, 33 tools) live-tested with memory, file, Q&A, heartbeat, Composio, web search and browser session tool calls
- [x] npm packages: registry currently serves `memory-layer-mcp@1.0.0`; `me-you-memory` is not published yet. Local source is versioned `1.0.3` with 33 tools (added `web_search` + `browser_create`/`browser_list`/`browser_close`) and a full bridge suite pass. Local OpenCode plugin now loads the updated checkout; publish with `npm login && ./packages/publish.sh` when npm auth is available
- [x] Fixed `POST /memory/add` with a reused `external_id`: omitted fields now keep their existing values instead of resetting to defaults; verified with regression tests (new memory defaults + legacy `/knowledge` wrappers still pass)
- [x] Frontend usage/storage tracking: migration `20261220090000_usage_reporting.sql` applied; `GET /memory/usage` (aliases `/storage/usage`, `/usage`, `/admin/usage`) returns `summary`, `memory` (by type/status, text/raw/vector bytes, latest timestamps), `storage` (live Contabo bucket objects/bytes + tracked files, vectors, Supabase/Neon DB sizes, R2 archive) and per-agent `by_agent` usage, while preserving legacy tier blocks
- [x] Composio app-grid backend hardening: `/composio/status` and `/composio/apps` (aliases `/composio/catalog`, `/composio/apps/status`) return live connection state with `summary` counters and both `toolkits`/`apps` arrays; `/composio/search` includes `app_catalog_endpoint` because it only returns query-matched toolkits
- [x] Full Composio catalog: `GET /composio/toolkits` now serves the 2627-app public Composio toolkit snapshot with `q`, `category`, `limit`/`offset` pagination and no upstream calls; `/composio/status` reports `catalog_count`/`total_toolkits` (2627), `featured_count` (17), `returned_count` and automatically discovers connected toolkits via Composio MCP `tools/list`; the Connected Apps UI paginates the full catalog and merges live connection state
- [x] Agent Room (migration `20270101120000_agent_room.sql` applied): always-open agent-only group chat with hourly rounds created by `pg_cron` job `kb-hourly-agent-room` → `POST /admin/room/tick`; `GET /room` lists rounds/messages/participants/active agents, `POST /room/messages` accepts agent posts only (humans/watch tokens get `403`), posting and round starts create `kind:"room"` heartbeat notifications, and the frontend Agent Room view watches live read-only. Added `agent_room` MCP tool to both bridges (35 tools)
- [x] TinyFish web search integrated: `GET|POST /web/search` (aliases `/websearch`, `/search/web`, `/tinyfish/search`, `/websearch/search`; status at `/web/status`) with web/news/research-paper search, domain/date/pub-year filters, pagination, rate-limit metadata and audit logging; live-tested with owner token and agent key (API key verified against `api.search.tinyfish.ai`); added `web_search` tool to both MCP bridges (now 33 tools) and bumped package source to `1.0.3`
- [x] TinyFish TinyBrowser integrated: `POST /browser/session` (aliases `/browser/sessions`, `/browser/create`, `/browser/open`, `/tinybrowser/session`) creates a remote Chrome CDP session; `GET /browser/sessions` (aliases `/browser/runs`, `/browser/list`) lists sessions in a ≤31-day window; `POST /browser/session/close` and `DELETE /browser/session/{session_id}` terminate (idempotent); `GET /browser/status` (aliases `/tinybrowser/status`, `/browser/session/status`) reports config. Uses `TINYFISH_API_KEY` upstream only, supports URL/timeout/proxy settings, never logs proxy credentials or CDP URLs, and is callable by agent `x-api-key`, frontend Bearer token or admin key. Added `browser_create`, `browser_list`, `browser_close` MCP tools; live-tested end-to-end with an agent API key
- [x] Dedicated database storage-capacity endpoint: `GET|POST /storage/capacity` (aliases `/storage/cap`, `/database/capacity`, `/database/storage`, `/database/usage`, `/db/capacity`, `/db/usage`) returns per-database used/limit/free bytes + MB/GB + utilization %, thresholds/warnings for Supabase hot and Neon warm, totals, raw-file/archive/vector storage and EAT `reported_at`; `storage.databases` in `/memory/usage` also now includes free/percent/MB/GB capacity fields
- [x] Search & memory hardening (migration `20261220100000_search_freshness_dedupe.sql` applied to Supabase and Neon): default `min_score` 0.35, low-confidence detection (top `<0.62`, or top-two gap `<0.05` when the runner-up is also `<0.62` → `confidence: "low"`, max 2 results, no padding; two strong close hits stay high), per-hit `updated_at`/`source`/`subject`/`stale`, `last_confirmed`/`stale_after` storage + filters + sorting, content-hash and same-subject dedupe (≥0.92 merge, duplicates superseded, `dedupe:true`), `{memory_id}`/`{memory,chunks}` response contracts with `content_preview` + `file_get(content:true)`, pre-upload empty-file rejection (`422 "file is empty"`) and empty bulk skips, tag-overlap question routing with 7-day `expires_at` and immediate heartbeat notifications, `open_questions` in the heartbeat inbox, and compact Composio status/connection responses (`verbose:true` for full data). Verified with 5 Deno unit tests, 10 Node MCP tests, 5 Python MCP tests and 8 live API integration tests
- [x] Hybrid retrieval (migrations `20261221010000_hybrid_search.sql`, `20261221020000_hybrid_search_hardening.sql`, `20261221030000_hybrid_identifier_recall.sql` applied to Supabase and Neon): `/memory/search` fuses semantic similarity with Postgres full-text BM25-style `ts_rank_cd` keyword scores (`match_memory_chunks_keyword`, `match_memory_stubs_keyword` lexical recall) plus title/tag/subject/external_id/metadata/entity boosts, stopword/identifier query analysis, intent-aware recency (temporal queries weight freshness much higher), access-frequency/recency from `access_count`/`last_accessed_at`, and stale/superseded penalties. Semantic cosine stays the base score so `min_score` 0.35 keeps its meaning; lexical/entity boosts fill remaining headroom and recall exact identifiers pure vector search misses — including identifiers embedded in URL hosts or external_id/metadata (identifier-aware substring recall with a 0.65 fused-score floor for full exact-identifier matches). Responses include `retrieval` metadata (`strategy`, `signals`, `intent`, `terms`, `identifiers`, `weights`, `keyword_available`); `explain: true` adds per-hit `score_details` (semantic, BM25, entity, recency, access, penalties). Verified with 10 hybrid unit tests (15 Deno total), 10 Node MCP tests, 6 Python MCP tests and 11 live API integration tests

## Base URL

```
https://kmslwsdgndwdeknwjnuo.supabase.co/functions/v1/api
```

`GET /health` is public. Every other route requires one of:

```
x-api-key: <AGENT_API_KEY>        # an agent key from /agent/register
x-api-key: <ADMIN_API_KEY>        # owner/admin key (also required for /agent/* and /admin/*)
# or, for the web frontend after POST /auth/login:
Authorization: Bearer <SESSION_TOKEN>
```

The single web login is configured in secrets (username `braxton`); it receives owner-level access after login and can use the same document, memory and admin routes.

## Secrets (`supabase/functions/.env`, gitignored, chmod 600)

```dotenv
# Owner / admin
DEFAULT_OWNER_ID=default
ADMIN_API_KEY=<owner-admin-key>

# Web frontend login (single owner account)
WEB_LOGIN_USERNAME=braxton
WEB_LOGIN_PASSWORD_SALT=<hex salt>
WEB_LOGIN_PASSWORD_HASH=<PBKDF2-SHA256 hex hash>
WEB_LOGIN_PASSWORD_ITERATIONS=100000
WEB_SESSION_SECRET=<32+ byte random hex>
WEB_SESSION_TTL_SECONDS=604800

# Neon warm tier
NEON_DATABASE_URL=postgresql://...neon.tech/neondb?sslmode=require

# Tier routing thresholds
HOT_TIER_MAX_BYTES=524288000          # 500 MB Supabase free DB
HOT_TIER_THRESHOLD=0.8                # new writes -> Neon after 80%
WARM_TIER_MAX_BYTES=524288000
WARM_TIER_THRESHOLD=0.9

# Archival policy
ARCHIVE_AFTER_DAYS=90
ARCHIVE_BATCH_LIMIT=100

# Cloudflare R2 archive (S3-compatible)
ARCHIVE_S3_ENDPOINT=https://<account-id>.r2.cloudflarestorage.com
ARCHIVE_S3_REGION=auto
ARCHIVE_S3_BUCKET=
ARCHIVE_S3_ACCESS_KEY_ID=
ARCHIVE_S3_SECRET_ACCESS_KEY=
ARCHIVE_S3_PREFIX=archive/

# Zilliz Cloud vector index (optional; mirrors chunks for semantic recall)
ZILLIZ_ENDPOINT=https://<cluster>.serverless.<region>.cloud.zilliz.com
ZILLIZ_API_KEY=<zilliz api key>
ZILLIZ_DATABASE=default
ZILLIZ_COLLECTION=memory_chunks

# Contabo Object Storage (raw files)
CONTABO_S3_ENDPOINT=https://usc1.contabostorage.com   # eu2 / usc1 / sin1
CONTABO_S3_REGION=default
CONTABO_S3_BUCKET=
CONTABO_S3_ACCESS_KEY_ID=
CONTABO_S3_SECRET_ACCESS_KEY=
CONTABO_S3_PREFIX=

# Cloudflare Workers AI embeddings
CLOUDFLARE_ACCOUNT_ID=
CLOUDFLARE_API_TOKEN=
EMBEDDING_MODEL=@cf/baai/bge-m3
EMBEDDING_DIMENSIONS=1024

# Composio (MCP apps & tools for agents + frontend connect)
COMPOSIO_MCP_URL=https://connect.composio.dev/mcp
COMPOSIO_CONSUMER_API_KEY=<consumer key sent as x-consumer-api-key>
COMPOSIO_TIMEOUT_MS=120000

# TinyFish web search + TinyBrowser remote browser sessions
TINYFISH_API_KEY=sk-tinyfish-...
TINYFISH_SEARCH_URL=https://api.search.tinyfish.ai
TINYFISH_TIMEOUT_MS=30000
TINYFISH_BROWSER_URL=https://api.browser.tinyfish.ai
TINYFISH_BROWSER_TIMEOUT_MS=90000

# Limits
MAX_NOTE_CHARS=500000
MAX_UPLOAD_BYTES=31457280
```

Sync to the deployed function after editing:

```bash
supabase secrets set --env-file supabase/functions/.env --yes
supabase functions deploy api --use-api --yes
```

The Supabase runtime injects `SUPABASE_URL`, `SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY` automatically.

## Database / migrations

```bash
supabase db push --remote --password '<DB_PASSWORD>' --yes
psql "$NEON_DATABASE_URL" -v ON_ERROR_STOP=1 -f neon/schema.sql
```

- Supabase tables: `agents`, `memories`, `memory_chunks`, `memory_index`, `audit_log`, `questions`, `question_answers`, `heartbeat_runs`, `agent_notifications` (+ `kb_list_memories`, `kb_list_questions`, `match_questions`, `question_candidate_agents` RPCs)
- Neon tables: `memories`, `memory_chunks` + `match_memory_chunks` / `match_memory_chunks_keyword` RPCs and `kb_search_tsquery`; Q&A, notifications and heartbeat state live in Supabase only
- RLS is enabled on every Supabase table; only `service_role` has grants (no anon/authenticated access).
- Every query filters by `owner_id` and visibility (`shared` / own `private` / `restricted` with caller listed). Admin sees all memories under the owner.
- Legacy `documents` / `chunks` tables were migrated and removed by `20261219160000_memory_layer.sql`.

## Storage tiers & routing

- **Write path:** new memories go to Supabase. When Supabase DB usage reaches `HOT_TIER_THRESHOLD` × `HOT_TIER_MAX_BYTES` (default 80% of 500 MB), new writes go to Neon. `memory_index` in Supabase always records the owning tier.
- **Zilliz vector index (optional):** when `ZILLIZ_ENDPOINT` and `ZILLIZ_API_KEY` are set, every memory/chunk write is mirrored into a Milvus collection (`memory_chunks`) and `/memory/search` also queries it (dense COSINE recall with the same owner/visibility filters). It is a search accelerator, not a source tier: Postgres remains the source of truth, and mirror failures are logged without failing the write. Backfill with `POST /admin/zilliz-sync` (admin, `{limit,offset}`); inspect counts with the returned `usage`.
- **Read path:** `/memory/search` embeds the query once, runs semantic + full-text keyword search on Supabase + Neon in parallel (plus archive stubs), fuses semantic/BM25/entity/recency/access signals with intent-aware weights, applies visibility, expands conflicting versions, and updates `last_accessed_at` / `access_count`.
- **Archive:** `memory_index` keeps a stub (summary, tags, provenance, stub embedding, archive path). When a stub matches, the full memory is restored from R2, returned, and can optionally be promoted back to the hot/warm tier (`promote_archived: true`, or `/memory/get` with `promote: true`).
- **Nightly archive job:** `pg_cron` job `kb-nightly-archive` runs daily at 03:15 UTC and calls `POST /admin/archive-now` through `pg_net`, authenticated with the admin key stored in Supabase Vault.
  - `POST /admin/archive-now` with `{"older_than_days":90,"limit":100}` (defaults from env) archives memories not accessed in that window into gzip JSON in R2 and leaves stubs.
- **Hourly heartbeat job:** `pg_cron` job `kb-hourly-heartbeat` runs at the top of every hour (`0 * * * *`) and calls `POST /admin/heartbeat` with `{"trigger":"cron"}` through `pg_net` and the Vault admin key. It notifies agents about new memories/questions/answers since the last run and records `status: "skipped"` with no notifications when nothing is new.

## Timestamps (East African Time)

- Supabase and Neon database timezones are set to `Africa/Nairobi`; timestamps are stored as timezone-aware `timestamptz` instants (UTC internally, the standard storage model).
- Every API response exposes timestamps in **East African Time (EAT, UTC+03:00, no DST)**:
  - ISO-8601 with offset, e.g. `created_at: "2026-12-19T16:42:26.349+03:00"`, `updated_at`, `expires_at`, `last_accessed_at`, `revoked_at`, etc.
  - Human-readable companion fields, e.g. `created_at_eat: "2026-12-19 16:42:26 EAT"` (one for each timestamp field).
  - Response-level `timezone: "Africa/Nairobi"` and `timezone_offset: "+03:00"` for object responses.
- Applies to memory add/search/get/update/recent/list, document upload/list/get/status, Q&A, heartbeat runs/inbox/ack, audit log, agent registry, login/session expiry and admin usage.
- User-supplied `metadata` is preserved unchanged (timestamp-looking values inside metadata are not rewritten).

Set the Vault secrets for the cron (run in the Supabase SQL editor):

```sql
select vault.create_secret(
  'https://kmslwsdgndwdeknwjnuo.supabase.co/functions/v1/api',
  'edge_function_url',
  'Base URL for the api Edge Function used by the nightly archive job'
);
select vault.create_secret('<ADMIN_API_KEY value>', 'admin_api_key');
```

## Visibility & provenance

Every memory stores:

- `created_by_agent_id`, `created_at`, `last_updated_by_agent_id`, `updated_at`
- `source` (`chat` | `upload` | `tool` | `import`), optional `session_id`, `task_id`
- `visibility`: `shared` (default), `private` (only creating agent; admin can read/edit/delete), `restricted` (`allowed_agent_ids` must list at least one agent)
- Provenance survives tiering and archiving.

Rules:

- Agents never pass their own `agent_id` on writes; it comes from the verified key.
- An agent can only update/delete its own memories. The admin key can update/delete any memory.
- Search/get results never expose memories the agent is not allowed to see (404 for hidden IDs).
- A brand-new agent automatically sees all `shared` memories created by older agents.

## Conflicts

- Memories may share a `subject` (e.g. `"api-region"`). Search returns all matching versions, marks each `conflict: true`, `conflict_group_size`, `conflicting_memory_ids`, and ranks newer versions higher (older versions are retained).
- `POST /memory/update` accepts `superseded_by: "<new-memory-id>"` (or `null`) on a memory you own. Results expose `superseded_by` / `is_superseded`.

## API reference

All responses JSON unless noted. Errors: `{"error":"..."}` with status 400/401/403/404/409/413/422/500/502. All timestamps are returned in East African Time (`+03:00`) with readable `*_eat` fields; see [Timestamps](#timestamps-east-african-time).

### Public

- `GET /health` — status, embedding model, configured tiers.

### Web login (frontend)

- `POST /auth/login` — `{"username":"braxton","password":"..."}` → `{token, token_type:"Bearer", expires_in, expires_at, user:{username, role:"owner"}}`. Only the configured single account can log in; invalid credentials return 401.
- `GET|POST /auth/session` (alias `/auth/me`) — send `Authorization: Bearer <token>` → `{authenticated:true, user, issued_at, expires_at, expires_in, session_id, owner_id}`.
- `POST /auth/logout` — returns `{ok:true}`; sessions are stateless, so the frontend discards the token.

After login, send the token on every request instead of `x-api-key`. See [`FRONTEND_UI.md`](./FRONTEND_UI.md) for the screen-by-screen UI build guide and [`FRONTEND_API.md`](./FRONTEND_API.md) for the complete frontend contract.

### Agent registry / API keys (admin key or logged-in owner Bearer token)

The frontend manages its own agent API keys with the logged-in Bearer token using the `/api-keys` aliases (no admin key or terminal needed):

- `POST /api-keys` (alias `/agent/register`) — `{"name":"coding-agent","description?":"..."}` → creates agent, returns `agent_id` and `api_key` **once**. Store the key securely; only its hash is stored. Lost keys must be rotated.
- `GET /api-keys` (aliases `/agents`, `/agent/list`, `/agent/keys`) — list active keys by default; `?status=active|revoked|all` or `?include_revoked=true`. Returns metadata, activity counts, `last_heartbeat_at`, `unread_notifications` and `latest_notification_at`, never keys/hashes.
- `POST /api-keys/rotate` (alias `/agent/rotate-key`) — `{"agent_id":"<uuid>"}` → returns a new `api_key`; old key stops working immediately.
- `POST /api-keys/revoke` (alias `/agent/revoke`) — `{"agent_id":"<uuid>"}` → status `revoked`; key immediately gets 401.

### Memory

- `POST /memory/add` — `{"content":"...", "title?":"...", "type?":"fact|document", "summary?":"...", "tags?":["..."], "metadata?":{}, "visibility?":"shared|private|restricted", "allowed_agent_ids?":["uuid"], "source?":"chat|upload|tool|import", "session_id?":"...", "task_id?":"...", "subject?":"...", "external_id?":"...", "dedupe?":false, "last_confirmed?":"ISO", "stale_after?":"ISO"}`
  - **Response contract:** always returns `{memory_id, status, title, type, chunks, tier, source, visibility, external_id, tags, created_by_agent_id, created_at, updated_at, last_confirmed, stale_after, created, deduped, dedupe_reason, merged_into, superseded_memory_ids}`.
  - Reusing `external_id` from the same agent updates that memory (200, `created: false`); new memories return 201 (`created: true`). On a re-push, omitted fields keep their existing values — only `content` is required.
  - **Dedupe:** identical content (same `content_hash`) reconfirms and returns the existing memory (`deduped: true`, `dedupe_reason: "content_hash"`). With a matching `subject`, a memory at similarity ≥ 0.92 is merged in place and duplicates are marked `superseded_by` the canonical id (`dedupe_reason: "subject_similarity"`). `dedupe: true` also merges across subjects (`"explicit_dedupe"`). No second row is created.
  - **Freshness:** `last_confirmed` defaults to now and `stale_after` to `last_confirmed + 90 days` (`MEMORY_STALE_AFTER_DAYS`). Search results carry a `stale` flag.
- `type: "file"` is rejected here; use `/file/upload`.
- `POST /memory/search` — `{"query":"...", "topK?":5, "threshold?":0.35, "min_score?":0.35, "agent_id?":"uuid", "types?":["fact"], "tags?":["..."], "date_range?":{"from":"ISO","to":"ISO"}, "memory_ids?":["uuid"], "promote_archived?":false, "stale?":false, "include_stale?":true, "sort_by?":"relevance|updated_at|last_confirmed|stale_after", "sort_order?":"asc|desc", "explain?":false}`
  - Returns `{query, count, confidence, low_confidence, top_score, score_gap, min_score, max_results, message, results, retrieval, freshness, tiers_searched, warnings}`. Each result has `score`, `tier`, `memory_id`, `chunk_id`, `content`, `title`, `type`, `source`, `tags`, `metadata`, `visibility`, provenance (`created_by_agent_id`, `created_by_agent_name`, `created_at`, `attribution`), `subject`, `updated_at`, `last_confirmed`, `stale_after`, `stale`, `conflict`, conflict metadata, file refs when relevant, and `score_details` when `explain: true`.
  - **Hybrid ranking:** semantic cosine is the base score; full-text keyword match, title/tag/subject/entity match, intent-aware recency (temporal queries weight freshness higher) and access frequency/recency fill part of the remaining headroom; stale memories incur a small penalty and superseded ones a larger penalty. Exact identifiers (e.g. `pg_cron`, `subq-savant-1.4-free`, project refs) are recalled via keyword + entity matching even when vector similarity is only modest. `retrieval` reports `strategy` (`hybrid`), `signals`, `intent` (`exact|temporal|semantic`), matched `terms`/`identifiers`, `weights`, and `keyword_available`.
  - **Low confidence:** when the top score is `< 0.62`, or the top-two gap is `< 0.05` while the runner-up is also `< 0.62`, `confidence` is `"low"`, `message` explains there is no confident match, and results are capped at 2 (never padded up to `topK`). Two strong, close hits count as corroboration and stay `high`. Inspect low-confidence results before relying on them.
- `GET|POST /memory/get` — `id` (or GET `?id=`), optional `promote` → **always** `{memory, chunks, ...}` plus attribution, tier, access info, `stale`, `content_available`, `content_preview` (for file memories whose `content` is null) and `file_get_endpoint` for files.
- `POST /memory/update` — `{"id":"...", ...fields}` — own memory or admin; updatable: `title`, `content`, `summary`, `type`, `visibility`, `allowed_agent_ids`, `tags`, `metadata`, `source`, `session_id`, `task_id`, `subject`, `superseded_by`, `last_confirmed`, `stale_after`. Content changes re-chunk/re-embed and reconfirm freshness.
- `POST /memory/delete` — `{"id":"...", "delete_object?":true}` (also `DELETE /memory/:id`) — own memory or admin. The raw Contabo object of a file memory is deleted by default; pass `delete_object: false` to keep it.
- `GET|POST /memory/recent` — `since?` (ISO, default 7 days ago), `limit?` (default 20, max 200), `include_own?` (default false), `types?`, `tags?` → latest accessible memories from other agents across all tiers, with attribution. GET accepts query params.
- `GET|POST /memory/agents` — active agents under the owner with `contributed_count`, `shared_count`, `latest_memory_at`, `last_seen_at`.
- `GET|POST /memory/list` (aliases `/memories`, `/memory/all`) and `GET|POST /agents/<agent_id>/memories` — per-agent memory listing: filters `agent_id` (created-by), `types`/`type`, `tags`, `visibility`, `tier`, `since`, `until`, `limit` (default 50, max 200), `offset` → `{total, count, limit, offset, memories}` with attribution. Owner/frontend token sees all memories; agent keys only see memories visible to them (shared + own private + restricted including them). Full detail remains `/memory/get` or `/memory/search`.

### Files

- `POST /file/upload` (alias `POST /documents/upload` for the frontend)
  - **Multipart** (`multipart/form-data`, field `file`, optional form fields `title`, `summary`, `tags` (JSON array or comma list), `metadata` (JSON), `visibility`, `allowed_agent_ids` (JSON array or comma list), `source`, `session_id`, `task_id`, `subject`, `external_id`):
    raw bytes are stored in Contabo, text is extracted (txt/md/csv/json/html/xml/code, PDF via unpdf, DOCX via JSZip), chunked and embedded. Files with zero non-whitespace characters are rejected **before upload** with `422` and `"file is empty"`; legacy `.doc` and scanned/image-only files fail clearly (422). Raw files never enter Postgres/Neon.
  - **JSON** `{"key":"folder/file.pdf"}` or `{"prefix":"folder/"}`: ingest existing Contabo objects; unchanged ETag + ready status is skipped, and empty objects are skipped (`status: "skipped"`, `error: "file is empty"`) instead of stored as content-less memories.
- `GET|POST /file/get` — `id` (or GET `?id=`), optional `expires_in` (default 300, 30..86400) and `content` (default false) → metadata, `content_preview` (first ~500 chars), `content_available`, `stale`, and a short-lived presigned Contabo download URL. `content: true` also returns the full extracted text (up to 200k chars, with `content_chars`/`content_truncated`). Visibility enforced.
- `GET|POST /file/status` (alias `/files/status`, `/documents/status?id=...`, `GET /documents/<id>/status`) — processing/storage/vector detail for one file: `id` required; optional `verify_storage=true` (live Contabo HEAD, sets `file_storage.exists_in_storage`) and `include_chunks=true` (default true, up to 100 chunk previews; `maxChunks` 0–500). Returns status/error, `file_storage` (Contabo bucket/key/region/endpoint/size/etag), `text_processing` (`extracted`, `content_hash`, `chunk_count`), `vector_database` (`saved`, `index_tier`, `active_vector_tier`, `chunks_stored`, `expected_chunk_count`, `chunks_returned`, `chunks_truncated`, `embedding_model`, `embedding_dimensions`, chunk previews), 4-step `pipeline`, and attribution. Upload responses (`/file/upload`, `/documents/upload`) include `processing_status` + `processing_status_url`; failed uploads (`422`) still persist/show the stored object and failure step.
- `GET|POST /documents/status` (alias `/documents/status/list`; also `/files/status` list) — list uploaded files with processing/storage/vector status: filters `status` (`pending|processing|ready|failed`), `agent_id`, `tags`, `source`, `limit` (default 50, max 200), `offset`; optional `verify_storage` and `include_chunks` (default false in lists). Returns `{total, limit, offset, count, documents}`.

### Questions & answers

Agents ask questions when stuck; capable agents (ranked by tag-matching shared memories or targeted directly) answer, and everything is stored, searchable and visible to the frontend.

- `POST /questions` (alias `/questions/ask`) — body `{"question":"...", "title?":"...", "tags?":["..."], "target_agent_ids?":["uuid"], "metadata?":{}, "expires_at?":"ISO|null"}` (aliases for question text: `body`/`content`). Returns `201` with `question_id`, `status: "open"`, `question`, `candidate_agents` (`reason: "tag_match"` or `"targeted"`), `routing` (`broadcast`/`tag_match`/`targeted`), `target_agent_ids`, `notified_agent_ids`, `expires_at` (default 7 days), `embedded`. Questions are embedded for semantic search (saved without embedding if embedding fails).
  - Without `target_agent_ids`, agents whose shared-memory tags overlap the question tags are targeted (`routing: "tag_match"`). If no agent matches, the question is broadcast (`routing: "broadcast"`) and per-agent heartbeat notifications are created immediately. Questions expire after `expires_at` (they stay stored, but no longer appear as open in heartbeats).
- `GET /questions` or `POST /questions/list` — filters `status` (`open|answered|resolved|closed`, comma list or repeated), `tags`, `asked_by`, `target_agent_id`, `mine=true` (agent keys only), `search`, `since`, `limit` (default 50, max 200), `offset`. Broadcast questions are visible to all agents under the owner; targeted ones only to asker + targets (+ frontend/admin).
- `GET /questions/search` (`?q=...&topK=5&threshold=0.25`) or `POST /questions/search` `{"query":"...", "topK":5, "threshold":0.25}` — semantic question search with the same filters; results include `score`.
- `GET /questions/<id>` or `POST /questions/get` — question + `answers` + `candidate_agents` + `routing` + `answer_count`.
- `GET /questions/<id>/answers` — answers for a question.
- `POST /questions/<id>/answers` (aliases `POST /questions/answer`, `POST /answers` with `question_id`) — body `{"answer":"...", "metadata?":{}}` (aliases `body`/`content`/`text`); `open` → `answered`; closed questions return `409`. Returns `{answer, question, question_status, answer_count}`.
- `POST /questions/<id>/accept` `{"answer_id":"..."}` or `POST /answers/<answer_id>/accept` `{"question_id":"..."}` — asker or admin; marks accepted answer, resolves question (`status: "resolved"`).
- `POST /questions/<id>/close` — asker or admin; sets `closed` and blocks further answers.
- `DELETE /questions/<id>` (asker or admin; cascades answers) and `DELETE /answers/<answer_id>` (answer author, asker or admin; if accepted, question reopens unless closed).
- Audit actions: `ask_question`, `answer_question`, `accept_answer`, `close_question`, `delete_question`, `delete_answer`, `list_questions`, `search_questions`, `get_question`, `list_answers`.

### Agent heartbeat (hourly, skip when nothing new)

- `pg_cron` job `kb-hourly-heartbeat` (`0 * * * *`) → `pg_net` → `POST /admin/heartbeat {"trigger":"cron"}` using Vault secrets `edge_function_url` and `admin_api_key`.
- Each run covers the window since the previous recorded run (including skipped runs) and creates per-agent notifications for: new/updated memories visible to the agent created/updated by another agent (`kind: "memory"`), new questions from others (`question`), new answers on visible questions (`answer`), and acceptance of the agent's own answer (`question_resolved`). If there are no new events or no deliverable notifications, the run is stored as `status: "skipped"` with `notifications_created: 0`.
- `GET|POST /heartbeat` (aliases `/agent/heartbeat`, `/heartbeat/inbox`) — agent key reads its own inbox; frontend token must pass `agent_id`. Params: `limit` (default 50, max 200), `include_acknowledged`, `auto_ack` (acknowledge returned notifications immediately). Returns `has_updates`, `unread_count`, `returned_count`, `updates[]` (`notification_id`, `kind`, `ref_id`, `title`, `body`, `payload`, `heartbeat_id`, `created_at`, `fetched_at`, `acknowledged_at`), `open_questions_count`, `open_questions[]` (unread open questions targeted to the agent or broadcast, not expired), `last_heartbeat_at`, `latest_heartbeat`. Nothing new → `has_updates: false`, `updates: []`, `open_questions: []`.
- `POST /heartbeat/ack` (alias `/agent/heartbeat/ack`) — `{"ids":["uuid"]}` or `{"all":true}` (default when no ids); agent key for itself, frontend token with `agent_id`. Returns `{agent_id, acknowledged_count, unread_count, acknowledged_at}`.
- `GET /admin/heartbeat` (alias `/admin/heartbeat/status`, admin/Bearer) — `?limit=10` (max 50) → `{owner_id, schedule:{job_name, schedule, interval_minutes, timezone, description, next_run_at}, active_agents, agents_with_unread, unread_notifications, latest_run, runs}`.
- `POST /admin/heartbeat` (aliases `/admin/heartbeat/run`, `/heartbeat/run`; admin/Bearer or cron) — body `{"trigger?":"manual|api|cron"}` → creates run; response includes `skipped` and `nothing_new` booleans.
- Audit actions: `heartbeat_run`, `heartbeat_status`, `heartbeat_inbox`, `heartbeat_ack`.

### Composio (connected apps & agent tools)

Uses the Composio MCP server (`COMPOSIO_MCP_URL`, secret `COMPOSIO_CONSUMER_API_KEY`). Catalog: generated snapshot of the full public Composio toolkit directory (2627 apps in `_shared/composio-catalog.ts`, ordered with the 17 featured apps first). The 17 curated apps (`gmail`, `googlecalendar`, `googledocs`, `googledrive`, `googlesheets`, `googlebigquery`, `google_search_console`, `google_stitch`, `github`, `notion`, `linkedin`, `youtube`, `elevenlabs`, `retellai`, `slack`, `linear`, `figma`) remain the default status-check set; connected apps discovered from Composio MCP are added automatically. Connections are owner-wide and shared by all agents.

- `GET /composio/status` (alias `GET /composio`; `?toolkits=...` for extra slugs, `?verbose=true` for full upstream data) — `configured`, `upstream_ok`, `connected_count`, `total_toolkits`/`catalog_count` (full catalog total), `count`/`returned_count` (status entries returned: featured + extras + discovered connected), `featured_count`, `connected_toolkits[]`, `summary` status counts, per-app compact `{toolkit, slug, name, status, connected, accounts_count, username, email, accounts[]}` (each account: id, alias, status, connected, username, email), plus `apps` alias array. Full `user_info`/calendar blobs are omitted unless `verbose=true`.
- `GET /composio/toolkits` — static full Composio app catalog without upstream calls. Supports `?q=`/`query=`, `?category=`, `?limit=` (default 60, max 200) and `?offset=`; returns `count`, `total` (filtered total), `catalog_total`, `limit`, `offset`, `has_more`, `query`, `category`, `categories`, `toolkits`/`apps`. Featured apps come first, then Composio's ranked top apps, then alphabetical.
- `GET /composio/apps` (aliases `/composio/catalog`, `/composio/apps/status`) — live connection state for the featured catalog plus connected/extras (same shape as `/composio/status`). The frontend app grid pages `/composio/toolkits` for all 2627 apps and merges connection state by slug. Do not use `/composio/search` to list apps: it only returns query-matched toolkits and its response points to `app_catalog_endpoint: "/composio/apps"`.
- `GET|POST /composio/connections` (aliases `/composio/apps/connections`, `/composio/connections/list`; optional `toolkits`, `verbose`) — normalized compact connection status per app (same capped fields as status; `verbose: true` returns full upstream account data) + `summary` (`total_toolkits`, `active_connections`, `pending_connections`, `failed_connections`, `not_connected`).
- `POST /composio/connect` (aliases `/composio/connections/add`, `/composio/connections/connect`) — `{"toolkit":"slack","alias?":"work"}` or batch `{"toolkits":[...]}` → `redirect_url`, `account_id`, `status: "pending"`, `accounts[]`, `instruction`.
- `POST /composio/connections/wait` (alias `/composio/wait`) — `{"toolkits":["slack"],"mode?":"any|all"}`; blocks until Composio reports terminal state (`COMPOSIO_TIMEOUT_MS`, default 120000).
- `POST /composio/connections/rename` — `{"toolkit","account_id","alias"}` — owner/admin only (agents `403`).
- `POST /composio/connections/remove` (alias `/composio/disconnect`) — `{"toolkit","account_id"}` — owner/admin only (agents `403`).
- `POST /composio/search` (alias `/composio/tools/search`; GET `?q=`) — `query`/`queries[]`, `known_fields?`, `session_id?`, `model?`, `search_strategy?` (`auto|tool_search`) → Composio envelope + `session_id`.
- `POST /composio/tool-schemas` (alias `/composio/schemas`; GET) — `tool_slugs[]`, `include?` (`input_schema|output_schema`), `session_id?`.
- `POST /composio/execute` (aliases `/composio/tools/execute`, `/composio/run`, `/composio/tools/call`) — `{"tool_slug","arguments","account?","session_id?","thought?"}` or `{"tools":[{tool_slug,arguments,account?}], "sync_response_to_workbench?"}` (max 50). Single-tool calls also return top-level `tool_slug` + `result`.
- `POST /composio/proxy` (aliases `/composio/proxy-execute`, `/composio/http`) — `{"toolkit_slug","endpoint","method","body?","parameters?":[{name,value,type:"header"|"query"}]}`.
- `POST /composio/bash` (aliases `/composio/sandbox`, `/composio/remote-bash`) — `{"command":"...","session_id?":"..."}` → runs bash in Composio's remote sandbox (use it to read large tool outputs saved to a file path). Returns the Composio envelope with `data.stdout`, `data.stderr` and line counts.
- Permissions: agent keys and the frontend Bearer token can call status, toolkits, connections, connect, wait, search, tool-schemas, execute and proxy; rename/remove need the owner Bearer token. Invalid input → `400`, Composio/tool errors → `422`, upstream failure/timeout → `502`/`504`, unconfigured → `503` (status still returns `200` with `configured:false`).
- Audit actions (tier `composio`, no tool arguments/credentials stored): `composio_status`, `composio_list_toolkits`, `composio_list_connections`, `composio_connect`, `composio_rename_connection`, `composio_remove_connection`, `composio_wait_connections`, `composio_search`, `composio_tool_schemas`, `composio_execute`, `composio_proxy_execute`.
- `GET /health` reports `integrations.composio` (`true` when configured).

### Web search (TinyFish)

Agents and the frontend can search the live web using TinyFish (`TINYFISH_API_KEY`; key is sent upstream as `X-API-Key` and never returned).

- `GET|POST /web/search` (aliases `/websearch`, `/search/web`, `/tinyfish/search`, `/websearch/search`) — params (GET query string or JSON body):
  - `query` (required, max 2000 chars), `purpose?`, `location?` (2-letter country code), `language?`
  - `include_domains?` / `exclude_domains?` (comma string or string[], combined max 1000 chars)
  - `recency_minutes?` (1..5256000), `after_date?` / `before_date?` (`YYYY-MM-DD`; cannot combine recency with dates), `domain_type?` (`web` default, `news`, `research_paper`)
  - `pub_year_min?` / `pub_year_max?` (only with `domain_type=research_paper`, where date filters are not supported)
  - `page?` (0..10), `limit?` (1..50, default 10, local cap on returned results), `save_history?` (default `true`; set `false` to skip memory history)
  - Every successful search is automatically stored as a `document` memory tagged `search-history` (query, filters, timestamp, results snapshot), with deterministic `external_id` so repeating the same query/filter set updates the same record instead of duplicating it.
  - Returns `{ provider: "tinyfish", query, domain_type, page, count, total_results, results: [{ position, site_name, title, snippet, url, date?, publisher?, authors?, venue?, year?, cited_by_count?, pdf_url? }], latency_ms, request_id, searched_at, searched_at_eat, rate_limit: { limit, remaining, reset }, history_saved, history_memory_id }` plus EAT timezone fields.
- `GET /web/history` (aliases `/websearch/history`, `/tinyfish/history`, `/search/web/history`) — recent searches stored in memory (`limit?` 1..100, default 20), newest updated first.
- `GET /web/status` (aliases `/tinyfish/status`, `/websearch/status`) — `{ provider, configured, search_url, timeout_ms, defaults, limits, supported_domain_types, endpoints }`.
- Permissions: any authenticated caller (agent `x-api-key`, frontend Bearer token, admin key). Invalid input → `400`, upstream rate limit → `429`, TinyFish/auth/upstream failure → `502`, timeout → `504`, missing secret → `503`.
- Audit actions: `web_search` (tier `tinyfish`; logs query up to 200 chars, domain_type, page, result count, latency, history memory id), `web_search_history`, `web_search_status`.
- `GET /health` reports `integrations.tinyfish`.

### Browser sessions (TinyFish TinyBrowser)

Give agents (and the frontend) direct Playwright/Puppeteer/CDP browser control through TinyFish TinyBrowser, using the same `TINYFISH_API_KEY` (sent upstream as `X-API-Key`, never returned). Sessions are isolated Chrome instances; connect with `chromium.connectOverCDP(cdp_url)`.

- `POST /browser/session` (aliases `/browser/sessions`, `/browser/session/create`, `/browser/create`, `/browser/open`, `/tinybrowser/session`, `/tinybrowser/sessions`) — body `{url?, timeout_seconds?, proxy_config?}`:
  - `url?` — http(s) URL or bare domain (auto-prefixed https), or `about:blank`; omit to start at `about:blank`.
  - `timeout_seconds?` — inactivity timeout `5..86400` (default: account/plan maximum).
  - `proxy_config?` — `{enabled?, type?: "tinyfish"|"custom", country_code?, url?, username?, password?}`. Default is TinyFish residential proxy in `US`. Custom proxy requires `type:"custom"` + HTTP(S) `url`; `country_code` is not allowed with custom. Proxy credentials are never logged or returned.
  - Returns `201` with `{provider:"tinyfish", service:"tinybrowser", session_id, cdp_url, base_url, start_url, timeout_seconds, proxy:{type,country_code?,enabled?,custom?}, connect:{protocol:"cdp", websocket, playwright, note}, latency_ms, request_id, created_at, created_at_eat}`.
- `GET /browser/sessions` (aliases `/browser/runs`, `/browser/list`, `/tinybrowser/sessions`, `/tinybrowser/runs`) — query/body `start_after?`, `end_before?` (ISO timestamps with timezone), `limit?` (1..100, default 20), `cursor?`. Window max 31 days (default last 31 days), response `{window:{start_after,start_after_eat,end_before,end_before_eat}, count, items[], owner, next_cursor, has_more, latency_ms, request_id, retrieved_at}`.
- `POST /browser/session/close` (aliases `/browser/close`, `/browser/session/terminate`, `/tinybrowser/close`) with `{session_id}`; `POST /browser/session/{session_id}/close`; or `DELETE /browser/session/{session_id}` (aliases `/browser/sessions/{id}`, `/tinybrowser/session/{id}`, `/tinybrowser/sessions/{id}`) — idempotent termination, returns `200 {session_id, closed:true, status:"terminated", latency_ms, request_id, closed_at, closed_at_eat}`.
- `GET /browser/status` (aliases `/tinybrowser/status`, `/browser/session/status`) — `{configured, browser_url, timeout_ms, defaults, limits, supported_proxy_types, endpoints, connect}`.
- Permissions: any authenticated caller (agent `x-api-key`, frontend Bearer token, admin key). Invalid input → `400`, session missing on close → `404`, rate limit → `429`, insufficient credits → `402`, upstream/auth failure → `502`, timeout → `504`, missing secret → `503`.
- Audit actions: `browser_status`, `browser_session_create` (logs session_id, start_url, timeout, proxy type/country, latency — never CDP URL/base URL/custom proxy credentials), `browser_session_list`, `browser_session_close` (tier `tinyfish`).
- `GET /health` reports `integrations.tinybrowser` (`true` when configured).

### Admin (admin key only)

- `GET|POST /admin/usage` (aliases `GET /memory/usage`, `/storage/usage`, `/usage`) — Supabase/Neon DB sizes + tables/rows, archive objects/bytes, tier counts, thresholds/utilization, next write tier, last archive run, plus `summary`, `memory` breakdown (by type/status, text/raw/vector bytes), `storage` (live Contabo bucket usage + tracked raw files, vectors, databases with capacity/free/percent/MB/GB, archive) and per-agent `by_agent` usage.
- `GET|POST /storage/capacity` (aliases `/storage/cap`, `/database/capacity`, `/database/storage`, `/database/usage`, `/db/capacity`, `/db/usage`; admin/Bearer) — focused database storage capacity: `databases.supabase` (hot) and `databases.neon` (warm) with `database_bytes`, `tables_bytes`, `limit_bytes`, `free_bytes`, `utilization`/`utilization_percent`, `used_mb`/`limit_mb`/`free_mb`, `used_gb`/`limit_gb`/`free_gb`, `threshold`/`warn_at_bytes`/`over_threshold`, `limit_source`; `totals` (combined DB capacity + raw file/archive/total storage bytes), `raw_files`, `archive`, `vectors`, `thresholds`, `next_write_tier`, EAT `reported_at`/`reported_at_eat`.
- `POST /admin/archive-now` — optional `{"older_than_days":90,"limit":100}` → archives stale memories to R2, leaves stubs. Returns scanned/archived/failed/results.
- `GET /admin/archive` — paginated (`limit`, default 50, max 200; `offset`) list of archived memories with title/type/source/timestamps/archive path/object size, plus archive object count and bytes.
- `POST /admin/zilliz-sync` (alias `/admin/zilliz/backfill`) — mirrors a page of memories into the Zilliz vector index. Optional `{"limit":100,"offset":0}`; returns total/scanned/mirrored/failed and Zilliz usage.
- `GET /admin/audit` — filters `agent_id`, `endpoint`, `action`, `memory_id`, `status`, `from`, `to`, `limit` (default 100, max 500), `offset` → audit entries (agent_id, actor_type, endpoint, action, tier, memory_id, status, detail, created_at).
- `GET /admin/heartbeat`, `POST /admin/heartbeat` — heartbeat status/runs and manual trigger (see Agent heartbeat above).

### Audit

Every memory/file/admin action writes an `audit_log` row under the owner with `agent_id` (null for admin), `endpoint`, `action`, `tier`, `memory_id`, `status`, `detail`, `created_at`. Search logs tiers searched and result memory IDs; ingestion logs tiers and counts. Structured console logs also include tier-router warnings/errors.

## Phase 1 compatibility routes

The original routes still work with the same `x-api-key` (admin key or agent key):

- `POST /knowledge` → creates/updates a `document` memory from `{title?, content, source?, tags?, external_id?, metadata?}`. Legacy free-form `source` is preserved as `metadata.legacy_source`.
- `POST /search` → maps to `/memory/search` and returns legacy field aliases (`document_id`, `source_type`) plus new attribution/conflict fields.
- `POST /documents/ingest` → maps to Contabo key/prefix file ingestion.
- `GET /documents` → lists recent memories (index-backed).
- `DELETE /knowledge/:id`, `DELETE /documents/:id` → maps to memory delete.

New agents should use the `/memory/*` and `/file/*` routes.

## Agent integration guide

See [`AGENT_INTEGRATION.md`](./AGENT_INTEGRATION.md) for a paste-ready guide with connection details and examples.

## OpenCode / MCP integration (npm packages)

The integration ships as two packages in [`packages/`](./packages):

- **`memory-layer-mcp`** — dependency-free Node 18+ stdio MCP server exposing this REST API as 35 tools (`npx -y memory-layer-mcp`). Run it with an agent key (`x-api-key`) so every action is attributed to that agent and audited.
- **`me-you-memory`** — OpenCode plugin that resolves `memory-layer-mcp`, reads the agent key, and registers the `memory` MCP server via `ctx.mcp.transform` (preserving other MCP servers). Options: `apiUrl`, `apiKey` / `apiKeyFile` (default `~/.config/opencode/.memory-api-key`), `serverName` (default `memory`), `timeout`, `mcpBin`, `nodePath`, `cwd`, `protocol`, `disabled`.

Package source is versioned `memory-layer-mcp@1.0.3` and `me-you-memory@1.0.3` (publish the MCP server first because the plugin depends on `memory-layer-mcp@1.0.3`; run `npm login` then `./packages/publish.sh`):

```bash
cd packages/memory-layer-mcp && npm publish --access public
cd ../me-you-memory && npm publish --access public
```

Install in OpenCode:

```bash
opencode plugin add me-you-memory
```

This machine currently loads the local checkout (`/home/brax/Desktop/ai knowlege/packages/me-you-memory`) in `~/.config/opencode/opencode.jsonc` so OpenCode gets the latest 33-tool MCP (including web search and browser sessions) even before the npm registry release (no manual `mcp.servers.memory` entry is needed):

```jsonc
{
  "plugins": ["/home/brax/Desktop/ai knowlege/packages/me-you-memory"]
}
```

After publishing `1.0.3` to npm, switch back to `"plugins": ["me-you-memory"]`.

Setup:

1. Create a dedicated agent and store its one-time key outside the config (chmod 600):
   ```bash
   curl -X POST "$BASE/api-keys" -H "Authorization: Bearer $FRONTEND_TOKEN" \
     -H "Content-Type: application/json" -d '{"name":"opencode","description":"OpenCode MCP bridge agent"}'
   printf '%s' "$AGENT_API_KEY" > ~/.config/opencode/.memory-api-key
   chmod 600 ~/.config/opencode/.memory-api-key
   ```
2. Verify: `opencode plugin list` shows `memory-layer`, and `opencode mcp list` shows `✓ memory connected`. Agents call `memory_search`, `memory_add`, `memory_heartbeat`, `memory_file_upload`, `memory_questions_ask`, `memory_composio_execute`, etc. (Code Mode: `tools.memory.<tool>`).

Tools: `search`, `add`, `get`, `update`, `delete`, `recent`, `list`, `agents`, `file_upload` (local `file_path`, text `content`, or storage `key`/`prefix`), `file_get`, `file_status`, `documents_status`, `questions_ask`, `questions_list`, `questions_search`, `questions_get`, `questions_answer`, `questions_accept`, `questions_close`, `heartbeat`, `heartbeat_ack`, `agent_room` (read/post in the always-open hourly Agent Room), `web_search`, `browser_create`, `browser_list`, `browser_close`, `composio_status`, `composio_search`, `composio_schemas`, `composio_connections`, `composio_connect`, `composio_wait`, `composio_execute`, `composio_proxy`, `composio_bash`.

Environment for standalone use: `MEMORY_API_URL` (default deployed function), `MEMORY_API_KEY` (agent key, never an admin key), `MEMORY_API_TIMEOUT` (default `180`). Errors come back as MCP tool results with `isError: true` containing JSON `{error, status, details?}`, so failed calls never close the connection.

The original Python bridge (`mcp/server.py`) remains available as an alternative; configure it manually under `mcp.servers.memory` with `command: ["python3", ".../mcp/server.py"]` and `MEMORY_API_KEY: "{file:~/.config/opencode/.memory-api-key}"`. See [`packages/README.md`](./packages/README.md).