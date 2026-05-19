# Workflow 2: Content Distribution Agent

## What it does

Accepts a blog post (via RSS new-item trigger or a webhook with `{url, title, body}`). An LLM reads the post and produces three platform-tuned variants in a single structured call:

- **Twitter/X thread** — 4 to 7 tweets, first tweet is the hook
- **LinkedIn post** — 150 to 250 words, professional tone, ends with a CTA
- **Newsletter blurb** — 3 to 5 sentences suitable for pasting into a weekly roundup

All three drafts land in `content_pieces` (Postgres) with status `drafted`. For a paying client you would also push to Buffer/Typefully/Notion; for the portfolio demo, Postgres + a review page is enough.

> **Shipped JSON:** [workflow.json](workflow.json) calls **Google Gemini 2.5 Flash** with a `responseSchema` for guaranteed valid JSON output (no fence-stripping, no prefill hack). Reads `$env.GEMINI_API_KEY` directly. The build steps below were originally written for the n8n Anthropic node and serve as a structural reference; adapt the LLM call section to whichever provider you choose if you rebuild from scratch.

## Buyer pain this solves

Solo content creators and small marketing teams spending 2 to 4 hours per week repurposing one blog post into three platforms. Typical Fiverr price for this tier: $300 to $800 per workflow.

## Concepts you will learn

- Webhook trigger (and RSS trigger as an alternative)
- Structured LLM output via JSON schema enforcement
- Parsing JSON output safely
- Multi-destination write (Postgres multiple-row insert vs. three inserts)
- Error handling for LLM output parsing failures

## Prerequisites

- Google AI Studio API key in `.env` as `GEMINI_API_KEY` (free tier, no credit card)
- Postgres credential (already configured in Workflow 1)
- Either a real RSS feed, or you will use the webhook variant below

## Build steps

### Step 1 — Create the workflow

n8n UI → Workflows → New → rename `02-content-distribution`.

### Step 2 — Trigger

**Option A — Webhook (simpler for testing):**

Add **Webhook** trigger node.

- HTTP method: POST
- Path: `content-distribute`
- Response mode: `Respond When Last Node Finishes`

After saving, n8n gives you two URLs: a Test URL (listens only while you're debugging in the editor) and a Production URL (only active when the workflow is activated). Note the Test URL; it's `http://localhost:5678/webhook-test/content-distribute`.

Expected input body:

```json
{
  "url": "https://example.com/blog/my-post",
  "title": "Why we rewrote our queue",
  "body": "Full markdown or plain text of the post..."
}
```

**Option B — RSS (for production):**

Add **RSS Feed Trigger**.

- URL: `{{ $env.RSS_FEED_URL }}`
- Poll interval: every 30 minutes

On each new item in the feed, the trigger emits one event with `title`, `link`, `content`, etc. Map those to `url`, `title`, `body` using a Set node.

For the build, use Option A (webhook); switch to RSS at the end.

### Step 3 — Start-of-run audit write

Add **Postgres** node: `Postgres: start run`.

```sql
insert into workflow_runs (workflow_key, trigger_kind, input_summary, status, raw_payload)
values ('content-distribution', 'webhook', $1, 'running', $2)
returning id;
```

Parameters:

- `$1` = `={{ 'Post: ' + $json.body.title }}` (or `$json.title` depending on trigger shape)
- `$2` = `={{ JSON.stringify($json) }}`

### Step 4 — Normalize input

Add **Set** node: `Normalize input`. Fields:

- `url` — `={{ $('Webhook').item.json.body.url }}`
- `title` — `={{ $('Webhook').item.json.body.title }}`
- `body` — `={{ $('Webhook').item.json.body.body }}`

This isolates trigger shape from Claude so you can swap trigger kinds later without touching the Claude call.

### Step 5 — Claude structured call

Add **Anthropic** node: `Claude: repurpose`.

- Credential: Anthropic
- Operation: `Message a Model`
- Model: `claude-sonnet-4-6`
- System prompt:
  ```
  You are a content strategist who repurposes long-form blog posts into three platform-tuned variants. You always return a single JSON object matching the schema: { "twitter_thread": string, "linkedin_post": string, "newsletter_blurb": string }. The twitter_thread is a single string with tweets separated by two newlines; tweets are <= 280 chars each. The linkedin_post is 150-250 words, professional, ending with a single question to drive engagement. The newsletter_blurb is 3-5 sentences.

  Do not include markdown code fences. Do not add commentary before or after the JSON. Return only the JSON object.
  ```
- User message:
  ```
  Title: {{ $json.title }}
  URL: {{ $json.url }}

  Post body:
  {{ $json.body }}
  ```
- Max tokens: 1500
- Temperature: 0.6
- Response format: enable "JSON" mode if the node surfaces the option. If not, the system prompt is sufficient.

### Step 6 — Parse the response

Add **Code** node: `Parse variants`.

```javascript
const raw = $input.first().json.message.content[0].text;
let parsed;
try {
  parsed = JSON.parse(raw);
} catch (e) {
  throw new Error('Claude returned non-JSON: ' + raw.slice(0, 200));
}
const required = ['twitter_thread', 'linkedin_post', 'newsletter_blurb'];
for (const k of required) {
  if (typeof parsed[k] !== 'string' || parsed[k].length < 20) {
    throw new Error(`Missing or too-short field: ${k}`);
  }
}
return [{ json: parsed }];
```

Throwing from a Code node flips the downstream red error path — we use that for the error branch.

### Step 7 — Persist variants

Add **Postgres** node: `Postgres: save content_pieces`.

```sql
insert into content_pieces (workflow_run_id, source_url, source_title, twitter_thread, linkedin_post, newsletter_blurb, status)
values ($1, $2, $3, $4, $5, $6, 'drafted');
```

Parameters:

- `$1` = `={{ $('Postgres: start run').item.json.id }}`
- `$2` = `={{ $('Normalize input').item.json.url }}`
- `$3` = `={{ $('Normalize input').item.json.title }}`
- `$4` = `={{ $('Parse variants').item.json.twitter_thread }}`
- `$5` = `={{ $('Parse variants').item.json.linkedin_post }}`
- `$6` = `={{ $('Parse variants').item.json.newsletter_blurb }}`

### Step 8 — Complete the audit row

Add **Postgres** node: `Postgres: complete run`.

```sql
update workflow_runs
set completed_at = now(),
    status = 'ok',
    output_summary = $1,
    latency_ms = extract(epoch from (now() - started_at)) * 1000,
    token_usage = $2
where id = $3;
```

Parameters:

- `$1` = `={{ 'Drafted 3 variants for: ' + $('Normalize input').item.json.title }}`
- `$2` = `={{ JSON.stringify({ model: 'claude-sonnet-4-6', input: $('Claude: repurpose').item.json.usage.input_tokens, output: $('Claude: repurpose').item.json.usage.output_tokens }) }}`
- `$3` = `={{ $('Postgres: start run').item.json.id }}`

### Step 9 — Error branch

On the `Parse variants` Code node, configure **Settings → Continue on Fail: true** is the wrong choice (we want the failure to branch). Instead: right-click the node and enable **On Error: Continue (Error Output)**. This adds a red output port.

Wire a **Postgres** node from the red port: `Postgres: log failure`.

```sql
update workflow_runs
set completed_at = now(),
    status = 'failed',
    error = $1,
    latency_ms = extract(epoch from (now() - started_at)) * 1000
where id = $2;
```

Parameters:

- `$1` = `={{ $json.error.message || 'unknown error' }}`
- `$2` = `={{ $('Postgres: start run').item.json.id }}`

Wire a **Slack** (HTTP Request) node from the red port to post the failure.

### Step 10 — Test with curl

Activate the workflow (top-right toggle). A reusable fixture lives at [test-payload.json](test-payload.json) — body is 950+ chars so it clears the Normalize step's 200-char minimum:

```bash
curl -X POST http://localhost:5678/webhook/content-distribute \
  -H 'Content-Type: application/json' \
  --data-binary @workflows/02-content-distribution/test-payload.json
```

Run from the repo root. While debugging in the editor, swap `/webhook/` for `/webhook-test/` to use the Test URL.

### Step 11 — Inspect

```sql
\c n8n_studio
select id, source_title, substring(twitter_thread, 1, 80), substring(linkedin_post, 1, 80)
from content_pieces
order by created_at desc
limit 1;
```

## Screenshots to capture

1. Canvas view, all nodes wired with error branch visible
2. The Claude node system prompt (full view)
3. Successful execution with JSON output expanded in Parse variants
4. A `content_pieces` row with all three variants populated
5. Example Twitter thread formatted, side-by-side LinkedIn post

## Done when

- POSTing a blog payload to the webhook returns 200
- `content_pieces` has a new row with non-empty values in all three variant columns
- `workflow_runs` has status='ok' and token_usage populated
- Intentionally passing a malformed Claude response (swap model to a tiny one with temperature=2 to produce bad JSON, or edit the Code node temporarily to throw) triggers the error path, writes status='failed', and posts to Slack

## Gotchas specific to this workflow

- **Claude sometimes wraps JSON in markdown fences** even when told not to. The Parse code node's first try is `JSON.parse(raw)`; if it fails, strip leading ` ```json` and trailing ` ``` ` and retry before throwing. Robust version of the parser:
  ```javascript
  const clean = raw.replace(/^```(?:json)?\s*/, '').replace(/\s*```$/, '').trim();
  parsed = JSON.parse(clean);
  ```
- **Webhook Test URL vs Production URL.** The Test URL only works while the editor is open on this workflow. The Production URL works when the workflow is Activated. Don't debug with the Production URL.
- **RSS trigger initial fire:** when you first enable it, n8n treats all existing items as "new." To avoid a flood, temporarily set the feed URL to an empty/test feed, activate once to mark state, then swap to the real URL.
