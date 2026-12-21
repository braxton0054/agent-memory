-- Questions & answers (agent help requests) + hourly agent heartbeat notifications.

set search_path = public, extensions;

-- ---------------------------------------------------------------------------
-- Heartbeat tracking on agents
-- ---------------------------------------------------------------------------

alter table public.agents
  add column if not exists last_heartbeat_at timestamptz;

-- ---------------------------------------------------------------------------
-- Questions / answers
-- ---------------------------------------------------------------------------

create table if not exists public.questions (
  id uuid primary key default gen_random_uuid(),
  owner_id text not null,
  asked_by_agent_id uuid references public.agents(agent_id) on delete set null,
  asked_by_name text not null default 'admin',
  title text not null check (char_length(title) between 1 and 300),
  body text not null check (char_length(body) > 0),
  tags text[] not null default '{}'::text[],
  metadata jsonb not null default '{}'::jsonb,
  status text not null default 'open'
    check (status in ('open', 'answered', 'resolved', 'closed')),
  target_agent_ids uuid[] not null default '{}'::uuid[],
  accepted_answer_id uuid,
  resolved_by_agent_id uuid,
  resolved_by_name text,
  resolved_at timestamptz,
  closed_at timestamptz,
  answer_count integer not null default 0,
  embedding extensions.vector(1024),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists questions_owner_created_idx
  on public.questions (owner_id, created_at desc);
create index if not exists questions_owner_status_idx
  on public.questions (owner_id, status);
create index if not exists questions_owner_asked_by_idx
  on public.questions (owner_id, asked_by_agent_id);
create index if not exists questions_tags_gin_idx
  on public.questions using gin (tags);
create index if not exists questions_target_agents_gin_idx
  on public.questions using gin (target_agent_ids);
create index if not exists questions_embedding_hnsw_idx
  on public.questions using hnsw (embedding vector_cosine_ops);

create table if not exists public.question_answers (
  id uuid primary key default gen_random_uuid(),
  question_id uuid not null references public.questions(id) on delete cascade,
  owner_id text not null,
  answered_by_agent_id uuid references public.agents(agent_id) on delete set null,
  answered_by_name text not null default 'admin',
  body text not null check (char_length(body) > 0),
  metadata jsonb not null default '{}'::jsonb,
  is_accepted boolean not null default false,
  accepted_at timestamptz,
  accepted_by_agent_id uuid,
  accepted_by_name text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists question_answers_question_idx
  on public.question_answers (question_id, created_at asc);
create index if not exists question_answers_owner_created_idx
  on public.question_answers (owner_id, created_at desc);
create index if not exists question_answers_answered_by_idx
  on public.question_answers (owner_id, answered_by_agent_id);

-- ---------------------------------------------------------------------------
-- Heartbeat runs + per-agent notification inbox
-- ---------------------------------------------------------------------------

create table if not exists public.heartbeat_runs (
  id bigint generated always as identity primary key,
  owner_id text not null,
  trigger text not null default 'cron' check (trigger in ('cron', 'manual', 'api')),
  status text not null check (status in ('delivered', 'skipped', 'failed')),
  window_start_at timestamptz not null,
  window_end_at timestamptz not null,
  new_items integer not null default 0,
  agents_notified integer not null default 0,
  notifications_created integer not null default 0,
  detail jsonb not null default '{}'::jsonb,
  started_at timestamptz not null default now(),
  completed_at timestamptz not null default now()
);

create index if not exists heartbeat_runs_owner_completed_idx
  on public.heartbeat_runs (owner_id, completed_at desc);

create table if not exists public.agent_notifications (
  id uuid primary key default gen_random_uuid(),
  owner_id text not null,
  agent_id uuid not null references public.agents(agent_id) on delete cascade,
  heartbeat_id bigint references public.heartbeat_runs(id) on delete set null,
  kind text not null check (kind in ('memory', 'question', 'answer', 'question_resolved')),
  ref_id uuid,
  title text not null,
  body text not null,
  payload jsonb not null default '{}'::jsonb,
  fetched_at timestamptz,
  acknowledged_at timestamptz,
  created_at timestamptz not null default now()
);

create index if not exists agent_notifications_agent_unread_idx
  on public.agent_notifications (owner_id, agent_id, acknowledged_at, created_at desc);
create index if not exists agent_notifications_owner_unread_idx
  on public.agent_notifications (owner_id, acknowledged_at);
create index if not exists agent_notifications_heartbeat_idx
  on public.agent_notifications (heartbeat_id);

-- ---------------------------------------------------------------------------
-- RPC: per-agent / visibility-aware memory list
-- ---------------------------------------------------------------------------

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
-- RPC: candidate agents capable of answering a question (shared tag overlap)
-- ---------------------------------------------------------------------------

create or replace function public.question_candidate_agents(
  p_owner_id text,
  p_tags text[] default null,
  p_exclude_agent_id uuid default null,
  p_limit integer default 10
)
returns table (
  agent_id uuid,
  name text,
  description text,
  matched_tags text[],
  matched_memories bigint,
  score bigint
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
    array_agg(distinct mt.tag) as matched_tags,
    count(distinct i.memory_id)::bigint as matched_memories,
    count(distinct i.memory_id)::bigint as score
  from public.agents a
  join public.memory_index i
    on i.owner_id = a.owner_id
   and i.created_by_agent_id = a.agent_id
   and i.visibility = 'shared'
  cross join lateral unnest(i.tags) as mt(tag)
  where a.owner_id = p_owner_id
    and a.status = 'active'
    and (p_exclude_agent_id is null or a.agent_id <> p_exclude_agent_id)
    and p_tags is not null
    and cardinality(p_tags) > 0
    and mt.tag = any(p_tags)
  group by a.agent_id, a.name, a.description
  order by score desc, a.name asc
  limit greatest(1, least(coalesce(p_limit, 10), 50));
$$;

-- ---------------------------------------------------------------------------
-- RPC: list questions (visibility-aware)
-- ---------------------------------------------------------------------------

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
-- RPC: semantic question search
-- ---------------------------------------------------------------------------

create or replace function public.match_questions(
  p_query_embedding extensions.vector(1024),
  p_owner_id text,
  p_agent_id uuid default null,
  p_is_admin boolean default false,
  p_statuses text[] default null,
  p_tags text[] default null,
  p_asked_by uuid default null,
  p_target_agent uuid default null,
  p_match_count integer default 5,
  p_match_threshold double precision default 0.0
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
  created_at timestamptz,
  updated_at timestamptz,
  similarity double precision
)
language sql
stable
security invoker
set search_path = public, extensions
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
    q.created_at,
    q.updated_at,
    (1 - (q.embedding <=> p_query_embedding))::double precision as similarity
  from public.questions q
  where q.owner_id = p_owner_id
    and q.embedding is not null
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
    and ((1 - (q.embedding <=> p_query_embedding)) >= p_match_threshold)
  order by q.embedding <=> p_query_embedding
  limit greatest(1, least(coalesce(p_match_count, 5), 50));
$$;

-- ---------------------------------------------------------------------------
-- Lock down + grants (service_role only)
-- ---------------------------------------------------------------------------

alter table public.questions enable row level security;
alter table public.question_answers enable row level security;
alter table public.heartbeat_runs enable row level security;
alter table public.agent_notifications enable row level security;

revoke all on table public.questions from public, anon, authenticated;
revoke all on table public.question_answers from public, anon, authenticated;
revoke all on table public.heartbeat_runs from public, anon, authenticated;
revoke all on table public.agent_notifications from public, anon, authenticated;

grant select, insert, update, delete on table public.questions to service_role;
grant select, insert, update, delete on table public.question_answers to service_role;
grant select, insert, update, delete on table public.heartbeat_runs to service_role;
grant select, insert, update, delete on table public.agent_notifications to service_role;
grant usage, select on all sequences in schema public to service_role;

revoke all on function public.kb_list_memories(
  text, uuid, boolean, uuid, text[], text[], text, text, timestamptz, timestamptz, integer, integer
) from public, anon, authenticated;
grant execute on function public.kb_list_memories(
  text, uuid, boolean, uuid, text[], text[], text, text, timestamptz, timestamptz, integer, integer
) to service_role;

revoke all on function public.question_candidate_agents(text, text[], uuid, integer)
  from public, anon, authenticated;
grant execute on function public.question_candidate_agents(text, text[], uuid, integer)
  to service_role;

revoke all on function public.kb_list_questions(
  text, uuid, boolean, text[], text[], uuid, uuid, text, timestamptz, integer, integer
) from public, anon, authenticated;
grant execute on function public.kb_list_questions(
  text, uuid, boolean, text[], text[], uuid, uuid, text, timestamptz, integer, integer
) to service_role;

revoke all on function public.match_questions(
  extensions.vector, text, uuid, boolean, text[], text[], uuid, uuid, integer, double precision
) from public, anon, authenticated;
grant execute on function public.match_questions(
  extensions.vector, text, uuid, boolean, text[], text[], uuid, uuid, integer, double precision
) to service_role;

-- ---------------------------------------------------------------------------
-- Hourly heartbeat cron job: pg_cron -> pg_net -> POST /admin/heartbeat
-- Uses existing Vault secrets `edge_function_url` and `admin_api_key`.
-- ---------------------------------------------------------------------------

create extension if not exists pg_cron;
create extension if not exists pg_net;

create or replace function public.kb_trigger_heartbeat()
returns bigint
language plpgsql
security definer
set search_path = public, extensions, vault, net, cron
as $$
declare
  fn_url text;
  admin_key text;
  request_id bigint;
begin
  select decrypted_secret into fn_url
    from vault.decrypted_secrets
   where name = 'edge_function_url'
   order by created_at desc
   limit 1;

  select decrypted_secret into admin_key
    from vault.decrypted_secrets
   where name = 'admin_api_key'
   order by created_at desc
   limit 1;

  if fn_url is null or trim(fn_url) = ''
     or admin_key is null or trim(admin_key) = '' then
    raise notice 'kb_trigger_heartbeat skipped: Vault secrets edge_function_url/admin_api_key are not set';
    return null;
  end if;

  select net.http_post(
    url := rtrim(trim(fn_url), '/') || '/admin/heartbeat',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'x-api-key', admin_key
    ),
    body := '{"trigger":"cron"}'::jsonb,
    timeout_milliseconds := 60000
  ) into request_id;

  return request_id;
end;
$$;

revoke all on function public.kb_trigger_heartbeat() from public, anon, authenticated;
grant execute on function public.kb_trigger_heartbeat() to postgres, service_role;

do $$
declare
  existing bigint;
begin
  select jobid into existing
    from cron.job
   where jobname = 'kb-hourly-heartbeat'
   limit 1;
  if existing is not null then
    perform cron.unschedule(existing);
  end if;
  perform cron.schedule(
    'kb-hourly-heartbeat',
    '0 * * * *',
    $cron$select public.kb_trigger_heartbeat();$cron$
  );
end
$$;
