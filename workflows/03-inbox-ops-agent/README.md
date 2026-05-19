# Workflow 3: Inbox Ops Agent

## What it does

A production-grade AI customer support triage workflow. New Gmail messages land in a Claude AI Agent node with four tools. The agent classifies the email, fetches customer context, searches the knowledge base, drafts a reply back into Gmail as a draft (never auto-sends), and files a Linear ticket if it is a bug report. Every step audits to Postgres. Failures post a Slack alert.

## Buyer pain this solves

Small SaaS teams with 50 to 150 support emails a day. The founder spends 2 hours reading and writing replies that all look similar. This workflow writes the first draft for them; they review and send in 20 minutes.

**Portfolio framing:** this is the piece that justifies "production-grade" pricing ($1,500 to $4,000 per engagement). Everything else on Fiverr at this keyword is a Google-Sheets demo.

## Concepts you will learn

- **AI Agent node with tool use** — the defining n8n feature vs. Zapier/Make. Tools are sub-workflows or nodes that the agent chooses to call.
- Gmail trigger + Gmail create-draft
- Agent memory (conversation context across tool calls within one run)
- Postgres as an agent tool (parameterized query returning JSON)
- Linear API integration
- Structured agent output with schema enforcement
- Full error propagation with dead-letter logging

## Prerequisites

- Anthropic credential (Evening 0)
- Postgres credential (Workflow 1)
- **Gmail OAuth2 credential** — requires a Google Cloud project with Gmail API enabled. See "Gmail OAuth setup" below.
- **Linear API key** — settings.linear.app → API → Personal API keys. Scope: read/write on issues.
- Slack webhook (Workflow 1)

### Gmail OAuth setup (one-time, 15 minutes)

1. Go to https://console.cloud.google.com/ → create a new project `n8n-studio` (or reuse one).
2. **APIs & Services → Library** → search "Gmail API" → Enable.
3. **APIs & Services → OAuth consent screen** → External → fill basics (app name `n8n-studio`, support email your email). Add yourself as a test user.
4. **APIs & Services → Credentials** → Create Credentials → OAuth 2.0 Client ID → Web application. Authorized redirect URI: `http://localhost:5678/rest/oauth2-credential/callback`. Save the Client ID + Secret.
5. In n8n → Credentials → New → Gmail OAuth2 API. Paste Client ID and Secret. Click "Connect my account". Approve. You should see "Account connected."

If you hit "app not verified," that's expected for a test project; your test-user email can still connect. Don't submit for verification; this is a local demo.

## Build steps

### Step 1 — Create the workflow

`03-inbox-ops-agent`.

### Step 2 — Gmail trigger

Add **Gmail Trigger** node.

- Credential: Gmail OAuth2
- Event: `Message Received`
- Poll times: every minute (for demo; reasonable for prod too)
- Filters: `Label IDs → INBOX`, optionally `Query → is:unread -from:me`

The trigger emits one item per new message with full Gmail payload (headers, body snippet, etc.).

### Step 3 — Start-of-run audit write

**Postgres**: `Postgres: start run`.

```sql
insert into workflow_runs (workflow_key, trigger_kind, input_summary, status, raw_payload)
values ('inbox-ops-agent', 'email', $1, 'running', $2)
returning id;
```

- `$1` = `={{ 'From: ' + $json.from.value[0].address + ' | Subj: ' + $json.subject }}`
- `$2` = `={{ JSON.stringify({id: $json.id, from: $json.from, subject: $json.subject, snippet: $json.snippet}) }}`

### Step 4 — Normalize the email

**Set** node: `Normalize email`. Fields:

- `source_email_id` — `={{ $('Gmail Trigger').item.json.id }}`
- `sender_email` — `={{ $('Gmail Trigger').item.json.from.value[0].address }}`
- `subject` — `={{ $('Gmail Trigger').item.json.subject }}`
- `body` — `={{ $('Gmail Trigger').item.json.text || $('Gmail Trigger').item.json.snippet }}`

### Step 5 — Build the four tool sub-workflows

Tools are separate workflows that the AI Agent node calls. Create each as its own workflow, save, then reference by ID in the main workflow's AI Agent tools config.

> **Pre-built JSONs in [sub-workflows/](sub-workflows/).** All four are authored and ready to import (Workflows → Import from File). On import n8n will prompt to remap two credentials — `Studio Postgres` for the two SQL tools, `Studio Gmail OAuth2` for the draft tool. The Linear tool reads `$env.LINEAR_API_KEY` and `$env.LINEAR_TEAM_ID` directly so no n8n credential is needed.
>
> | File | Purpose | Credential | Notable env |
> |---|---|---|---|
> | `tool_lookup_customer.json` | `SELECT` against `customers` by email | Studio Postgres | — |
> | `tool_search_kb.json` | Postgres FTS over `knowledge_base`, top 3 hits | Studio Postgres | — |
> | `tool_draft_reply.json` | Creates a Gmail draft, threaded via `source_email_id` | Studio Gmail OAuth2 | — |
> | `tool_file_bug_ticket.json` | Linear `issueCreate` GraphQL mutation | (none) | `LINEAR_API_KEY`, `LINEAR_TEAM_ID` |
>
> Each ends with a "Wrap result" Code node so the JSON the AI Agent sees is a clean, predictable shape. Test each sub-workflow standalone (manual Execute with pinned input) before wiring into the agent. The descriptions below are kept as the canonical spec — useful if you want to rebuild from scratch instead of importing.

#### Tool A — `tool_lookup_customer`

New workflow. **Execute Workflow Trigger** → expects input `{ email: string }`.

Add **Postgres** node:

```sql
select id, email, name, plan, created_at
from customers
where email = $1
limit 1;
```

Parameter `$1` = `={{ $json.email }}`.

Then a **Set** node that wraps the result:

- `customer_found` — `={{ $('Postgres').item.json !== undefined }}`
- `customer` — the full record

Save. Name it clearly so the agent description includes the name.

#### Tool B — `tool_search_kb`

New workflow. Execute Workflow Trigger expects `{ query: string }`.

**Postgres** node:

```sql
select id, title, body, tags,
       ts_rank(to_tsvector('english', title || ' ' || body), plainto_tsquery('english', $1)) as rank
from knowledge_base
where to_tsvector('english', title || ' ' || body) @@ plainto_tsquery('english', $1)
order by rank desc
limit 3;
```

Parameter `$1` = `={{ $json.query }}`.

Returns top 3 KB hits. The agent will read them and decide what to quote in the draft.

#### Tool C — `tool_draft_reply`

New workflow. Execute Workflow Trigger expects `{ to_email, subject, body_markdown, source_email_id }`.

**Gmail** node:

- Credential: Gmail OAuth2
- Resource: `Draft`
- Operation: `Create`
- To: `={{ $json.to_email }}`
- Subject: `={{ 'Re: ' + $json.subject }}`
- Message: `={{ $json.body_markdown }}`
- Options → In reply to: `={{ $json.source_email_id }}` (threads correctly)

Return the draft ID in the output so the agent knows success.

#### Tool D — `tool_file_bug_ticket`

New workflow. Execute Workflow Trigger expects `{ title, description, reporter_email }`.

**HTTP Request** node (Linear has an n8n node too but we'll use HTTP to show the pattern):

- Method: POST
- URL: `https://api.linear.app/graphql`
- Headers: `Authorization: {{ $env.LINEAR_API_KEY }}`, `Content-Type: application/json`
- Body (JSON):
  ```json
  {
    "query": "mutation($input: IssueCreateInput!) { issueCreate(input: $input) { success issue { id identifier url } } }",
    "variables": {
      "input": {
        "teamId": "YOUR_TEAM_ID",
        "title": "={{ $json.title }}",
        "description": "={{ $json.description }}\n\nReported by: {{ $json.reporter_email }}"
      }
    }
  }
  ```

Get your Linear `teamId` from: `curl -H 'Authorization: YOUR_KEY' -d '{"query":"{ teams { nodes { id name } } }"}' https://api.linear.app/graphql`.

Return the issue URL from the response.

### Step 6 — The AI Agent node

Back in the main `03-inbox-ops-agent` workflow. After `Normalize email`, add **AI Agent** node (labeled "Agent" in n8n).

- **Agent type:** Tools Agent
- **Chat Model:** Anthropic Chat Model child node → credential Anthropic, model `claude-sonnet-4-6`, temperature 0.2
- **Memory:** optional, leave default (ephemeral)
- **Tools:** add four `Workflow Tool` children, one per sub-workflow.
  - `lookup_customer` — workflow: `tool_lookup_customer`. Description: `Look up a customer by their email address. Returns their plan, name, and signup date if they exist in our system. Use this whenever you need to know who a user is before replying.`
  - `search_knowledge_base` — workflow: `tool_search_kb`. Description: `Search the help center for articles relevant to a query. Returns up to 3 articles with title and body. Use this to find official answers before drafting a reply.`
  - `draft_reply` — workflow: `tool_draft_reply`. Description: `Create a Gmail draft reply to the customer. Call this last, after you have gathered context and written a helpful response. Never auto-send; always create as a draft.`
  - `file_bug_ticket` — workflow: `tool_file_bug_ticket`. Description: `File a bug ticket in Linear. Only use this if the email clearly describes a bug, error, or unexpected behavior. Include steps to reproduce if the customer provided them.`

- **System prompt:**
  ```
  You are a customer support triage agent for a SaaS product. Your job, for each incoming support email:

  1. Read the email. Classify it as one of: billing, bug, feature_request, account, other.
  2. Call lookup_customer with the sender's email to get their plan and context.
  3. If the question is a how-to or usage question, call search_knowledge_base with a concise query derived from the email. Prefer the KB answer.
  4. If the email reports a bug (error, crash, unexpected behavior), call file_bug_ticket with a clear title and description.
  5. Always call draft_reply last. Write a reply that:
     - Greets the customer by name if known
     - Answers their question directly, quoting relevant KB content if applicable
     - Is 3 to 6 sentences max; professional, warm, not sycophantic
     - If you filed a bug ticket, mentions that the team has been notified

  At the end, return a JSON object:
  { "classification": string, "customer_id": string|null, "ticket_url": string|null, "draft_id": string }
  ```

- **User message:**
  ```
  From: {{ $json.sender_email }}
  Subject: {{ $json.subject }}

  Body:
  {{ $json.body }}
  ```

- **Return structured output:** enable if available; otherwise parse the final text in a Code node.

### Step 7 — Record inbox_runs

**Postgres**: `Postgres: save inbox_run`.

```sql
insert into inbox_runs (workflow_run_id, source_email_id, sender_email, subject, classification, customer_id, tools_called, draft_reply, ticket_url)
values ($1, $2, $3, $4, $5, $6, $7, $8, $9);
```

Parameters:

- `$1` = `={{ $('Postgres: start run').item.json.id }}`
- `$2` = `={{ $('Normalize email').item.json.source_email_id }}`
- `$3` = `={{ $('Normalize email').item.json.sender_email }}`
- `$4` = `={{ $('Normalize email').item.json.subject }}`
- `$5` = `={{ $('AI Agent').item.json.output.classification }}`
- `$6` = `={{ $('AI Agent').item.json.output.customer_id }}`
- `$7` = `={{ JSON.stringify($('AI Agent').item.json.intermediateSteps || []) }}` (agent tool trace)
- `$8` = `={{ $('AI Agent').item.json.output.draft_id || '' }}`
- `$9` = `={{ $('AI Agent').item.json.output.ticket_url || null }}`

### Step 8 — Add the Gmail label

**Gmail** node: `Gmail: add label ai-drafted`.

- Operation: Modify Labels
- Message ID: `={{ $('Normalize email').item.json.source_email_id }}`
- Labels to add: `ai-drafted` (create it in Gmail first via settings.gmail → Labels → Create, OR n8n can create it via the Create Label op)

### Step 9 — Complete the audit row

**Postgres** node: `Postgres: complete run`.

```sql
update workflow_runs
set completed_at = now(),
    status = 'ok',
    output_summary = $1,
    latency_ms = extract(epoch from (now() - started_at)) * 1000,
    token_usage = $2
where id = $3;
```

- `$1` = `={{ 'Classified as ' + $('AI Agent').item.json.output.classification + '; draft created' }}`
- `$2` = `={{ JSON.stringify($('AI Agent').item.json.tokenUsage || {}) }}`
- `$3` = `={{ $('Postgres: start run').item.json.id }}`

### Step 10 — Error branch

On the AI Agent node, enable **On Error: Continue (Error Output)**. Wire the red output port to:

1. **Postgres** node: `Postgres: log failure` — updates the workflow_runs row to status='failed' with the error message.
2. **HTTP Request** (Slack webhook) node: posts `"[inbox-ops-agent] Run failed for email from {{ sender }}: {{ error }}"`.

### Step 11 — Test with a real email

Send an email to the Gmail address connected to the credential. Examples:

- **Billing question:** "Hi, I noticed my invoice for March doubled. Can you check?" — agent should look up customer, pull "Billing cycle and invoices" KB article, draft explanation, no ticket filed.
- **Bug:** "Your app crashes when I click Export in Firefox 124. Expected a download, got a blank page." — agent should file a Linear ticket and mention it in the draft.
- **How-to:** "How do I enable 2FA?" — agent should pull the 2FA KB article and quote it.

Check Gmail for drafts (labeled `ai-drafted`), Linear for tickets, and:

```sql
select classification, customer_id, ticket_url, substring(draft_reply, 1, 80)
from inbox_runs
order by created_at desc limit 5;
```

## Screenshots to capture

1. Canvas view: full workflow with the AI Agent node + 4 tool children expanded
2. AI Agent system prompt (the "tools agent" panel)
3. A successful execution with the agent's intermediate steps visible (tool call trace)
4. A Gmail inbox view showing a drafted reply with the `ai-drafted` label
5. A Linear issue that the agent filed
6. Postgres query result showing `inbox_runs` with classification + tools_called populated
7. An induced failure: `status='failed'` row in `workflow_runs` and a Slack alert screenshot

## Done when

- New email → workflow triggers → draft appears in Gmail within ~60 seconds
- The draft is coherent and references the right KB article for how-to questions
- A bug email files a Linear ticket AND mentions it in the draft
- `inbox_runs` has a row with non-empty `tools_called` showing which tools the agent invoked
- Induced failure (e.g., revoke Anthropic key temporarily) writes status='failed' and posts Slack alert
- The Gmail label `ai-drafted` is applied to processed emails

## Gotchas specific to this workflow

- **Agent tool discovery:** the agent chooses tools based on the *description* you give the tool, not the tool's name. Write descriptions imperatively ("Use this when...") and specifically (what inputs, what outputs).
- **Structured output:** Claude sometimes omits fields. Wrap the "Save inbox_run" in a Code node that sets sensible defaults before inserting.
- **Gmail threading:** setting `In-Reply-To` header requires the raw Message-ID, not the Gmail internal ID. The Gmail node handles this when you use the `In reply to` option in draft creation.
- **Linear rate limits:** 1500 req/hour per key, plenty for this workflow. Still, batch if you ever scale up.
- **Agent cost:** a single run with 4 tool calls can easily burn 3,000 input tokens. At Claude Sonnet 4.6 pricing, a run is roughly $0.01. A buyer should budget $10/day for 1000 emails.
- **Never auto-send.** The whole point of creating a draft is human-in-the-loop. If a buyer asks for auto-send, push back: that is a different product and a different liability profile.
