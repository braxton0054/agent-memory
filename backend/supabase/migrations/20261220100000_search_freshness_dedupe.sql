-- Search confidence, freshness (last_confirmed / stale_after), question expiry
-- and the index columns needed by dedupe.

set search_path = public, extensions;

-- ---------------------------------------------------------------------------
-- Freshness columns
-- ---------------------------------------------------------------------------

alter table public.memories
  add column if not exists last_confirmed timestamptz,
  add column if not exists stale_after timestamptz;

alter table public.memory_index
  add column if not exists last_confirmed timestamptz,
  add column if not exists stale_after timestamptz;

-- Backfill without letting the updated_at trigger rewrite the original
-- write timestamps.
alter table public.memories disable trigger memories_set_updated_at;

update public.memories
   set last_confirmed = coalesce(updated_at, created_at, now())
 where last_confirmed is null;

update public.memories
   set stale_after = coalesce(updated_at, created_at, now()) + interval '90 days'
 where stale_after is null;

alter table public.memories enable trigger memories_set_updated_at;

update public.memory_index
   set last_confirmed = coalesce(updated_at, created_at, now())
 where last_confirmed is null;

update public.memory_index
   set stale_after = coalesce(updated_at, created_at, now()) + interval '90 days'
 where stale_after is null;

alter table public.memories
  alter column last_confirmed set default now(),
  alter column stale_after set default (now() + interval '90 days');

alter table public.memory_index
  alter column last_confirmed set default now(),
  alter column stale_after set default (now() + interval '90 days');

create index if not exists memories_owner_stale_idx
  on public.memories (owner_id, stale_after);
create index if not exists memories_owner_last_confirmed_idx
  on public.memories (owner_id, last_confirmed desc);
create index if not exists memory_index_owner_stale_idx
  on public.memory_index (owner_id, stale_after);
create index if not exists memory_index_owner_last_confirmed_idx
  on public.memory_index (owner_id, last_confirmed desc);

-- ---------------------------------------------------------------------------
-- Question expiry (default 7 days)
-- ---------------------------------------------------------------------------

alter table public.questions
  add column if not exists expires_at timestamptz;

update public.questions
   set expires_at = created_at + interval '7 days'
 where expires_at is null;

alter table public.questions
  alter column expires_at set default (now() + interval '7 days');

create index if not exists questions_owner_expires_idx
  on public.questions (owner_id, expires_at);

-- ---------------------------------------------------------------------------
-- match_memory_chunks: return freshness fields
-- ---------------------------------------------------------------------------

drop function if exists public.match_memory_chunks(
  extensions.vector, text, uuid, boolean, integer, double precision, uuid,
  text[], text[], timestamptz, timestamptz, uuid[]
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
  stale_after timestamptz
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
    m.stale_after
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

-- ---------------------------------------------------------------------------
-- match_memory_stubs: return freshness fields
-- ---------------------------------------------------------------------------

drop function if exists public.match_memory_stubs(
  extensions.vector, text, uuid, boolean, integer, double precision, uuid,
  text[], text[], timestamptz, timestamptz
);

create or replace function public.match_memory_stubs(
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
  stale_after timestamptz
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
    i.stale_after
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

-- ---------------------------------------------------------------------------
-- kb_list_memories: expose freshness fields
-- ---------------------------------------------------------------------------

drop function if exists public.kb_list_memories(
  text, uuid, boolean, uuid, text[], text[], text, text, timestamptz,
  timestamptz, integer, integer
);

create or replace function public.kb_list_memories(
  p_owner_id text,
  p_viewer_agent_id uuid default null,
  p_is_admin boolean default false,
  p_agent_filter uuid default null,
  p_types text[] default null,
  p_tags text[] default null,
  p_visibility text default null,
  p_tier text default null,
  p_since timestamptz default null,
  p_until timestamptz default null,
  p_limit integer default 50,
  p_offset integer default 0
)
returns table (
  memory_id uuid,
  owner_id text,
  created_by_agent_id uuid,
  created_at timestamptz,
  last_updated_by_agent_id uuid,
  updated_at timestamptz,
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
  access_count bigint,
  last_confirmed timestamptz,
  stale_after timestamptz,
  total_count bigint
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
    i.last_updated_by_agent_id,
    i.updated_at,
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
    i.access_count,
    i.last_confirmed,
    i.stale_after,
    count(*) over() as total_count
  from public.memory_index i
  where i.owner_id = p_owner_id
    and (
      p_is_admin
      or i.visibility = 'shared'
      or (
        i.visibility = 'private'
        and p_viewer_agent_id is not null
        and i.created_by_agent_id = p_viewer_agent_id
      )
      or (
        i.visibility = 'restricted'
        and p_viewer_agent_id is not null
        and p_viewer_agent_id = any(i.allowed_agent_ids)
      )
    )
    and (p_agent_filter is null or i.created_by_agent_id = p_agent_filter)
    and (p_types is null or cardinality(p_types) = 0 or i.type = any(p_types))
    and (p_tags is null or cardinality(p_tags) = 0 or i.tags @> p_tags)
    and (p_visibility is null or i.visibility = p_visibility)
    and (p_tier is null or i.tier = p_tier)
    and (p_since is null or i.created_at >= p_since)
    and (p_until is null or i.created_at <= p_until)
  order by i.created_at desc
  limit greatest(1, least(coalesce(p_limit, 50), 200))
  offset greatest(0, coalesce(p_offset, 0));
$$;

-- ---------------------------------------------------------------------------
-- recent_memories: expose freshness fields
-- ---------------------------------------------------------------------------

drop function if exists public.recent_memories(
  text, uuid, boolean, timestamptz, integer, boolean, text[], text[]
);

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
  access_count bigint,
  last_confirmed timestamptz,
  stale_after timestamptz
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
    i.access_count,
    i.last_confirmed,
    i.stale_after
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

-- ---------------------------------------------------------------------------
-- kb_list_questions: expose expires_at
-- ---------------------------------------------------------------------------

drop function if exists public.kb_list_questions(
  text, uuid, boolean, text[], text[], uuid, uuid, text, timestamptz, integer,
  integer
);

create or replace function public.kb_list_questions(
  p_owner_id text,
  p_agent_id uuid default null,
  p_is_admin boolean default false,
  p_statuses text[] default null,
  p_tags text[] default null,
  p_asked_by uuid default null,
  p_target_agent uuid default null,
  p_search_text text default null,
  p_since timestamptz default null,
  p_limit integer default 50,
  p_offset integer default 0
)
returns table (
  id uuid,
  owner_id text,
  asked_by_agent_id uuid,
  asked_by_name text,
  title text,
  body text,
  tags text[],
  metadata jsonb,
  status text,
  target_agent_ids uuid[],
  accepted_answer_id uuid,
  resolved_by_agent_id uuid,
  resolved_by_name text,
  resolved_at timestamptz,
  closed_at timestamptz,
  answer_count integer,
  expires_at timestamptz,
  created_at timestamptz,
  updated_at timestamptz,
  total_count bigint
)
language sql
stable
security invoker
set search_path = public
as $$
  select
    q.id,
    q.owner_id,
    q.asked_by_agent_id,
    q.asked_by_name,
    q.title,
    q.body,
    q.tags,
    q.metadata,
    q.status,
    q.target_agent_ids,
    q.accepted_answer_id,
    q.resolved_by_agent_id,
    q.resolved_by_name,
    q.resolved_at,
    q.closed_at,
    q.answer_count,
    q.expires_at,
    q.created_at,
    q.updated_at,
    count(*) over() as total_count
  from public.questions q
  where q.owner_id = p_owner_id
    and (
      p_is_admin
      or cardinality(q.target_agent_ids) = 0
      or (
        p_agent_id is not null
        and (
          q.asked_by_agent_id = p_agent_id
          or p_agent_id = any(q.target_agent_ids)
        )
      )
    )
    and (p_statuses is null or cardinality(p_statuses) = 0 or q.status = any(p_statuses))
    and (p_tags is null or cardinality(p_tags) = 0 or q.tags @> p_tags)
    and (p_asked_by is null or q.asked_by_agent_id = p_asked_by)
    and (p_target_agent is null or p_target_agent = any(q.target_agent_ids))
    and (
      p_search_text is null
      or p_search_text = ''
      or q.title ilike '%' || p_search_text || '%'
      or q.body ilike '%' || p_search_text || '%'
    )
    and (p_since is null or q.created_at >= p_since)
  order by q.created_at desc
  limit greatest(1, least(coalesce(p_limit, 50), 200))
  offset greatest(0, coalesce(p_offset, 0));
$$;

-- ---------------------------------------------------------------------------
-- Grants
-- ---------------------------------------------------------------------------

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

revoke all on function public.kb_list_memories(
  text, uuid, boolean, uuid, text[], text[], text, text, timestamptz,
  timestamptz, integer, integer
) from public, anon, authenticated;
grant execute on function public.kb_list_memories(
  text, uuid, boolean, uuid, text[], text[], text, text, timestamptz,
  timestamptz, integer, integer
) to service_role;

revoke all on function public.recent_memories(
  text, uuid, boolean, timestamptz, integer, boolean, text[], text[]
) from public, anon, authenticated;
grant execute on function public.recent_memories(
  text, uuid, boolean, timestamptz, integer, boolean, text[], text[]
) to service_role;

revoke all on function public.kb_list_questions(
  text, uuid, boolean, text[], text[], uuid, uuid, text, timestamptz, integer,
  integer
) from public, anon, authenticated;
grant execute on function public.kb_list_questions(
  text, uuid, boolean, text[], text[], uuid, uuid, text, timestamptz, integer,
  integer
) to service_role;
