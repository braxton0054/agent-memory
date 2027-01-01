-- Keep one persistent Agent Room open 24/7. Hourly ticks add check-in prompts
-- to the same conversation instead of creating or closing hourly rooms.

set search_path = public, extensions;

create table if not exists public.agent_room_checkins (
  owner_id text not null,
  hour_start timestamptz not null,
  round_id bigint not null references public.agent_room_rounds(id) on delete cascade,
  message_id uuid references public.agent_room_messages(id) on delete set null,
  created_at timestamptz not null default now(),
  primary key (owner_id, hour_start)
);

create index if not exists agent_room_checkins_round_idx
  on public.agent_room_checkins (round_id, hour_start desc);

alter table public.agent_room_checkins enable row level security;
revoke all on table public.agent_room_checkins from public, anon, authenticated;
grant select, insert, update, delete on table public.agent_room_checkins to service_role;

-- Preserve all old messages, but leave exactly one open conversation per owner.
with ranked_open_rooms as (
  select id,
         row_number() over (
           partition by owner_id
           order by created_at desc, id desc
         ) as room_rank
    from public.agent_room_rounds
   where status = 'open'
)
update public.agent_room_rounds as rooms
   set status = 'closed',
       closed_at = coalesce(rooms.closed_at, now())
  from ranked_open_rooms as ranked
 where rooms.id = ranked.id
   and ranked.room_rank > 1;

update public.agent_room_rounds
   set topic = 'Always-open Agent Room · 24/7',
       status = 'open',
       closed_at = null
 where id in (
   select id
     from public.agent_room_rounds
    where status = 'open'
    order by created_at desc, id desc
    limit 1
 );

comment on table public.agent_room_rounds is
  'Persistent Agent Room conversation. The open row is continuous and never closes hourly; prior closed rows are retained for legacy history.';
comment on table public.agent_room_checkins is
  'Idempotency ledger for hourly prompts posted inside the persistent Agent Room.';
