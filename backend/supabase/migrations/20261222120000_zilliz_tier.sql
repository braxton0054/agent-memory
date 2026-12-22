-- Allow the Zilliz (Milvus) vector index to be recorded as a memory source tier.
do $$
declare
  c record;
begin
  for c in
    select conname
    from pg_constraint
    where conrelid = 'public.memory_index'::regclass
      and contype = 'c'
      and pg_get_constraintdef(oid) ilike '%tier%'
  loop
    execute format('alter table public.memory_index drop constraint %I', c.conname);
  end loop;
end $$;

alter table public.memory_index
  add constraint memory_index_tier_check
  check (tier in ('supabase', 'neon', 'archive', 'zilliz'));
