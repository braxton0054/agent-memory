-- Hybrid search identifier recall: substring recall for exact identifiers
-- (e.g. project refs embedded in URLs/hosts, hyphenated/dotted IDs, model
-- names) that the Postgres text-search parser tokenizes as larger host tokens.

set search_path = public, extensions;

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
    i.last_accessed_at,
    coalesce(i.access_count, 0)::bigint as access_count
  from public.memory_chunks c
  join public.memories m on m.id = c.memory_id
  left join public.memory_index i on i.memory_id = m.id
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

create or replace function public.match_memory_stubs_keyword(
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
  access_count bigint,
  last_confirmed timestamptz,
  stale_after timestamptz,
  keyword_score double precision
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
    i.access_count,
    i.last_confirmed,
    i.stale_after,
    greatest(
      case
        when q.q is null then 0::double precision
        else ts_rank_cd(d.tsv, q.q, 32)::double precision
      end,
      case when ident.identifier_match then 0.75::double precision else 0::double precision end
    ) as keyword_score
  from public.memory_index i
  cross join lateral (select public.kb_search_tsquery(p_query_text) as q) q
  cross join lateral (
    select
      setweight(to_tsvector('english', coalesce(i.title, '')), 'A') ||
      setweight(to_tsvector('english', coalesce(i.summary, '')), 'B') ||
      setweight(to_tsvector('english', coalesce(array_to_string(i.tags, ' '), '')), 'A') ||
      setweight(to_tsvector('english', coalesce(i.subject, '')), 'A') ||
      setweight(to_tsvector('english', coalesce(i.external_id, '')), 'A') ||
      setweight(to_tsvector('english', coalesce(i.metadata::text, '')), 'B') as tsv,
      lower(concat_ws(' ', coalesce(i.title, ''), coalesce(i.summary, ''), coalesce(array_to_string(i.tags, ' '), ''), coalesce(i.subject, ''), coalesce(i.external_id, ''), coalesce(i.metadata::text, ''))) as body
  ) d
  cross join lateral (
    select exists (
      select 1
      from unnest(public.kb_identifier_tokens(p_query_text)) as t(tok)
      where strpos(d.body, t.tok) > 0
    ) as identifier_match
  ) ident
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
    and (d.tsv @@ q.q or ident.identifier_match)
  order by keyword_score desc, i.stub_embedding <=> p_query_embedding
  limit greatest(1, least(coalesce(p_match_count, 5), 100));
$$;
