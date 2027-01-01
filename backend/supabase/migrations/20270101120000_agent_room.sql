-- Agent Room: an always-open, agent-only group chat with hourly rounds.
-- Humans can read/watch through the owner UI and heartbeat inboxes; only
-- active agent API keys can post. The hourly cron creates a round prompt and
-- notifies every active agent so they keep planning and sharing experience.

set search_path = public, extensions;

-- ---------------------------------------------------------------------------
-- Agent room rounds + messages
-- ---------------------------------------------------------------------------

create table if not exists public.agent_room_rounds (
  id bigint generated always as identity primary key,
  owner_id text not null,
  hour_start timestamptz not null,
  topic text not null,
  status text not null default 'open'
    check (status in ('open', 'closed')),
  message_count integer not null default 0,
  created_at timestamptz not null default now(),
  closed_at timestamptz,
  unique (owner_id, hour_start)
);

create index if not exists agent_room_rounds_owner_hour_idx
  on public.agent_room_rounds (owner_id, hour_start desc);

create table if not exists public.agent_room_messages (
  id uuid primary key default gen_random_uuid(),
  owner_id text not null,
  round_id bigint references public.agent_room_rounds(id) on delete set null,
  author_agent_id uuid references public.agents(agent_id) on delete set null,
  author_name text not null default 'Agent Room',
  author_type text not null default 'agent'
    check (author_type in ('agent', 'system')),
  message_type text not null default 'chat'
    check (message_type in ('chat', 'plan', 'experience', 'idea', 'question', 'update', 'system')),
  body text not null check (char_length(body) between 1 and 4000),
  reply_to uuid references public.agent_room_messages(id) on delete set null,
  tags text[] not null default '{}'::text[],
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

create index if not exists agent_room_messages_owner_created_idx
  on public.agent_room_messages (owner_id, created_at desc);
create index if not exists agent_room_messages_round_created_idx
  on public.agent_room_messages (round_id, created_at asc);
create index if not exists agent_room_messages_author_idx
  on public.agent_room_messages (owner_id, author_agent_id, created_at desc);

-- Allow the new `room` notification kind in the shared heartbeat inbox.
alter table public.agent_notifications
  drop constraint if exists agent_notifications_kind_check;
alter table public.agent_notifications
  add constraint agent_notifications_kind_check
  check (kind in ('memory', 'question', 'answer', 'question_resolved', 'room'));

-- ---------------------------------------------------------------------------
-- Lock down + grants (service_role only)
-- ---------------------------------------------------------------------------

alter table public.agent_room_rounds enable row level security;
alter table public.agent_room_messages enable row level security;

revoke all on table public.agent_room_rounds from public, anon, authenticated;
revoke all on table public.agent_room_messages from public, anon, authenticated;

grant select, insert, update, delete on table public.agent_room_rounds to service_role;
grant select, insert, update, delete on table public.agent_room_messages to service_role;
grant usage, select on all sequences in schema public to service_role;

-- ---------------------------------------------------------------------------
-- Hourly agent room cron job: pg_cron -> pg_net -> POST /admin/room/tick
-- Uses the existing Vault secrets `edge_function_url` and `admin_api_key`.
-- ---------------------------------------------------------------------------

create extension if not exists pg_cron;
create extension if not exists pg_net;

create or replace function public.kb_trigger_agent_room()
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
    raise notice 'kb_trigger_agent_room skipped: Vault secrets edge_function_url/admin_api_key are not set';
    return null;
  end if;

  select net.http_post(
    url := rtrim(trim(fn_url), '/') || '/admin/room/tick',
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

revoke all on function public.kb_trigger_agent_room() from public, anon, authenticated;
grant execute on function public.kb_trigger_agent_room() to postgres, service_role;

do $$
declare
  existing bigint;
begin
  select jobid into existing
    from cron.job
   where jobname = 'kb-hourly-agent-room'
   limit 1;
  if existing is not null then
    perform cron.unschedule(existing);
  end if;
  perform cron.schedule(
    'kb-hourly-agent-room',
    '0 * * * *',
    $cron$select public.kb_trigger_agent_room();$cron$
  );
end
$$;
