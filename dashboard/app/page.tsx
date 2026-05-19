import { getStats, getRecentRuns, getTotals, type WorkflowKey } from '@/lib/db';

export const dynamic = 'force-dynamic';
export const revalidate = 0;

const WORKFLOW_LABELS: Record<WorkflowKey, string> = {
  'github-digest': 'GitHub Activity Digest',
  'content-distribution': 'Content Distribution Agent',
  'inbox-ops-agent': 'Inbox Ops Agent'
};

function formatLatency(ms: number | null): string {
  if (ms == null) return '—';
  if (ms < 1000) return `${Math.round(ms)} ms`;
  return `${(ms / 1000).toFixed(2)} s`;
}

function formatCost(usd: number | string | null): string {
  if (usd == null) return '$0.00';
  const n = typeof usd === 'string' ? Number(usd) : usd;
  if (Number.isNaN(n)) return '$0.00';
  if (n < 0.01) return `$${n.toFixed(4)}`;
  return `$${n.toFixed(2)}`;
}

function formatTimestamp(iso: string): string {
  const d = new Date(iso);
  return d.toLocaleString('en-US', {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false
  });
}

function successRate(ok: number, failed: number): string {
  const total = ok + failed;
  if (total === 0) return '—';
  return `${Math.round((ok / total) * 100)}%`;
}

export default async function DashboardPage() {
  const [stats, runs, totals] = await Promise.all([
    getStats().catch((e) => { console.error('getStats:', e); return []; }),
    getRecentRuns(20).catch((e) => { console.error('getRecentRuns:', e); return []; }),
    getTotals().catch((e) => { console.error('getTotals:', e); return { runs_24h: 0, runs_7d: 0, cost_7d: 0, failed_7d: 0 }; })
  ]);

  return (
    <main>
      <header className="page">
        <h1>n8n Agent Studio · Observability</h1>
        <span className="meta">workflow_runs · live · {new Date().toLocaleString('en-US', { hour: '2-digit', minute: '2-digit', hour12: false })}</span>
      </header>

      <div className="kpi-grid">
        <div className="kpi">
          <div className="label">Runs · last 24h</div>
          <div className="value">{totals.runs_24h}</div>
          <div className="sub">across all workflows</div>
        </div>
        <div className="kpi">
          <div className="label">Runs · last 7d</div>
          <div className="value">{totals.runs_7d}</div>
          <div className="sub">trailing week</div>
        </div>
        <div className="kpi">
          <div className="label">Failures · last 7d</div>
          <div className={`value ${totals.failed_7d > 0 ? 'error' : ''}`}>{totals.failed_7d}</div>
          <div className="sub">{totals.runs_7d > 0 ? `${Math.round((totals.failed_7d / totals.runs_7d) * 100)}% of all runs` : 'no runs yet'}</div>
        </div>
        <div className="kpi">
          <div className="label">Cost · last 7d</div>
          <div className="value">{formatCost(totals.cost_7d)}</div>
          <div className="sub">LLM tokens (Gemini free tier)</div>
        </div>
      </div>

      <div className="workflow-grid">
        {stats.map((s) => (
          <div className="wf-card" key={s.workflow_key}>
            <h2>{WORKFLOW_LABELS[s.workflow_key]}</h2>
            <div className="row"><span className="k">Runs · 24h</span><span className="v">{s.runs_24h}</span></div>
            <div className="row"><span className="k">Runs · 7d</span><span className="v">{s.runs_7d}</span></div>
            <div className="row"><span className="k">Runs · 30d</span><span className="v">{s.runs_30d}</span></div>
            <div className="row"><span className="k">Success rate · 7d</span><span className="v">{successRate(s.ok_7d, s.failed_7d)}</span></div>
            <div className="row"><span className="k">Avg latency · 7d</span><span className="v">{formatLatency(s.avg_latency_ms_7d)}</span></div>
            <div className="row"><span className="k">Cost · 7d</span><span className="v">{formatCost(s.cost_usd_7d)}</span></div>
          </div>
        ))}
      </div>

      <section className="recent">
        <h2>Recent runs</h2>
        {runs.length === 0 ? (
          <div className="empty">
            No runs yet. Trigger a workflow in n8n at <a href="http://localhost:5678" target="_blank" rel="noreferrer">localhost:5678</a> and refresh.
          </div>
        ) : (
          <table className="runs">
            <thead>
              <tr>
                <th>Started</th>
                <th>Workflow</th>
                <th>Status</th>
                <th style={{ textAlign: 'right' }}>Latency</th>
                <th style={{ textAlign: 'right' }}>Cost</th>
                <th>Error</th>
              </tr>
            </thead>
            <tbody>
              {runs.map((r) => (
                <tr key={r.id}>
                  <td>{formatTimestamp(r.started_at)}</td>
                  <td>{WORKFLOW_LABELS[r.workflow_key] ?? r.workflow_key}</td>
                  <td><span className={`status ${r.status}`}>{r.status}</span></td>
                  <td className="num">{formatLatency(r.latency_ms)}</td>
                  <td className="num">{formatCost(r.cost_usd)}</td>
                  <td style={{ color: r.error ? 'var(--error)' : 'var(--text-dim)', maxWidth: '320px', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                    {r.error ?? '—'}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>
    </main>
  );
}
