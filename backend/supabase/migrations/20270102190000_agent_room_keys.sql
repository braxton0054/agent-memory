-- Separate Agent Room credentials from memory access. A room-only key can read
-- and post in the Agent Room but is rejected by memory/document endpoints.
-- Webhooks also get their own signing secret, independent of the API key.

alter table public.agents
  add column if not exists key_scope text not null default 'full',
  add column if not exists agent_room_webhook_secret text;

alter table public.agents
  drop constraint if exists agents_key_scope_check;

alter table public.agents
  add constraint agents_key_scope_check
  check (key_scope in ('full', 'room'));

comment on column public.agents.key_scope is
  'full = memory + Agent Room API key; room = Agent Room-only key';
comment on column public.agents.agent_room_webhook_secret is
  'Private HMAC secret for signing Agent Room webhook callbacks; never listed in responses.';
