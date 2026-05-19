# Hands-On Build Log

Your marathon-day plan for building all three workflows. Each evening has a clear "Done when" bar so you can stop at any checkpoint and still have something shippable.

**Total wall-clock time:** ~15 hours split across evenings, or one long day if you push.

**Operating principle:** I prepped the scaffold so you spend your time in the n8n UI, not in config files. Every evening has a checklist and a "Done when" gate.

---

## Evening 0: Orient (1 to 2 hours)

Goal: n8n is running locally, you have logged in, you understand what a node, connection, credential, and trigger are. You built a trivial workflow end to end.

### Step 0.1 — Bring up the stack

```bash
cd /home/atif/projects/n8n-agent-studio
cp .env.example .env
```

Edit `.env` and set real values for:

- `N8N_ENCRYPTION_KEY` — generate with `openssl rand -hex 32`
- `POSTGRES_PASSWORD` — any long random string

Then:

```bash
docker compose up -d
docker compose logs -f n8n     # watch until you see "Editor is now accessible"
```

On first visit to http://localhost:5678 the UI redirects to `/setup` to create an owner account (email + password). If you ever need to re-onboard, run `docker exec n8n-studio n8n user-management:reset`.

Open http://localhost:5678. On first load n8n redirects to `/setup` to create an owner account; use any email and a password you will remember. This account lives in your local Postgres only.

**Verify Postgres schema loaded:**

```bash
docker compose exec postgres psql -U n8n -d n8n_studio -c "\dt"
```

You should see `workflow_runs`, `customers`, `knowledge_base`, `inbox_runs`, `content_pieces`, `github_digests`.

### Step 0.2 — Vocabulary tour (10 minutes, no clicks required)

Before you click anything, hold these five concepts:

1. **Workflow** — a canvas. Nodes wired together. A workflow has one or more *trigger* nodes.
2. **Node** — a box on the canvas. Runs one operation: HTTP request, database query, Slack message, Claude call, etc. Nodes have inputs (above) and outputs (below); you wire them top-to-bottom.
3. **Trigger** — the first node. Fires the workflow. Kinds: `Manual`, `Schedule (Cron)`, `Webhook`, `Email`, `RSS`, service-specific triggers (Gmail new email, GitHub push, etc.).
4. **Credential** — a reusable secret. You configure a credential once (e.g., "GitHub Personal Token"), then nodes reference it. Credentials are encrypted with `N8N_ENCRYPTION_KEY`.
5. **Execution** — one run of a workflow. n8n stores a full trace per execution: what each node received, what it produced, how long it took, any errors. This is the killer feature — you can debug any past run.

### Step 0.3 — Hello World workflow (20 minutes)

In the n8n UI, click "Create Workflow".

1. Rename it to `hello-world` (top left).
2. Add a **Manual Trigger** node. Click the canvas, then type "manual". Drop it on the canvas.
3. Add a **Set** node. Connect it to the Manual Trigger. In the Set node, add a field named `message` with value `Hello from n8n, Atif!`.
4. Click **Execute Workflow** (bottom right). The Set node should light up green.
5. Click the Set node to open its right panel and inspect the output. You just ran your first workflow.

Save with `Cmd/Ctrl+S`.

### Step 0.4 — Talk to the outside world (30 minutes)

Add a second workflow, `hello-http`:

1. **Schedule Trigger** every 1 minute (you will disable it later).
2. **HTTP Request** node: GET `https://ipinfo.io/json`.
3. **Set** node: extract `{{ $json.city }}` into a field named `city`.
4. **Code** node (JavaScript): `return [{ json: { greeting: 'Hello from ' + $input.first().json.city + '!' }}];`
5. Click Execute Workflow to run once. Confirm the output.
6. **Deactivate the Schedule Trigger** (top-right toggle on the workflow) so you don't spam ipinfo.

You have now used: trigger, HTTP, data transformation, code node. That is 80% of what any workflow does.

### Step 0.5 — LLM API key (5 minutes)

The shipped workflows call **Google Gemini 2.5 Flash** directly via the n8n HTTP Request node, reading `$env.GEMINI_API_KEY` from the container environment. No n8n credential is required for this path.

1. Get a key at [aistudio.google.com](https://aistudio.google.com/app/apikey) → "Get API key" (free tier, no credit card).
2. Paste it into `.env` next to `GEMINI_API_KEY=`.
3. `docker compose up -d` to push the new env into the n8n container.

**Done when:**

- `docker compose ps` shows both services healthy
- You can reach http://localhost:5678 and complete `/setup`
- `\dt` inside Postgres shows 6 tables
- You executed both `hello-world` and `hello-http` successfully
- `docker exec n8n-studio printenv GEMINI_API_KEY` returns a non-empty value

Save and close; take a break. Evening 1 starts fresh.

---

## Evening 1: Workflow 1 — GitHub Activity Digest (2 to 3 hours)

Follow [workflows/01-github-digest/README.md](workflows/01-github-digest/README.md).

**Done when:** you manually trigger the workflow, it fetches yesterday's activity across your configured repos, posts a formatted digest to Slack, and writes one row to `workflow_runs` and one row to `github_digests`.

---

## Evening 2: Workflow 2 — Content Distribution Agent (3 to 4 hours)

Follow [workflows/02-content-distribution/README.md](workflows/02-content-distribution/README.md).

**Done when:** you drop a blog URL into the webhook, Claude returns three variants (Twitter thread, LinkedIn post, newsletter blurb), all three land in `content_pieces`, and the workflow run is audited in `workflow_runs`.

---

## Evening 3–4: Workflow 3 — Inbox Ops Agent (5 to 7 hours)

Follow [workflows/03-inbox-ops-agent/README.md](workflows/03-inbox-ops-agent/README.md).

**Done when:** an email to the connected Gmail triggers the workflow, Claude classifies and drafts a reply using its four tools, the draft appears in Gmail, bugs file a Linear ticket, and every run writes both a `workflow_runs` row and an `inbox_runs` row. An induced failure writes `status='failed'` and posts a Slack alert.

---

## Evening 4.5: Dashboard (15 minutes)

The unified Next.js dashboard ships pre-built in `dashboard/`. Boot it once to confirm it sees your Postgres.

```bash
cd dashboard
cp .env.example .env.local
# Edit .env.local: paste the same POSTGRES_PASSWORD that's in /home/atif/projects/n8n-agent-studio/.env
npm install
npm run dev
# Open http://localhost:3000
```

If you've already run a workflow, you'll see KPIs and recent runs. If you haven't yet, you'll see the honest empty state ("No runs yet").

**Done when:** `localhost:3000` renders without error against your live Postgres.

---

## Evening 5: Polish and portfolio capture (2 to 3 hours)

1. **Export each workflow** — n8n UI → workflow → menu (three dots) → Download. Save into each workflow's folder as `workflow.json`.
2. **Capture screenshots** per workflow README's "Screenshots to capture" section. Save raw PNGs to `workflows/NN-name/screenshots/raw/`, cleaned-up portfolio-ready versions to `workflows/NN-name/screenshots/`.
3. **Promote the best five** into `docs/portfolio/` for Fiverr/Upwork upload.
4. **Git init and commit** (do not push yet; polish the README first).

```bash
cd /home/atif/projects/n8n-agent-studio
git init
git add .
git commit -m "Initial commit: three-workflow n8n agent studio"
```

**Done when:** three `workflow.json` files exist, five portfolio-ready screenshots sit in `docs/portfolio/`, git is initialized with a clean first commit.

---

## Common gotchas

1. **n8n can't reach your host machine.** Inside the n8n container, `localhost` is the container, not your Mac/Linux host. To talk to the host from n8n, use `host.docker.internal` (works out of the box on Docker Desktop). On native Linux Docker, add `extra_hosts: - "host.docker.internal:host-gateway"` to the `n8n` service in `docker-compose.yml` if you need it.

2. **Postgres credential from inside n8n.** Use host `postgres` (the compose service name), port `5432`, NOT `localhost:5451`. Port 5451 is only for your host to reach Postgres from outside the Docker network.

3. **Gmail OAuth on localhost.** Google OAuth requires `https` for most scopes or a verified redirect URI. For local dev, use http://localhost:5678/rest/oauth2-credential/callback and add it as an authorized redirect URI in your Google Cloud console. You may need to add your email as a test user.

4. **n8n credential vs env var.** Two paths for API keys: (a) per-node n8n credentials in the UI (good for OAuth flows like Gmail) or (b) container env vars exposed via `$env.X` from inside Code/HTTP nodes. The shipped workflows use env vars for Gemini/GitHub/Slack/Linear because env vars survive workflow JSON exports cleanly; only Gmail OAuth (Workflow 3) needs the n8n credential UI.

5. **Workflow JSON export drops credentials.** Expected and correct. Credentials are machine-specific; the JSON only stores credential *names*. When re-importing, n8n will prompt you to map credentials.

## Troubleshooting

| Symptom | Likely cause | Fix |
|---|---|---|
| n8n can't start, `encryption key mismatch` | `.env` changed after first boot | `docker compose down -v` (wipes data) and start over, OR restore original key |
| Schema not present in Postgres | containers came up once without init SQL | `docker compose down -v && docker compose up -d` |
| Gemini HTTP node returns 401/403 | `GEMINI_API_KEY` empty inside the container | regenerate at [aistudio.google.com](https://aistudio.google.com/app/apikey), paste in `.env`, `docker compose up -d` to refresh |
| Gemini HTTP node returns 429 with `limit: 0` | account not entitled to free tier on the model | switch to `gemini-2.5-flash` (current free tier) or use a different Google account |
| GitHub API returns 401/403 | PAT expired or missing `repo` scope | regenerate at github.com/settings/tokens, scope `repo` (or `public_repo` for public only) |
| Slack message never arrives | webhook URL wrong or channel disabled | test webhook with `curl -X POST $SLACK_WEBHOOK_URL -d '{"text":"test"}'` |
