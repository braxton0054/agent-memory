-- Phase 2: universal multi-agent memory layer.
-- Adds agents, memories, memory_chunks, routing index, audit log, visibility/RLS,
-- provenance, conflict metadata, and search/access/usage functions.
-- Migrates Phase 1 documents/chunks (if any) and removes the legacy tables.

create extension if not exists vector with schema extensions;

set search_path = public, extensions;

-- ---------------------------------------------------------------------------
-- Agent registry
-- ---------------------------------------------------------------------------

create table if not exists public.agents (
  agent_id uuid primary key default gen_random_uuid(),
  name text not null check (char_length(name) between 1 and 100),
  description text,
  api_key_hash text not null unique,
  owner_id text not null,
  status text not null default 'active' check (status in ('active', 'revoked')),
  created_at timestamptz not null default now(),
  last_seen_at timestamptz,
  rotated_at timestamptz,
  revoked_at timestamptz,
  unique (owner_id, name)
);

create index if not exists agents_owner_status_idx on public.agents (owner_id, status);
create index if not exists agents_owner_idx on public.agents (owner_id);

-- ---------------------------------------------------------------------------
-- Memories + chunks (hot tier; mirrored in Neon warm tier)
-- ---------------------------------------------------------------------------

create table if not exists public.memories (
  id uuid primary key default gen_random_uuid(),
  owner_id text not null,
  created_by_agent_id uuid,
  created_at timestamptz not null default now(),
  last_updated_by_agent_id uuid,
  updated_at timestamptz not null default now(),
  source text not null default 'tool' check (source in ('chat', 'upload', 'tool', 'import')),
  session_id text,
  task_id text,
  visibility text not null default 'shared' check (visibility in ('shared', 'private', 'restricted')),
  allowed_agent_ids uuid[] not null default '{}'::uuid[],
  type text not null check (type in ('fact', 'document', 'file')),
  title text not null,
  content text,
  summary text not null,
  tags text[] not null default '{}'::text[],
  metadata jsonb not null default '{}'::jsonb,
  subject text,
  superseded_by uuid,
  external_id text,
  content_hash text,
  s3_bucket text,
  s3_key text,
  etag text,
  mime_type text,
  size_bytes bigint,
  status text not null default 'ready' check (status in ('pending', 'processing', 'ready', 'failed')),
  error text,
  chunk_count integer not null default 0,
  constraint memories_restricted_visibility_check check (
    visibility <> 'restricted' or cardinality(allowed_agent_ids) > 0
  )
);

create unique index if not exists memories_external_uidx
  on public.memories (owner_id, created_by_agent_id, external_id)
  nulls not distinct
  where external_id is not null;
create unique index if not exists memories_s3_uidx
  on public.memories (owner_id, s3_bucket, s3_key)
  where s3_key is not null;
create index if not exists memories_owner_created_idx on public.memories (owner_id, created_at desc);
create index if not exists memories_owner_agent_idx on public.memories (owner_id, created_by_agent_id);
create index if not exists memories_owner_subject_idx on public.memories (owner_id, subject)
  where subject is not null;
create index if not exists memories_tags_gin_idx on public.memories using gin (tags);
create index if not exists memories_owner_type_idx on public.memories (owner_id, type);

create table if not exists public.memory_chunks (
  id uuid primary key default gen_random_uuid(),
  memory_id uuid not null references public.memories(id) on delete cascade,
  owner_id text not null,
  chunk_index integer not null,
  content text not null,
  token_count integer not null default 0,
  embedding vector(1024) not null,
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  unique (memory_id, chunk_index)
);

create index if not exists memory_chunks_memory_id_idx on public.memory_chunks (memory_id);
create index if not exists memory_chunks_owner_id_idx on public.memory_chunks (owner_id);
create index if not exists memory_chunks_embedding_hnsw_idx
  on public.memory_chunks using hnsw (embedding vector_cosine_ops);

-- ---------------------------------------------------------------------------
-- Routing index + archive stubs (always in Supabase)
-- ---------------------------------------------------------------------------

create table if not exists public.memory_index (
  memory_id uuid primary key,
  owner_id text not null,
  created_by_agent_id uuid,
  created_at timestamptz not null default now(),
  last_updated_by_agent_id uuid,
  updated_at timestamptz not null default now(),
  source text not null default 'tool' check (source in ('chat', 'upload', 'tool', 'import')),
  session_id text,
  task_id text,
  visibility text not null default 'shared' check (visibility in ('shared', 'private', 'restricted')),
  allowed_agent_ids uuid[] not null default '{}'::uuid[],
  type text not null check (type in ('fact', 'document', 'file')),
  title text not null,
  tags text[] not null default '{}'::text[],
  summary text not null,
  metadata jsonb not null default '{}'::jsonb,
  external_id text,
  subject text,
  superseded_by uuid,
  tier text not null check (tier in ('supabase', 'neon', 'archive')),
  archive_path text,
  last_accessed_at timestamptz,
  access_count bigint not null default 0,
  stub_embedding vector(1024),
  constraint memory_index_restricted_visibility_check check (
    visibility <> 'restricted' or cardinality(allowed_agent_ids) > 0
  )
);

create index if not exists memory_index_owner_tier_idx on public.memory_index (owner_id, tier);
create index if not exists memory_index_owner_created_idx on public.memory_index (owner_id, created_at desc);
create index if not exists memory_index_owner_agent_idx on public.memory_index (owner_id, created_by_agent_id);
create index if not exists memory_index_owner_subject_idx on public.memory_index (owner_id, subject)
  where subject is not null;
create index if not exists memory_index_tags_gin_idx on public.memory_index using gin (tags);
create index if not exists memory_index_stub_embedding_hnsw_idx
  on public.memory_index using hnsw (stub_embedding vector_cosine_ops);

-- ---------------------------------------------------------------------------
-- Audit log (reads, writes, admin actions, archive jobs)
-- ---------------------------------------------------------------------------

create table if not exists public.audit_log (
  id bigint generated always as identity primary key,
  owner_id text,
  agent_id uuid,
  actor_type text not null default 'agent' check (actor_type in ('agent', 'admin', 'system')),
  endpoint text not null,
  action text not null,
  tier text,
  memory_id uuid,
  status text not null default 'ok' check (status in ('ok', 'error')),
  detail jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

create index if not exists audit_log_created_idx on public.audit_log (created_at desc);
create index if not exists audit_log_owner_created_idx on public.audit_log (owner_id, created_at desc);
create index if not exists audit_log_agent_idx on public.audit_log (agent_id, created_at desc);
create index if not exists audit_log_endpoint_idx on public.audit_log (endpoint);
create index if not exists audit_log_memory_idx on public.audit_log (memory_id);

-- updated_at trigger for memories (index updated_at is set explicitly so
-- access tracking does not look like a content edit).
drop trigger if exists memories_set_updated_at on public.memories;
create trigger memories_set_updated_at
  before update on public.memories
  for each row execute function public.set_updated_at();

-- ---------------------------------------------------------------------------
-- Search RPC (hot + warm tiers use the same signature)
-- ---------------------------------------------------------------------------

create or replace function public.match_memory_chunks(
  p_query_embedding extensions.vector(1024),
  p_owner_id text,
  p_agent_id uuid default null,
  p_is_admin boolean default false,
  p_match_count integer default 5,
  p_match_threshold double precision default 0.25,
  p_agent_filter uuid default null,
  p_types text[] default null,
  p_tags text[] default null,
  p_date_from timestamptz default null,
  p_date_to timestamptz default null,
  p_memory_ids uuid[] default null
)
returns table (
  chunk_id uuid,
  memory_id uuid,
  content text,
  chunk_index integer,
  similarity double precision,
  title text,
  type text,
  source text,
  tags text[],
  metadata jsonb,
  summary text,
  visibility text,
  created_by_agent_id uuid,
  created_at timestamptz,
  updated_at timestamptz,
  last_updated_by_agent_id uuid,
  external_id text,
  s3_bucket text,
  s3_key text,
  mime_type text,
  size_bytes bigint,
  subject text,
  superseded_by uuid,
  content_hash text,
  status text,
  error text
)
language sql
stable
security invoker
set search_path = public, extensions
as $$
  select
    c.id as chunk_id,
    c.memory_id,
    c.content,
    c.chunk_index,
    (1 - (c.embedding <=> p_query_embedding))::double precision as similarity,
    m.title,
    m.type,
    m.source,
    m.tags,
    m.metadata,
    m.summary,
    m.visibility,
    m.created_by_agent_id,
    m.created_at,
    m.updated_at,
    m.last_updated_by_agent_id,
    m.external_id,
    m.s3_bucket,
    m.s3_key,
    m.mime_type,
    m.size_bytes,
    m.subject,
    m.superseded_by,
    m.content_hash,
    m.status,
    m.error
  from public.memory_chunks c
  join public.memories m on m.id = c.memory_id
  where m.owner_id = p_owner_id
    and m.status = 'ready'
    and (
      p_is_admin
      or m.visibility = 'shared'
      or (m.visibility = 'private' and m.created_by_agent_id = p_agent_id)
      or (
        m.visibility = 'restricted'
        and p_agent_id is not null
        and p_agent_id = any(m.allowed_agent_ids)
      )
    )
    and (p_agent_filter is null or m.created_by_agent_id = p_agent_filter)
    and (p_types is null or cardinality(p_types) = 0 or m.type = any(p_types))
    and (p_tags is null or cardinality(p_tags) = 0 or m.tags @> p_tags)
    and (p_date_from is null or m.created_at >= p_date_from)
    and (p_date_to is null or m.created_at <= p_date_to)
    and (p_memory_ids is null or cardinality(p_memory_ids) = 0 or m.id = any(p_memory_ids))
    and ((1 - (c.embedding <=> p_query_embedding)) >= p_match_threshold)
  order by c.embedding <=> p_query_embedding
  limit greatest(1, least(coalesce(p_match_count, 5), 100));
$$;

-- Archive stub search (only in Supabase routing index)
create or replace function public.match_memory_stubs(
  p_query_embedding extensions.vector(1024),
  p_owner_id text,
  p_agent_id uuid default null,
  p_is_admin boolean default false,
  p_match_count integer default 5,
  p_match_threshold double precision default 0.2,
  p_agent_filter uuid default null,
  p_types text[] default null,
  p_tags text[] default null,
  p_date_from timestamptz default null,
  p_date_to timestamptz default null
)
returns table (
  memory_id uuid,
  similarity double precision,
  archive_path text,
  title text,
  type text,
  source text,
  tags text[],
  summary text,
  metadata jsonb,
  visibility text,
  created_by_agent_id uuid,
  created_at timestamptz,
  updated_at timestamptz,
  last_updated_by_agent_id uuid,
  external_id text,
  subject text,
  superseded_by uuid,
  session_id text,
  task_id text,
  allowed_agent_ids uuid[],
  last_accessed_at timestamptz,
  access_count bigint
)
language sql
stable
security invoker
set search_path = public, extensions
as $$
  select
    i.memory_id,
    (1 - (i.stub_embedding <=> p_query_embedding))::double precision as similarity,
    i.archive_path,
    i.title,
    i.type,
    i.source,
    i.tags,
    i.summary,
    i.metadata,
    i.visibility,
    i.created_by_agent_id,
    i.created_at,
    i.updated_at,
    i.last_updated_by_agent_id,
    i.external_id,
    i.subject,
    i.superseded_by,
    i.session_id,
    i.task_id,
    i.allowed_agent_ids,
    i.last_accessed_at,
    i.access_count
  from public.memory_index i
  where i.owner_id = p_owner_id
    and i.tier = 'archive'
    and i.stub_embedding is not null
    and (
      p_is_admin
      or i.visibility = 'shared'
      or (i.visibility = 'private' and i.created_by_agent_id = p_agent_id)
      or (
        i.visibility = 'restricted'
        and p_agent_id is not null
        and p_agent_id = any(i.allowed_agent_ids)
      )
    )
    and (p_agent_filter is null or i.created_by_agent_id = p_agent_filter)
    and (p_types is null or cardinality(p_types) = 0 or i.type = any(p_types))
    and (p_tags is null or cardinality(p_tags) = 0 or i.tags @> p_tags)
    and (p_date_from is null or i.created_at >= p_date_from)
    and (p_date_to is null or i.created_at <= p_date_to)
    and ((1 - (i.stub_embedding <=> p_query_embedding)) >= p_match_threshold)
  order by i.stub_embedding <=> p_query_embedding
  limit greatest(1, least(coalesce(p_match_count, 5), 100));
$$;

-- Agent activity for /memory/agents: active agents plus accessible contribution
-- counts from the routing index.
create or replace function public.memory_agent_activity(
  p_owner_id text,
  p_viewer_agent_id uuid default null,
  p_is_admin boolean default false
)
returns table (
  agent_id uuid,
  name text,
  description text,
  status text,
  created_at timestamptz,
  last_seen_at timestamptz,
  contributed_count bigint,
  shared_count bigint,
  latest_memory_at timestamptz
)
language sql
stable
security invoker
set search_path = public
as $$
  select
    a.agent_id,
    a.name,
    a.description,
    a.status,
    a.created_at,
    a.last_seen_at,
    coalesce(i.contributed_count, 0)::bigint,
    coalesce(i.shared_count, 0)::bigint,
    i.latest_memory_at
  from public.agents a
  left join lateral (
    select
      count(*)::bigint as contributed_count,
      count(*) filter (where m.visibility = 'shared')::bigint as shared_count,
      max(m.created_at) as latest_memory_at
    from public.memory_index m
    where m.owner_id = a.owner_id
      and m.created_by_agent_id = a.agent_id
      and (
        p_is_admin
        or m.visibility = 'shared'
        or (m.visibility = 'private' and m.created_by_agent_id = p_viewer_agent_id)
        or (
          m.visibility = 'restricted'
          and p_viewer_agent_id is not null
          and p_viewer_agent_id = any(m.allowed_agent_ids)
        )
      )
  ) i on true
  where a.owner_id = p_owner_id
    and a.status = 'active'
  order by a.name asc;
$$;

revoke all on function public.memory_agent_activity(text, uuid, boolean) from public, anon, authenticated;
grant execute on function public.memory_agent_activity(text, uuid, boolean) to service_role;

-- Recent memories across all tiers (latest accessible per owner), used by
-- /memory/recent for cross-agent awareness.
create or replace function public.recent_memories(
  p_owner_id text,
  p_agent_id uuid default null,
  p_is_admin boolean default false,
  p_since timestamptz default (now() - interval '7 days'),
  p_limit integer default 20,
  p_include_own boolean default false,
  p_types text[] default null,
  p_tags text[] default null
)
returns table (
  memory_id uuid,
  owner_id text,
  created_by_agent_id uuid,
  created_at timestamptz,
  updated_at timestamptz,
  last_updated_by_agent_id uuid,
  source text,
  session_id text,
  task_id text,
  visibility text,
  allowed_agent_ids uuid[],
  type text,
  title text,
  tags text[],
  summary text,
  metadata jsonb,
  external_id text,
  subject text,
  superseded_by uuid,
  tier text,
  archive_path text,
  last_accessed_at timestamptz,
  access_count bigint
)
language sql
stable
security invoker
set search_path = public
as $$
  select
    i.memory_id,
    i.owner_id,
    i.created_by_agent_id,
    i.created_at,
    i.updated_at,
    i.last_updated_by_agent_id,
    i.source,
    i.session_id,
    i.task_id,
    i.visibility,
    i.allowed_agent_ids,
    i.type,
    i.title,
    i.tags,
    i.summary,
    i.metadata,
    i.external_id,
    i.subject,
    i.superseded_by,
    i.tier,
    i.archive_path,
    i.last_accessed_at,
    i.access_count
  from public.memory_index i
  where i.owner_id = p_owner_id
    and i.created_at >= coalesce(p_since, now() - interval '7 days')
    and (
      p_include_own
      or p_agent_id is null
      or i.created_by_agent_id is distinct from p_agent_id
    )
    and (
      p_is_admin
      or i.visibility = 'shared'
      or (i.visibility = 'private' and i.created_by_agent_id = p_agent_id)
      or (
        i.visibility = 'restricted'
        and p_agent_id is not null
        and p_agent_id = any(i.allowed_agent_ids)
      )
    )
    and (p_types is null or cardinality(p_types) = 0 or i.type = any(p_types))
    and (p_tags is null or cardinality(p_tags) = 0 or i.tags @> p_tags)
  order by i.created_at desc
  limit greatest(1, least(coalesce(p_limit, 20), 200));
$$;

revoke all on function public.recent_memories(
  text, uuid, boolean, timestamptz, integer, boolean, text[], text[]
) from public, anon, authenticated;
grant execute on function public.recent_memories(
  text, uuid, boolean, timestamptz, integer, boolean, text[], text[]
) to service_role;

-- Stale memories eligible for archival (never accessed or last accessed before
-- cutoff), oldest first.
create or replace function public.kb_archive_candidates(
  p_owner_id text,
  p_cutoff timestamptz,
  p_limit integer default 100
)
returns setof public.memory_index
language sql
stable
security invoker
set search_path = public
as $$
  select i.*
  from public.memory_index i
  where i.owner_id = p_owner_id
    and i.tier in ('supabase', 'neon')
    and coalesce(i.last_accessed_at, i.created_at) < p_cutoff
  order by coalesce(i.last_accessed_at, i.created_at) asc
  limit greatest(1, least(coalesce(p_limit, 100), 500));
$$;

revoke all on function public.kb_archive_candidates(text, timestamptz, integer)
  from public, anon, authenticated;
grant execute on function public.kb_archive_candidates(text, timestamptz, integer)
  to service_role;

-- Update last_accessed_at / access_count on search hits.
create or replace function public.record_memory_access(
  p_owner_id text,
  p_memory_ids uuid[]
)
returns integer
language plpgsql
security invoker
set search_path = public
as $$
declare
  updated_count integer;
begin
  update public.memory_index
     set last_accessed_at = now(),
         access_count = access_count + 1
   where owner_id = p_owner_id
     and memory_id = any(p_memory_ids);
  get diagnostics updated_count = row_count;
  return updated_count;
end;
$$;

-- Database / table usage for tier routing + admin/usage.
create or replace function public.kb_usage_stats()
returns jsonb
language sql
stable
security definer
set search_path = public, pg_catalog
as $$
  select jsonb_build_object(
    'database_bytes', pg_database_size(current_database()),
    'tables_bytes', coalesce((
      select sum(pg_total_relation_size(c.oid))::bigint
      from pg_class c
      join pg_namespace n on n.oid = c.relnamespace
      where n.nspname = 'public'
        and c.relkind in ('r', 'p', 'm')
    ), 0),
    'memories', (select count(*) from public.memories),
    'chunks', (select count(*) from public.memory_chunks),
    'agents', (select count(*) from public.agents),
    'tier_counts', coalesce((
      select jsonb_object_agg(tier, cnt)
      from (
        select tier, count(*)::bigint as cnt
        from public.memory_index
        group by tier
      ) t
    ), '{}'::jsonb)
  );
$$;

-- ---------------------------------------------------------------------------
-- Migrate Phase 1 documents/chunks if any, then remove legacy tables.
-- ---------------------------------------------------------------------------

do $$
declare
  legacy_agent_id uuid;
  default_owner text := 'default';
begin
  if to_regclass('public.documents') is not null then
    if exists (select 1 from public.documents) then
      insert into public.agents (name, description, api_key_hash, owner_id, status)
      values (
        'legacy-phase1',
        'Imported automatically from Phase 1 documents',
        'legacy-' || md5(random()::text || clock_timestamp()::text),
        default_owner,
        'revoked'
      )
      returning agent_id into legacy_agent_id;

      insert into public.memories (
        id, owner_id, created_by_agent_id, created_at, last_updated_by_agent_id, updated_at,
        source, visibility, allowed_agent_ids, type, title, content, summary, tags, metadata,
        external_id, content_hash, s3_bucket, s3_key, etag, mime_type, size_bytes,
        status, error, chunk_count
      )
      select
        d.id,
        default_owner,
        legacy_agent_id,
        d.created_at,
        legacy_agent_id,
        d.updated_at,
        case when d.source_type = 'file' then 'upload' else 'tool' end,
        'shared',
        '{}'::uuid[],
        case when d.source_type = 'file' then 'file' else 'fact' end,
        d.title,
        d.content,
        left(coalesce(nullif(d.title, ''), nullif(d.content, ''), 'Migrated memory'), 500),
        d.tags,
        d.metadata,
        d.external_id,
        d.content_hash,
        d.s3_bucket,
        d.s3_key,
        d.etag,
        d.mime_type,
        d.size_bytes,
        d.status,
        d.error,
        d.chunk_count
      from public.documents d;

      insert into public.memory_chunks (
        id, memory_id, owner_id, chunk_index, content, token_count, embedding, metadata, created_at
      )
      select
        c.id, c.document_id, default_owner, c.chunk_index, c.content, c.token_count,
        c.embedding, c.metadata, c.created_at
      from public.chunks c
      where exists (select 1 from public.memories m where m.id = c.document_id);

      insert into public.memory_index (
        memory_id, owner_id, created_by_agent_id, created_at, last_updated_by_agent_id,
        updated_at, source, visibility, allowed_agent_ids, type, title, tags, summary,
        metadata, external_id, subject, superseded_by, tier, archive_path, last_accessed_at,
        access_count, stub_embedding
      )
      select
        m.id, m.owner_id, m.created_by_agent_id, m.created_at, m.last_updated_by_agent_id,
        m.updated_at, m.source, m.visibility, m.allowed_agent_ids, m.type, m.title, m.tags,
        m.summary, m.metadata, m.external_id, m.subject, m.superseded_by, 'supabase', null,
        null, 0, null
      from public.memories m
      on conflict (memory_id) do nothing;
    end if;
  end if;
end;
$$;

drop function if exists public.match_chunks(extensions.vector, integer, double precision, text[], uuid[]);
drop table if exists public.chunks cascade;
drop table if exists public.documents cascade;

-- ---------------------------------------------------------------------------
-- Lock down: service_role only. RLS enabled on every table.
-- ---------------------------------------------------------------------------

alter table public.agents enable row level security;
alter table public.memories enable row level security;
alter table public.memory_chunks enable row level security;
alter table public.memory_index enable row level security;
alter table public.audit_log enable row level security;

revoke all on table public.agents from public, anon, authenticated;
revoke all on table public.memories from public, anon, authenticated;
revoke all on table public.memory_chunks from public, anon, authenticated;
revoke all on table public.memory_index from public, anon, authenticated;
revoke all on table public.audit_log from public, anon, authenticated;

grant select, insert, update, delete on table public.agents to service_role;
grant select, insert, update, delete on table public.memories to service_role;
grant select, insert, update, delete on table public.memory_chunks to service_role;
grant select, insert, update, delete on table public.memory_index to service_role;
grant select, insert, update, delete on table public.audit_log to service_role;
grant usage, select on all sequences in schema public to service_role;

revoke all on function public.match_memory_chunks(
  extensions.vector, text, uuid, boolean, integer, double precision, uuid,
  text[], text[], timestamptz, timestamptz, uuid[]
) from public, anon, authenticated;
grant execute on function public.match_memory_chunks(
  extensions.vector, text, uuid, boolean, integer, double precision, uuid,
  text[], text[], timestamptz, timestamptz, uuid[]
) to service_role;

revoke all on function public.match_memory_stubs(
  extensions.vector, text, uuid, boolean, integer, double precision, uuid,
  text[], text[], timestamptz, timestamptz
) from public, anon, authenticated;
grant execute on function public.match_memory_stubs(
  extensions.vector, text, uuid, boolean, integer, double precision, uuid,
  text[], text[], timestamptz, timestamptz
) to service_role;

revoke all on function public.record_memory_access(text, uuid[]) from public, anon, authenticated;
grant execute on function public.record_memory_access(text, uuid[]) to service_role;

revoke all on function public.kb_usage_stats() from public, anon, authenticated;
grant execute on function public.kb_usage_stats() to service_role;
