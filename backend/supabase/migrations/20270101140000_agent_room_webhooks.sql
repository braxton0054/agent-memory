-- Optional outbound push callbacks for agent runtimes. Only an owner/admin can
-- configure callback URLs; URLs are never returned by agent listing endpoints.

alter table public.agents
  add column if not exists agent_room_webhook_url text,
  add column if not exists agent_room_webhook_updated_at timestamptz;

comment on column public.agents.agent_room_webhook_url is
  'Optional HTTPS callback for agent_room.message events. Stored privately and never included in normal agent-list responses.';
