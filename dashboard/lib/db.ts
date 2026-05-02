import { Pool, type PoolClient } from 'pg';

declare global {
  // eslint-disable-next-line no-var
  var __studioPool: Pool | undefined;
}

const pool =
  global.__studioPool ??
  new Pool({
    connectionString: process.env.DATABASE_URL,
    max: 5,
    idleTimeoutMillis: 30_000
  });

if (process.env.NODE_ENV !== 'production') global.__studioPool = pool;

export type WorkflowKey = 'github-digest' | 'content-distribution' | 'inbox-ops-agent';

export interface WorkflowStat {
  workflow_key: WorkflowKey;
  runs_24h: number;
  runs_7d: number;
  runs_30d: number;
  ok_7d: number;
  failed_7d: number;
  avg_latency_ms_7d: number | null;
  cost_usd_7d: number;
}

export interface RecentRun {
  id: string;
  workflow_key: WorkflowKey;
  started_at: string;
  completed_at: string | null;
  status: 'running' | 'ok' | 'failed';
  latency_ms: number | null;
  error: string | null;
  cost_usd: string | null;
}

const ALL_KEYS: WorkflowKey[] = ['github-digest', 'content-distribution', 'inbox-ops-agent'];

export async function getStats(): Promise<WorkflowStat[]> {
  const { rows } = await pool.query<WorkflowStat>(`
    SELECT
      workflow_key,
      count(*) FILTER (WHERE started_at > now() - interval '24 hours')::int  AS runs_24h,
      count(*) FILTER (WHERE started_at > now() - interval '7 days')::int    AS runs_7d,
      count(*) FILTER (WHERE started_at > now() - interval '30 days')::int   AS runs_30d,
      count(*) FILTER (WHERE status = 'ok'     AND started_at > now() - interval '7 days')::int AS ok_7d,
      count(*) FILTER (WHERE status = 'failed' AND started_at > now() - interval '7 days')::int AS failed_7d,
      avg(latency_ms)::numeric(10,1) FILTER (WHERE status = 'ok' AND started_at > now() - interval '7 days') AS avg_latency_ms_7d,
      coalesce(sum( (token_usage->>'cost_usd')::numeric )
        FILTER (WHERE started_at > now() - interval '7 days'), 0)::numeric(10,4) AS cost_usd_7d
    FROM workflow_runs
    WHERE workflow_key = ANY($1)
    GROUP BY workflow_key
  `, [ALL_KEYS]);

  const byKey = new Map(rows.map(r => [r.workflow_key, r]));
  return ALL_KEYS.map(k => byKey.get(k) ?? {
    workflow_key: k,
    runs_24h: 0,
    runs_7d: 0,
    runs_30d: 0,
    ok_7d: 0,
    failed_7d: 0,
    avg_latency_ms_7d: null,
    cost_usd_7d: 0
  });
}

export async function getRecentRuns(limit = 20): Promise<RecentRun[]> {
  const { rows } = await pool.query<RecentRun>(`
    SELECT
      id::text,
      workflow_key,
      started_at,
      completed_at,
      status,
      latency_ms,
      error,
      token_usage->>'cost_usd' AS cost_usd
    FROM workflow_runs
    ORDER BY started_at DESC
    LIMIT $1
  `, [limit]);
  return rows;
}

export async function getTotals(): Promise<{ runs_24h: number; runs_7d: number; cost_7d: number; failed_7d: number; }> {
  const { rows } = await pool.query<{ runs_24h: string; runs_7d: string; cost_7d: string; failed_7d: string; }>(`
    SELECT
      count(*) FILTER (WHERE started_at > now() - interval '24 hours') AS runs_24h,
      count(*) FILTER (WHERE started_at > now() - interval '7 days')   AS runs_7d,
      coalesce(sum( (token_usage->>'cost_usd')::numeric )
        FILTER (WHERE started_at > now() - interval '7 days'), 0)      AS cost_7d,
      count(*) FILTER (WHERE status = 'failed' AND started_at > now() - interval '7 days') AS failed_7d
    FROM workflow_runs
  `);
  const r = rows[0];
  return {
    runs_24h: Number(r.runs_24h),
    runs_7d: Number(r.runs_7d),
    cost_7d: Number(r.cost_7d),
    failed_7d: Number(r.failed_7d)
  };
}

export async function withClient<T>(fn: (c: PoolClient) => Promise<T>): Promise<T> {
  const c = await pool.connect();
  try { return await fn(c); } finally { c.release(); }
}
