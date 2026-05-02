-- n8n Agent Studio: shared database schema
-- Applied automatically by Postgres on first container start.
-- All three workflows write to workflow_runs for unified audit + metrics.

create extension if not exists pgcrypto;

-- =========================================================
-- Shared audit table. Every workflow run writes one row.
-- =========================================================
create table if not exists workflow_runs (
  id            uuid primary key default gen_random_uuid(),
  workflow_key  text not null,                   -- 'github-digest' | 'content-distribution' | 'inbox-ops-agent'
  started_at    timestamptz not null default now(),
  completed_at  timestamptz,
  status        text not null default 'running', -- 'running' | 'ok' | 'failed'
  trigger_kind  text,                            -- 'cron' | 'webhook' | 'email' | 'rss' | 'manual'
  input_summary text,                            -- short human-readable description of the input
  output_summary text,                           -- short human-readable description of the output
  token_usage   jsonb,                           -- {model, input, output, cost_usd}
  latency_ms    integer,
  error         text,
  raw_payload   jsonb
);

create index if not exists workflow_runs_started_idx on workflow_runs (started_at desc);
create index if not exists workflow_runs_key_idx    on workflow_runs (workflow_key, started_at desc);
create index if not exists workflow_runs_status_idx on workflow_runs (status);

-- =========================================================
-- Workflow 3: Inbox Ops Agent
-- =========================================================
create table if not exists customers (
  id         text primary key,
  email      text unique not null,
  name       text,
  plan       text not null default 'free',
  created_at timestamptz not null default now()
);

create table if not exists knowledge_base (
  id      serial primary key,
  title   text not null,
  body    text not null,
  tags    text[]
);

-- Full-text search index on knowledge base body
create index if not exists kb_fts_idx on knowledge_base
  using gin (to_tsvector('english', title || ' ' || body));

-- Per-email run detail (extends workflow_runs with inbox-specific fields)
create table if not exists inbox_runs (
  id              uuid primary key default gen_random_uuid(),
  workflow_run_id uuid references workflow_runs(id) on delete cascade,
  source_email_id text not null,
  sender_email    text not null,
  subject         text,
  classification  text,                          -- 'billing' | 'bug' | 'feature_request' | 'account' | 'other'
  customer_id     text references customers(id),
  tools_called    jsonb,                         -- array of {tool, input, output, latency_ms}
  draft_reply     text,
  ticket_url      text,
  created_at      timestamptz not null default now()
);

create index if not exists inbox_runs_created_idx on inbox_runs (created_at desc);
create index if not exists inbox_runs_classif_idx on inbox_runs (classification);

-- =========================================================
-- Workflow 2: Content Distribution
-- =========================================================
create table if not exists content_pieces (
  id              uuid primary key default gen_random_uuid(),
  workflow_run_id uuid references workflow_runs(id) on delete cascade,
  source_url      text not null,
  source_title    text,
  twitter_thread  text,
  linkedin_post   text,
  newsletter_blurb text,
  status          text not null default 'drafted', -- 'drafted' | 'approved' | 'published'
  created_at      timestamptz not null default now()
);

create index if not exists content_pieces_created_idx on content_pieces (created_at desc);

-- =========================================================
-- Workflow 1: GitHub Digest
-- =========================================================
create table if not exists github_digests (
  id              uuid primary key default gen_random_uuid(),
  workflow_run_id uuid references workflow_runs(id) on delete cascade,
  for_date        date not null,
  repos_scanned   integer not null default 0,
  commits_count   integer not null default 0,
  prs_count       integer not null default 0,
  issues_count    integer not null default 0,
  digest_markdown text,
  slack_posted    boolean not null default false,
  created_at      timestamptz not null default now()
);

create unique index if not exists github_digests_date_idx on github_digests (for_date);
