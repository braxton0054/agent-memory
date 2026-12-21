-- Detailed usage / storage reporting for the frontend dashboard.
-- Extends kb_usage_stats() (same no-argument signature) with per-type,
-- per-status, vector-byte and per-agent breakdowns. The existing top-level
-- fields (database_bytes, tables_bytes, memories, chunks, agents, tier_counts)
-- are preserved for backward compatibility.

create or replace function public.kb_usage_stats()
returns jsonb
language sql
stable
security definer
set search_path = public, pg_catalog
as $$
  with mem as (
    select
      count(*)::bigint as memories,
      coalesce(sum(size_bytes) filter (where type = 'file'), 0)::bigint as raw_file_bytes,
      coalesce(sum(octet_length(content)) filter (where type <> 'file'), 0)::bigint as text_bytes,
      coalesce(sum(octet_length(summary)), 0)::bigint as summary_bytes,
      max(created_at) as latest_memory_at,
      max(updated_at) as latest_memory_updated_at
    from public.memories
  ),
  ch as (
    select
      count(*)::bigint as chunks,
      coalesce(sum(octet_length(c.content)), 0)::bigint as chunk_text_bytes,
      coalesce(sum(c.token_count), 0)::bigint as chunk_tokens,
      coalesce(sum(pg_column_size(c.embedding)), 0)::bigint as vector_bytes,
      max(c.created_at) as latest_chunk_at
    from public.memory_chunks c
  ),
  by_tier as (
    select coalesce(jsonb_object_agg(tier, cnt), '{}'::jsonb) as val
    from (
      select tier, count(*)::bigint as cnt
      from public.memory_index
      group by tier
    ) t
  ),
  by_type as (
    select coalesce(jsonb_object_agg(t.type, t.obj), '{}'::jsonb) as val
    from (
      select
        m.type,
        jsonb_build_object(
          'count', count(*)::bigint,
          'chunks', coalesce(sum(m.chunk_count), 0)::bigint,
          'text_bytes', coalesce(sum(octet_length(m.content)), 0)::bigint,
          'raw_file_bytes', coalesce(sum(case when m.type = 'file' then m.size_bytes else 0 end), 0)::bigint,
          'summary_bytes', coalesce(sum(octet_length(m.summary)), 0)::bigint
        ) as obj
      from public.memories m
      group by m.type
    ) t
  ),
  by_status as (
    select coalesce(jsonb_object_agg(s.status, s.cnt), '{}'::jsonb) as val
    from (
      select status, count(*)::bigint as cnt
      from public.memories
      group by status
    ) s
  ),
  file_by_status as (
    select coalesce(jsonb_object_agg(s.status, s.cnt), '{}'::jsonb) as val
    from (
      select status, count(*)::bigint as cnt
      from public.memories
      where type = 'file'
      group by status
    ) s
  ),
  by_agent as (
    select coalesce(
      jsonb_agg(
        jsonb_build_object(
          'agent_id', x.agent_id,
          'agent_name', x.agent_name,
          'status', x.status,
          'memories', x.memories,
          'chunks', x.chunks,
          'text_bytes', x.text_bytes,
          'raw_file_bytes', x.raw_file_bytes,
          'summary_bytes', x.summary_bytes,
          'total_bytes', x.total_bytes,
          'latest_memory_at', x.latest_memory_at
        )
        order by x.memories desc, x.agent_name
      ),
      '[]'::jsonb
    ) as val
    from (
      select
        m.created_by_agent_id as agent_id,
        coalesce(
          a.name,
          case when m.created_by_agent_id is null then 'admin' else 'unknown-agent' end
        ) as agent_name,
        coalesce(
          a.status,
          case when m.created_by_agent_id is null then 'system' else 'unknown' end
        ) as status,
        count(*)::bigint as memories,
        coalesce(sum(m.chunk_count), 0)::bigint as chunks,
        coalesce(sum(case when m.type = 'file' then 0 else octet_length(m.content) end), 0)::bigint as text_bytes,
        coalesce(sum(case when m.type = 'file' then m.size_bytes else 0 end), 0)::bigint as raw_file_bytes,
        coalesce(sum(octet_length(m.summary)), 0)::bigint as summary_bytes,
        coalesce(sum(case when m.type = 'file' then m.size_bytes else octet_length(m.content) end), 0)::bigint as total_bytes,
        max(m.created_at) as latest_memory_at
      from public.memories m
      left join public.agents a on a.agent_id = m.created_by_agent_id
      group by m.created_by_agent_id, a.name, a.status
    ) x
  )
  select jsonb_build_object(
    'database_bytes', pg_database_size(current_database()),
    'tables_bytes', coalesce((
      select sum(pg_total_relation_size(c.oid))::bigint
      from pg_class c
      join pg_namespace n on n.oid = c.relnamespace
      where n.nspname = 'public'
        and c.relkind in ('r', 'p', 'm')
    ), 0),
    'memories', (select memories from mem),
    'chunks', (select chunks from ch),
    'agents', (select count(*) from public.agents),
    'tier_counts', (select val from by_tier),
    'memory_breakdown', jsonb_build_object(
      'total', (select memories from mem),
      'by_type', (select val from by_type),
      'by_status', (select val from by_status),
      'file_statuses', (select val from file_by_status),
      'raw_file_count', (
        select count(*)::bigint from public.memories where type = 'file'
      ),
      'raw_file_bytes', (select raw_file_bytes from mem),
      'text_bytes', (select text_bytes from mem),
      'summary_bytes', (select summary_bytes from mem),
      'chunk_text_bytes', (select chunk_text_bytes from ch),
      'chunk_tokens', (select chunk_tokens from ch),
      'vector_bytes', (select vector_bytes from ch),
      'latest_memory_at', (select latest_memory_at from mem),
      'latest_memory_updated_at', (select latest_memory_updated_at from mem),
      'latest_chunk_at', (select latest_chunk_at from ch)
    ),
    'by_agent', (select val from by_agent)
  );
$$;

revoke all on function public.kb_usage_stats() from public, anon, authenticated;
grant execute on function public.kb_usage_stats() to service_role;
