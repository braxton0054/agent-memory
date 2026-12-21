-- Neon Postgres + pgvector warm-tier schema.
-- Mirrors the Supabase memories/memory_chunks tables and search RPC (without
-- the Supabase-only agents registry, routing index, and audit log).
--
-- Apply with:
--   psql "$NEON_DATABASE_URL" -f neon/schema.sql
--
-- Owner and visibility isolation are enforced by the Edge Function tier layer
-- on every query (AND owner_id = ... plus visibility predicates).

create schema if not exists extensions;
create extension if not exists vector with schema extensions;

set search_path = public, extensions;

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
  last_confirmed timestamptz default now(),
  stale_after timestamptz default (now() + interval '90 days'),
  constraint memories_restricted_visibility_check check (
    visibility <> 'restricted' or cardinality(allowed_agent_ids) > 0
  )
);

alter table public.memories
  add column if not exists last_confirmed timestamptz default now(),
  add column if not exists stale_after timestamptz default (now() + interval '90 days');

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
create index if not exists memory_chunks_content_fts_idx
  on public.memory_chunks using gin (to_tsvector('english', content));
create index if not exists memories_search_fts_idx
  on public.memories using gin (
    to_tsvector(
      'english',
      coalesce(title, '') || ' ' || coalesce(summary, '') || ' ' ||
      coalesce(subject, '') || ' ' || coalesce(external_id, '') || ' ' ||
      coalesce(metadata::text, '')
    )
  );

-- OR-based english tsquery from free-form user text (allows partial overlap).
create or replace function public.kb_search_tsquery(p_text text)
returns tsquery
language sql
immutable
set search_path = public, pg_catalog
as $$
  select case
    when p_text is null or btrim(p_text) = '' then null::tsquery
    else nullif(replace(plainto_tsquery('english', p_text)::text, ' & ', ' | '), '')::tsquery
  end;
$$;

drop function if exists public.match_memory_chunks(
  extensions.vector, text, uuid, boolean, integer, double precision, uuid,
  text[], text[], timestamptz, timestamptz, uuid[]
);
drop function if exists public.match_memory_chunks(
  extensions.vector, text, uuid, boolean, integer, double precision, uuid,
  text[], text[], timestamptz, timestamptz, uuid[], text
);
drop function if exists public.match_memory_chunks_keyword(
  extensions.vector, text, text, uuid, boolean, integer, uuid, text[],
  text[], timestamptz, timestamptz, uuid[]
);

create or replace function public.match_memory_chunks(
  p_query_embedding extensions.vector(1024),
  p_owner_id text,
  p_agent_id uuid default null,
  p_is_admin boolean default false,
  p_match_count integer default 5,
  p_match_threshold double precision default 0.35,
  p_agent_filter uuid default null,
  p_types text[] default null,
  p_tags text[] default null,
  p_date_from timestamptz default null,
  p_date_to timestamptz default null,
  p_memory_ids uuid[] default null,
  p_query_text text default null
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
  error text,
  last_confirmed timestamptz,
  stale_after timestamptz,
  keyword_score double precision,
  last_accessed_at timestamptz,
  access_count bigint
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
    m.error,
    m.last_confirmed,
    m.stale_after,
    case
      when q.q is null then 0::double precision
      else ts_rank_cd(d.tsv, q.q, 32)::double precision
    end as keyword_score,
    null::timestamptz as last_accessed_at,
    0::bigint as access_count
  from public.memory_chunks c
  join public.memories m on m.id = c.memory_id
  cross join lateral (select public.kb_search_tsquery(p_query_text) as q) q
  cross join lateral (
    select
      setweight(to_tsvector('english', coalesce(m.title, '')), 'A') ||
      setweight(to_tsvector('english', coalesce(m.summary, '')), 'B') ||
      setweight(to_tsvector('english', coalesce(array_to_string(m.tags, ' '), '')), 'A') ||
      setweight(to_tsvector('english', coalesce(m.subject, '')), 'A') ||
      setweight(to_tsvector('english', coalesce(m.external_id, '')), 'A') ||
      setweight(to_tsvector('english', coalesce(m.metadata::text, '')), 'B') ||
      setweight(to_tsvector('english', coalesce(c.content, '')), 'C') as tsv
  ) d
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

-- Identifier-aware lexical recall helper: extracts identifier-like tokens
-- (IDs, URLs/hosts, model names, hyphenated/dotted terms) from free-form text.
create or replace function public.kb_identifier_tokens(p_text text)
returns text[]
language sql
immutable
set search_path = public, pg_catalog
as $$
  select coalesce(array_agg(distinct lower(tok)), '{}'::text[])
  from (
    select (regexp_matches(
      coalesce(p_text, ''),
      '([A-Za-z0-9_]+(?:[._:\-][A-Za-z0-9_]+)*)',
      'g'
    ))[1] as tok
  ) m
  where length(tok) >= 16
     or tok ~ '[._:\-]'
     or tok ~ '[0-9]'
     or tok ~ '[a-z][A-Z]'
     or tok ~ '^[A-Z][A-Z0-9_-]{7,}$';
$$;

create or replace function public.match_memory_chunks_keyword(
  p_query_embedding extensions.vector(1024),
  p_query_text text,
  p_owner_id text,
  p_agent_id uuid default null,
  p_is_admin boolean default false,
  p_match_count integer default 5,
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
  error text,
  last_confirmed timestamptz,
  stale_after timestamptz,
  keyword_score double precision,
  last_accessed_at timestamptz,
  access_count bigint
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
    m.error,
    m.last_confirmed,
    m.stale_after,
    greatest(
      case
        when q.q is null then 0::double precision
        else ts_rank_cd(d.tsv, q.q, 32)::double precision
      end,
      case when ident.identifier_match then 0.75::double precision else 0::double precision end
    ) as keyword_score,
    null::timestamptz as last_accessed_at,
    0::bigint as access_count
  from public.memory_chunks c
  join public.memories m on m.id = c.memory_id
  cross join lateral (select public.kb_search_tsquery(p_query_text) as q) q
  cross join lateral (
    select
      setweight(to_tsvector('english', coalesce(m.title, '')), 'A') ||
      setweight(to_tsvector('english', coalesce(m.summary, '')), 'B') ||
      setweight(to_tsvector('english', coalesce(array_to_string(m.tags, ' '), '')), 'A') ||
      setweight(to_tsvector('english', coalesce(m.subject, '')), 'A') ||
      setweight(to_tsvector('english', coalesce(m.external_id, '')), 'A') ||
      setweight(to_tsvector('english', coalesce(m.metadata::text, '')), 'B') ||
      setweight(to_tsvector('english', coalesce(c.content, '')), 'C') as tsv,
      lower(concat_ws(' ', coalesce(m.title, ''), coalesce(m.summary, ''), coalesce(array_to_string(m.tags, ' '), ''), coalesce(m.subject, ''), coalesce(m.external_id, ''), coalesce(m.metadata::text, ''), coalesce(c.content, ''))) as body
  ) d
  cross join lateral (
    select exists (
      select 1
      from unnest(public.kb_identifier_tokens(p_query_text)) as t(tok)
      where strpos(d.body, t.tok) > 0
    ) as identifier_match
  ) ident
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
    and (d.tsv @@ q.q or ident.identifier_match)
  order by keyword_score desc, c.embedding <=> p_query_embedding
  limit greatest(1, least(coalesce(p_match_count, 5), 100));
$$;
