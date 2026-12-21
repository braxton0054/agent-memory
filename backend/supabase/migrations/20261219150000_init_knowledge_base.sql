-- AI Knowledge Base: documents, chunks, vector search, locked-down RLS.

create extension if not exists vector with schema extensions;

set search_path = public, extensions;

-- ---------------------------------------------------------------------------
-- Tables
-- ---------------------------------------------------------------------------

create table if not exists public.documents (
  id uuid primary key default gen_random_uuid(),
  source_type text not null check (source_type in ('file', 'note')),
  title text not null,
  -- Full text for agent-pushed notes. File contents live in their chunks.
  content text,
  s3_bucket text,
  s3_key text,
  etag text,
  external_id text,
  -- Who/which agent pushed or uploaded this knowledge.
  source text not null default 'api',
  tags text[] not null default '{}'::text[],
  metadata jsonb not null default '{}'::jsonb,
  mime_type text,
  size_bytes bigint,
  content_hash text,
  status text not null default 'pending'
    check (status in ('pending', 'processing', 'ready', 'failed')),
  chunk_count integer not null default 0,
  error text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint documents_file_fields_check check (
    (source_type = 'file' and s3_bucket is not null and s3_key is not null)
    or (source_type = 'note' and content is not null)
  )
);

create table if not exists public.chunks (
  id uuid primary key default gen_random_uuid(),
  document_id uuid not null references public.documents(id) on delete cascade,
  chunk_index integer not null,
  content text not null,
  token_count integer not null default 0,
  embedding vector(1024) not null,
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  unique (document_id, chunk_index)
);

-- ---------------------------------------------------------------------------
-- Indexes & constraints
-- ---------------------------------------------------------------------------

-- One row per Contabo object.
create unique index if not exists documents_file_object_uidx
  on public.documents (s3_bucket, s3_key)
  where source_type = 'file';

-- Idempotent pushes from an agent/source using external_id.
create unique index if not exists documents_external_id_uidx
  on public.documents (source, external_id)
  where external_id is not null;

create index if not exists documents_status_idx on public.documents (status);
create index if not exists documents_source_idx on public.documents (source);
create index if not exists documents_tags_gin_idx on public.documents using gin (tags);
create index if not exists documents_updated_at_idx on public.documents (updated_at desc);

create index if not exists chunks_document_id_idx on public.chunks (document_id);
create index if not exists chunks_embedding_hnsw_idx
  on public.chunks using hnsw (embedding vector_cosine_ops);

-- ---------------------------------------------------------------------------
-- updated_at trigger
-- ---------------------------------------------------------------------------

create or replace function public.set_updated_at()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

drop trigger if exists documents_set_updated_at on public.documents;
create trigger documents_set_updated_at
  before update on public.documents
  for each row execute function public.set_updated_at();

-- ---------------------------------------------------------------------------
-- Similarity search RPC
-- ---------------------------------------------------------------------------

create or replace function public.match_chunks(
  query_embedding extensions.vector(1024),
  match_count integer default 5,
  match_threshold double precision default 0.25,
  filter_tags text[] default null,
  filter_document_ids uuid[] default null
)
returns table (
  chunk_id uuid,
  document_id uuid,
  content text,
  chunk_index integer,
  similarity double precision,
  title text,
  source text,
  source_type text,
  external_id text,
  s3_bucket text,
  s3_key text,
  tags text[],
  metadata jsonb
)
language sql
stable
security invoker
set search_path = public, extensions
as $$
  select
    c.id as chunk_id,
    c.document_id,
    c.content,
    c.chunk_index,
    (1 - (c.embedding <=> query_embedding))::double precision as similarity,
    d.title,
    d.source,
    d.source_type,
    d.external_id,
    d.s3_bucket,
    d.s3_key,
    d.tags,
    d.metadata
  from public.chunks c
  join public.documents d on d.id = c.document_id
  where d.status = 'ready'
    and (filter_tags is null or cardinality(filter_tags) = 0 or d.tags @> filter_tags)
    and (
      filter_document_ids is null
      or cardinality(filter_document_ids) = 0
      or c.document_id = any(filter_document_ids)
    )
    and (1 - (c.embedding <=> query_embedding)) >= match_threshold
  order by c.embedding <=> query_embedding
  limit greatest(1, least(coalesce(match_count, 5), 50));
$$;

-- ---------------------------------------------------------------------------
-- Lock down: only service_role (used inside the Edge Function) can access.
-- RLS is enabled with no policies; anon/authenticated get no privileges.
-- ---------------------------------------------------------------------------

alter table public.documents enable row level security;
alter table public.chunks enable row level security;

revoke all on table public.documents from public, anon, authenticated;
revoke all on table public.chunks from public, anon, authenticated;

grant select, insert, update, delete on table public.documents to service_role;
grant select, insert, update, delete on table public.chunks to service_role;

revoke all on function public.match_chunks(
  extensions.vector, integer, double precision, text[], uuid[]
) from public, anon, authenticated;
grant execute on function public.match_chunks(
  extensions.vector, integer, double precision, text[], uuid[]
) to service_role;
