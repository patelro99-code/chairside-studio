-- Sprint 1 · Migration 6/7
-- Founder knowledge base (RAG) for UCL seminar material.
--
-- Isolation guarantees:
--   * schema `kb` grants nothing to anon/authenticated: practice users get
--     "permission denied for schema kb" for every table and function here;
--   * source files live in the private `kb-source` bucket with no storage
--     policies, so only service_role can read or sign them;
--   * kb.match_chunks() is executable by service_role only. Generators call it
--     server-side and pass passages to the model; practices only ever see the
--     generated text plus document titles/topics as citations.

create type kb.source_type as enum ('pdf', 'pptx', 'docx', 'text', 'markdown');
create type kb.doc_status  as enum ('uploaded', 'processing', 'ready', 'failed');

create table kb.documents (
  id                 uuid primary key default gen_random_uuid(),
  title              text not null check (char_length(btrim(title)) between 2 and 300),
  source_type        kb.source_type not null,
  original_filename  text not null,
  mime_type          text not null,
  storage_path       text not null unique,
  byte_size          bigint not null check (byte_size > 0 and byte_size <= 52428800),
  sha256             text not null check (sha256 ~ '^[0-9a-f]{64}$'),
  topic              text check (topic is null or char_length(topic) <= 120),
  evidence_level     text check (evidence_level in (
                       'systematic_review', 'rct', 'cohort', 'case_series',
                       'guideline', 'lecture', 'expert_opinion', 'clinical_notes')),
  references_text    text,
  status             kb.doc_status not null default 'uploaded',
  error              text,
  page_count         integer,
  chunk_count        integer not null default 0,
  embedded_count     integer not null default 0,
  embedding_model    text,
  uploaded_by        uuid references auth.users (id) on delete set null,
  created_at         timestamptz not null default now(),
  updated_at         timestamptz not null default now()
);

-- The same file cannot be ingested twice.
create unique index kb_documents_sha256_idx on kb.documents (sha256);
create index kb_documents_status_idx on kb.documents (status, created_at desc);

create table kb.chunks (
  id              bigint generated always as identity primary key,
  document_id     uuid not null references kb.documents (id) on delete cascade,
  chunk_index     integer not null,
  content         text not null check (char_length(content) > 0),
  heading         text,
  location        jsonb not null default '{}'::jsonb,   -- {"page": 3} | {"slide": 5} | {"section": "..."}
  token_estimate  integer not null,
  embedding       extensions.vector(1024),
  created_at      timestamptz not null default now(),
  unique (document_id, chunk_index)
);

create index kb_chunks_document_idx on kb.chunks (document_id);
create index kb_chunks_unembedded_idx on kb.chunks (document_id, chunk_index) where embedding is null;
create index kb_chunks_embedding_idx on kb.chunks using hnsw (embedding extensions.vector_cosine_ops);

create trigger kb_documents_updated_at before update on kb.documents
  for each row execute function private.set_updated_at();

-- Audit document-level changes (chunks are derived data and not audited row by row).
create trigger kb_documents_audit after insert or update or delete on kb.documents
  for each row execute function audit.capture();

-- Similarity search. Cosine similarity in [0, 1] for normalised vectors.
create or replace function kb.match_chunks(
  query_embedding  extensions.vector(1024),
  match_count      integer default 8,
  min_similarity   double precision default 0.2,
  filter_topic     text default null
)
returns table (
  chunk_id        bigint,
  document_id     uuid,
  document_title  text,
  topic           text,
  evidence_level  text,
  heading         text,
  location        jsonb,
  content         text,
  similarity      double precision
)
language sql
stable
set search_path = kb, extensions, public
as $$
  select
    c.id,
    d.id,
    d.title,
    d.topic,
    d.evidence_level,
    c.heading,
    c.location,
    c.content,
    1 - (c.embedding <=> query_embedding) as similarity
  from kb.chunks c
  join kb.documents d on d.id = c.document_id
  where d.status = 'ready'
    and c.embedding is not null
    and (filter_topic is null or d.topic = filter_topic)
    and 1 - (c.embedding <=> query_embedding) >= min_similarity
  order by c.embedding <=> query_embedding
  limit least(greatest(match_count, 1), 50);
$$;

-- Lock down
alter table kb.documents enable row level security;
alter table kb.chunks    enable row level security;

revoke all on all tables in schema kb from public, anon, authenticated;
revoke all on all sequences in schema kb from public, anon, authenticated;
grant select, insert, update, delete on kb.documents, kb.chunks to service_role;
grant usage, select on all sequences in schema kb to service_role;

create policy "kb documents: service role only" on kb.documents for all to service_role using (true) with check (true);
create policy "kb chunks: service role only"    on kb.chunks    for all to service_role using (true) with check (true);

revoke execute on all functions in schema kb from public, anon, authenticated;
grant execute on function kb.match_chunks(extensions.vector, integer, double precision, text) to service_role;
