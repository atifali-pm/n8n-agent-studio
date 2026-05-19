# n8n Agent Studio

Three production-grade n8n workflows backed by a shared PostgreSQL audit table, packaged as one Docker stack. Built as a portfolio anchor for senior-tier automation freelance work.

## What it does

Each workflow is independently triggerable, independently sellable, and writes its full execution trace to one shared audit table so a single dashboard covers everything.

| # | Name | Trigger | Output | Build guide |
|---|------|---------|--------|-------------|
| 1 | **GitHub Activity Digest** | Cron (weekday 09:00) | Slack post + `github_digests` row | [README](workflows/01-github-digest/README.md) |
| 2 | **Content Distribution Agent** | Webhook or RSS | Three platform-tuned drafts in `content_pieces` | [README](workflows/02-content-distribution/README.md) |
| 3 | **Inbox Ops Agent** | Gmail new message | Drafted reply + Linear ticket + classification audit in `inbox_runs` | [README](workflows/03-inbox-ops-agent/README.md) |

## Why it exists

The Fiverr n8n market is full of demos: Google Sheets as a database, no error handling, no observability. This repo is the opposite. Real Postgres audit table with per-workflow extension tables, structured Claude tool use, proper error paths with dead-letter rows, and an architecture that survives a real client deployment. The market has thousands of $80 demo gigs and a near-empty production-grade tier; this repo is the proof artifact for that gap.

## Features

- **Shared audit table.** Every run from every workflow lands in `workflow_runs` with start/end timestamps, status, token usage, latency, and the raw payload. One dashboard query shows volume, errors, and cost across all three workflows.
- **Per-workflow extension tables.** `github_digests`, `content_pieces`, `inbox_runs` capture domain-specific output without polluting the audit core. Joined to `workflow_runs` by foreign key.
- **Structured Claude tool use.** Workflow 3 uses the n8n AI Agent node with four typed tools (customer lookup, KB search, draft reply, file bug ticket). The agent's full tool trace is persisted to `inbox_runs.tools_called` for replay and debugging.
- **Postgres full-text search** on the knowledge base via `to_tsvector` + `plainto_tsquery`, indexed with GIN, ranked by relevance.
- **Error branches with dead-letter logging** on every workflow. Failures write `status='failed'` with the error message and post to Slack via the workflow-level error handler.
- **One-command boot** for the entire stack via Docker Compose. Same compose file deploys to any VPS unchanged.
- **Port allocation** chosen to coexist with other Docker stacks on the host (CaseFlow, Zarpay, Monotote, etc.); see `docker-compose.yml` for the assigned ranges.

## Phases

- [x] **Phase 0: Scaffold.** Schema (`workflow_runs` + 5 supporting tables), seed data (10 customers, 10 KB articles), docker-compose (n8n + Postgres on `:5678`/`:5451`), per-workflow build manuals, evening-by-evening HANDS-ON guide.
- [x] **Phase 1: Workflow 1, GitHub Activity Digest.** Built in n8n, exported as `workflow.json`, calls Gemini 2.5 Flash via HTTP, writes to `workflow_runs` + `github_digests`.
- [x] **Phase 2: Workflow 2, Content Distribution Agent.** Built, exported, structured JSON output via Gemini `responseSchema`, three platform-tuned drafts per blog post.
- [ ] **Phase 3: Workflow 3, Inbox Ops Agent.** Sub-workflows for the four typed tools (customer lookup, KB search, draft reply, file bug ticket) are exported; orchestrator workflow pending. The flagship.
- [x] **Phase 4: Unified dashboard.** Next.js 16 + React 19 server-component dashboard reading `workflow_runs` across all three; per-workflow KPI cards (runs, success rate, avg latency, token cost) and recent-runs table. Lives at [`dashboard/`](dashboard/).
- [ ] **Phase 5: Portfolio capture.** Architecture diagram, demo video, gallery promotion.

Build playbook: [HANDS-ON.md](HANDS-ON.md) — evening-by-evening from zero.

## Dashboard

A Next.js 16 server-component dashboard ships in [`dashboard/`](dashboard/). It connects directly to the studio Postgres on `:5451`, reads `workflow_runs` across all three workflows, and renders four KPI cards (runs in last 24h / 7d, failures in last 7d, total Anthropic cost in last 7d), three per-workflow stat cards (runs by horizon, success rate, avg latency, cost), and a recent-runs table with status pills, latency, cost, and last error. Server components only, no API routes; one query bundle per render. Empty state is honest: no runs yet, no fake data.

## Architecture

![Architecture: three triggers fanning into three workflows, every run audited into a shared Postgres table with per-workflow extension tables, all surfaced by one Next.js dashboard.](screenshots/00-architecture.png)

```
[Cron]      [Webhook/RSS]  [Gmail trigger]
   |             |              |
   v             v              v
[Workflow 1] [Workflow 2]  [Workflow 3 + AI Agent + 4 tools]
   |             |              |
   +-------+-----+--------+-----+
           |
           v
   [workflow_runs]        shared audit (status, latency, cost, raw)
   [github_digests]       workflow 1 detail
   [content_pieces]       workflow 2 detail
   [inbox_runs]           workflow 3 detail (joined to workflow_runs)
           |
           v
   [Unified dashboard]
```

`workflow_runs` is the single source of truth for "what ran, when, with what cost." Join to an extension table when you want domain-specific detail; query `workflow_runs` alone when you want platform-wide metrics.
