# Workflow 1: GitHub Activity Digest

## What it does

Every weekday at 09:00 local time, scans a configured list of GitHub repos for the previous day's activity (commits, merged PRs, opened issues). An LLM summarizes the raw activity into a one-paragraph narrative plus a bulleted list. Posts a formatted message to a Slack channel and writes one row to `workflow_runs` and one to `github_digests`.

> **Shipped JSON:** [workflow.json](workflow.json) calls **Google Gemini 2.5 Flash** directly via HTTP (free tier, no n8n credential needed; reads `$env.GEMINI_API_KEY`). The build steps below describe the structural pattern using the n8n Anthropic node — adapt the system prompt and provider URL to whichever LLM you choose if you rebuild from scratch.

## Buyer pain this solves

Team leads who want daily visibility into what their dev team shipped without running standup. At $100 to $400 per gig on Fiverr, this is the entry-tier automation that moves volume.

## Concepts you will learn

- Schedule (Cron) trigger
- HTTP Request with auth
- Data transformation: aggregating arrays across multiple API calls
- LLM API call (single-shot, no tool use)
- Slack incoming webhook
- Postgres insert (the audit write)
- Error branch with a Slack alert

## Prerequisites

- GitHub Personal Access Token with `repo` or `public_repo` scope — create at https://github.com/settings/tokens
- A Slack incoming webhook URL — create at https://api.slack.com/apps → your app → Incoming Webhooks
- The list of repos you want scanned (format: `owner/name`)
- A Google AI Studio API key — get at [aistudio.google.com](https://aistudio.google.com/app/apikey) (free, no credit card)

## Build steps

### Step 1 — Create the workflow

1. n8n UI → Workflows → New.
2. Rename to `01-github-digest`.

### Step 2 — Credentials

Settings → Credentials → New. Create three:

- **GitHub (HTTP Header Auth)** — name: `GitHub PAT`. Header name: `Authorization`. Header value: `Bearer ghp_yourtokenhere`.
- **Slack Webhook (HTTP Header Auth, or just the URL)** — name: `Slack Webhook`. We will paste the URL directly into the HTTP node.
- **Postgres** — name: `Studio Postgres`. Host: `postgres`. Port: `5432`. Database: `n8n_studio`. User/pass from `.env`.

If you already created the Anthropic credential in Evening 0, that is the fourth one you need.

### Step 3 — Schedule trigger

Add **Schedule Trigger**. Mode: `Custom (Cron)`. Expression: `0 9 * * 1-5` (09:00 Monday through Friday). Leave deactivated while building; you will toggle live at the end.

For testing during the build, click **Execute Workflow** manually; the trigger is irrelevant to manual runs.

### Step 4 — Start-of-run audit write

Add **Postgres** node after the trigger.

- Credential: `Studio Postgres`
- Operation: `Execute Query`
- Query:
  ```sql
  insert into workflow_runs (workflow_key, trigger_kind, input_summary, status)
  values ('github-digest', 'cron', 'daily digest run', 'running')
  returning id;
  ```
- Keep the output; you will need the `id` later. Downstream nodes reference it as `{{ $('Postgres: start run').item.json.id }}`.

Rename this node to `Postgres: start run` (node sidebar, top).

### Step 5 — Fetch commits per repo

Add **Set** node named `Config`. Define:

- `repos` — collection (array of strings): your list, e.g. `["atifali-pm/zarpay", "atifali-pm/caseflow"]`
- `since_iso` — string, expression: `={{ $now.minus({days: 1}).startOf('day').toISO() }}`
- `until_iso` — string, expression: `={{ $now.startOf('day').toISO() }}`

Add **Split In Batches** node (batch size 1) wired from `Config` — iterates once per repo.

Inside the loop add **HTTP Request** node: `Fetch commits`.

- Method: GET
- URL: `={{ 'https://api.github.com/repos/' + $json.repos + '/commits?since=' + $('Config').item.json.since_iso + '&until=' + $('Config').item.json.until_iso }}`

Wait — since `repos` is an array, `Split In Batches` won't auto-iterate over it. Cleaner pattern: replace `Split In Batches` with a **Code** node that emits one item per repo:

```javascript
// Code node: fan out repos
const cfg = $input.first().json;
return cfg.repos.map(r => ({
  json: { repo: r, since_iso: cfg.since_iso, until_iso: cfg.until_iso }
}));
```

Then the HTTP URL becomes `={{ 'https://api.github.com/repos/' + $json.repo + '/commits?since=' + $json.since_iso + '&until=' + $json.until_iso }}`.

- Authentication: Generic Credential Type → HTTP Header Auth → `GitHub PAT`
- Send query parameters: off (we put them in the URL)
- Response: JSON

### Step 6 — Fetch PRs and issues per repo

Duplicate the `Fetch commits` node twice. Rename to:

- `Fetch PRs` — URL: `={{ 'https://api.github.com/repos/' + $json.repo + '/pulls?state=closed&sort=updated&direction=desc&per_page=20' }}`. Filter in the next step to those merged yesterday.
- `Fetch issues` — URL: `={{ 'https://api.github.com/repos/' + $json.repo + '/issues?state=open&sort=created&direction=desc&per_page=20&since=' + $json.since_iso }}`. The issues endpoint also returns PRs; filter them out.

Wire all three HTTP nodes to the same Code node output. Each processes every repo independently.

### Step 7 — Aggregate per-repo results

Add a **Code** node named `Summarize per repo`. Wire it so it receives the output of all three HTTP nodes for a given repo. The simplest way in n8n: use a **Merge** node in `Combine` mode keyed by `repo`, OR do the fan-out differently.

Simpler pattern (recommended): use **three separate Code nodes** after `Config` — one each for commits, PRs, and issues across ALL repos in a single JS loop with `fetch()`. Then merge their outputs.

Here is the simpler single Code node that replaces Steps 5 through 7:

```javascript
// Code node: fetch all three endpoints for all repos in one shot
const cfg = $input.first().json;
const token = 'Bearer ' + $credentials.githubPat.headerValue; // or pass via env
const since = cfg.since_iso;
const until = cfg.until_iso;

const results = [];
for (const repo of cfg.repos) {
  const headers = { Authorization: 'Bearer ' + $env.GITHUB_TOKEN, 'User-Agent': 'n8n-studio' };
  const [commits, prs, issues] = await Promise.all([
    fetch(`https://api.github.com/repos/${repo}/commits?since=${since}&until=${until}`, { headers }).then(r => r.json()),
    fetch(`https://api.github.com/repos/${repo}/pulls?state=closed&sort=updated&direction=desc&per_page=20`, { headers }).then(r => r.json()),
    fetch(`https://api.github.com/repos/${repo}/issues?state=open&sort=created&direction=desc&per_page=20&since=${since}`, { headers }).then(r => r.json())
  ]);
  const mergedPrs = (prs || []).filter(p => p.merged_at && p.merged_at >= since && p.merged_at < until);
  const realIssues = (issues || []).filter(i => !i.pull_request);
  results.push({
    repo,
    commits: (commits || []).map(c => ({ sha: c.sha.slice(0,7), msg: c.commit.message.split('\n')[0], author: c.commit.author.name })),
    prs: mergedPrs.map(p => ({ num: p.number, title: p.title, author: p.user.login })),
    issues: realIssues.map(i => ({ num: i.number, title: i.title, author: i.user.login }))
  });
}
return [{ json: { date: since.slice(0,10), repos: results } }];
```

Note: the Code node runtime in n8n has `fetch` available and you expose `GITHUB_TOKEN` to n8n by adding it to `docker-compose.yml` as an environment variable on the `n8n` service, then it becomes `$env.GITHUB_TOKEN` inside Code nodes. For prod we would use a proper credential; for the first workflow, env var is cleaner.

**Decision:** add `GITHUB_TOKEN: ${GITHUB_TOKEN}` under the `n8n` service `environment:` block in `docker-compose.yml`, then `docker compose up -d` to pick it up.

### Step 8 — Claude summary

Add **Anthropic** node after `Summarize per repo`.

- Credential: the Anthropic credential you made in Evening 0
- Operation: `Message a Model`
- Model: `claude-sonnet-4-6` (use the exact model ID surfaced in the node's dropdown at build time)
- Messages:
  - System: `You are a concise engineering manager summarizing a day of activity across repositories. Produce two parts: (1) a one-paragraph narrative (max 3 sentences) of the day's shipping momentum; (2) a bulleted list grouped by repo with the most noteworthy items. Be specific about what changed. Do not flatter or hedge.`
  - User: `={{ JSON.stringify($json, null, 2) }}`
- Max tokens: 700
- Temperature: 0.3

### Step 9 — Format for Slack

Add **Code** node named `Format Slack payload`:

```javascript
const summary = $input.first().json.message.content[0].text;
const date = $('Summarize per repo').item.json.date;
return [{
  json: {
    text: `*GitHub Digest for ${date}*\n\n${summary}`
  }
}];
```

### Step 10 — Post to Slack

Add **HTTP Request** node: `Post to Slack`.

- Method: POST
- URL: your Slack incoming webhook URL (or reference a credential)
- Body: JSON, content: `={{ { text: $json.text } }}`

### Step 11 — End-of-run audit writes

Add **Postgres** node: `Postgres: complete run`.

```sql
update workflow_runs
set completed_at = now(),
    status = 'ok',
    output_summary = $1,
    latency_ms = extract(epoch from (now() - started_at)) * 1000
where id = $2;
```

Bind parameters:

- `$1` = `={{ $('Format Slack payload').item.json.text.slice(0, 500) }}`
- `$2` = `={{ $('Postgres: start run').item.json.id }}`

Add another **Postgres** node: `Postgres: github_digests row`.

```sql
insert into github_digests (workflow_run_id, for_date, repos_scanned, commits_count, prs_count, issues_count, digest_markdown, slack_posted)
values ($1, $2, $3, $4, $5, $6, $7, true);
```

Bind from `Summarize per repo`:

- `$1` = `={{ $('Postgres: start run').item.json.id }}`
- `$2` = `={{ $('Summarize per repo').item.json.date }}`
- `$3` = `={{ $('Summarize per repo').item.json.repos.length }}`
- `$4` = `={{ $('Summarize per repo').item.json.repos.reduce((a,r)=>a+r.commits.length, 0) }}`
- `$5` = `={{ $('Summarize per repo').item.json.repos.reduce((a,r)=>a+r.prs.length, 0) }}`
- `$6` = `={{ $('Summarize per repo').item.json.repos.reduce((a,r)=>a+r.issues.length, 0) }}`
- `$7` = `={{ $('Claude summary').item.json.message.content[0].text }}`

### Step 12 — Error branch

Right-click any node → "Add Error Workflow" is one option, but simplest: turn on **Settings → Error Workflow** at the workflow level, OR add a `Postgres: log failure` node with `Always Output Data: false` and `Retry On Fail: false` connected via the red error-output port on the Claude node.

For this workflow, the cheap path:

- Open the workflow's **Settings** (three dots top-right)
- **Error workflow**: create a new workflow called `_error-handler` with a **Slack** node that posts `"Workflow {{$json.workflow.name}} failed: {{$json.execution.error.message}}"` to Slack. Save, then select it as the error handler for `01-github-digest`.

### Step 13 — Activate

Toggle the workflow to Active (top-right). It will now run on the cron schedule.

Test live: temporarily change the cron to `*/5 * * * *` (every 5 minutes) for one run, watch Slack, then revert to `0 9 * * 1-5` and save.

## Screenshots to capture (for portfolio)

1. **`01-canvas-all-green.png`** — full canvas after a successful run, every node green
2. **`02-gemini-call.png`** — `Gemini summary` node panel with URL/headers/output expanded
3. **`03-audit-rows.png`** — terminal `select` from `workflow_runs` showing status, latency, token_usage
4. **`04-digest-row.png`** — terminal `select` from `github_digests` showing repos/commits/PRs/issues counts
5. **`05-dashboard.png`** — live dashboard at http://localhost:3000 with the populated KPI tiles + recent run

Optional bonuses for stronger Upwork/LinkedIn hooks:
- The `Build audit SQL` Code node showing the CTE-based UPDATE+UPSERT pattern
- The `Fetch GitHub activity` Code node showing the parallel fetch with try/catch

If you have a Slack webhook later, capture a real digest message in a channel — replaces shot #4 in the recommended portfolio set.

Save raw PNGs to `screenshots/raw/`, promote the best ones to `screenshots/` (clean crops).

## Done when

- Manually executing the workflow end-to-end succeeds
- Slack receives a formatted digest message
- `select * from workflow_runs where workflow_key='github-digest' order by started_at desc limit 1;` shows status='ok'
- `select * from github_digests order by created_at desc limit 1;` shows a row with non-zero counts
- An induced failure (break the GitHub URL temporarily) writes `status='failed'` and posts a Slack alert via the error workflow

## Gotchas specific to this workflow

- **GitHub rate limits:** 5000 requests/hour authenticated, 60 unauthenticated. For 5 repos × 3 calls = 15 calls/day you are safe.
- **Commit list can be empty on Sundays/Mondays** (weekend). Don't fail the workflow on empty input; Claude should summarize "no activity" gracefully.
- **Timezone drift:** the `since_iso`/`until_iso` uses n8n's `$now`, which uses the container's timezone. Set `TZ` in `.env` to your timezone so "yesterday" means yesterday to you.
