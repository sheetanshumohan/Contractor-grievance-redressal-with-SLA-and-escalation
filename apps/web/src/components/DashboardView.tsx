import { useCallback, useEffect, useState } from 'react';
import { apiFetch, type DashboardSummary } from '../api/client';
import { formatIstDateTime } from '../lib/formatIst';

interface DashboardViewProps {
  onError: (message: string) => void;
}

export function DashboardView({ onError }: DashboardViewProps) {
  const [data, setData] = useState<DashboardSummary | null>(null);
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await apiFetch<DashboardSummary>('/api/dashboard');
      setData(res);
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Failed to load dashboard');
    } finally {
      setLoading(false);
    }
  }, [onError]);

  useEffect(() => {
    void load();
  }, [load]);

  if (loading) {
    return (
      <section className="card">
        <p className="muted">Loading dashboard metrics...</p>
      </section>
    );
  }

  if (!data) {
    return (
      <section className="card">
        <p className="empty-state">Dashboard data unavailable.</p>
      </section>
    );
  }

  const maxCategory = Math.max(1, ...data.openByCategory.map((c) => c.count));
  const bucketEntries = Object.entries(data.ageingBuckets) as Array<[string, number]>;
  const maxBucket = Math.max(1, ...bucketEntries.map(([, v]) => v));

  return (
    <div className="stack">
      <section className="card">
        <div className="card-header">
          <div>
            <h2>SLA &amp; Redressal Dashboard</h2>
            <div className="muted small">As of {formatIstDateTime(data.asOf)}</div>
          </div>
          <button type="button" className="btn-secondary" onClick={() => void load()}>
            Refresh
          </button>
        </div>

        <div className="kpi-grid">
          <div className="kpi-card">
            <div className="kpi-label">Total Open</div>
            <div className="kpi-value">{data.openByLevel.totalOpen}</div>
            <div className="muted small">
              L1: {data.openByLevel.level1} · L2: {data.openByLevel.level2} · L3:{' '}
              {data.openByLevel.level3}
            </div>
          </div>
          <div className="kpi-card">
            <div className="kpi-label">Avg Resolution Time</div>
            <div className="kpi-value">{data.averageResolutionTime.averageWorkingDays} WD</div>
            <div className="muted small">
              Across {data.averageResolutionTime.resolvedCount} resolved grievance(s)
            </div>
          </div>
          <div className="kpi-card">
            <div className="kpi-label">Breached (Past L3)</div>
            <div
              className="kpi-value"
              style={{ color: data.breachedCount > 0 ? '#dc2626' : '#0f172a' }}
            >
              {data.breachedCount}
            </div>
            <div className="muted small">Exceeded all SLA tiers</div>
          </div>
          <div className="kpi-card">
            <div className="kpi-label">Ack Overdue</div>
            <div
              className="kpi-value"
              style={{ color: data.ackOverdueCount > 0 ? '#b45309' : '#0f172a' }}
            >
              {data.ackOverdueCount}
            </div>
            <div className="muted small">Submitted past ackDeadline</div>
          </div>
          {data.satisfactionSummary && (
            <div className="kpi-card">
              <div className="kpi-label">Contractor Satisfaction</div>
              <div className="kpi-value">
                {data.satisfactionSummary.ratedCount > 0
                  ? `${data.satisfactionSummary.averageScore} / 5`
                  : '—'}
              </div>
              <div className="muted small">
                {data.satisfactionSummary.ratedCount} rating(s) at closure
              </div>
            </div>
          )}
        </div>
      </section>

      <div className="two-col">
        <section className="card">
          <h3>Open Grievances by Category</h3>
          <div className="bar-list">
            {data.openByCategory.map((item) => (
              <div key={item.category} className="bar-row">
                <div className="bar-label">
                  <span>{item.category}</span>
                  <strong>{item.count}</strong>
                </div>
                <div className="bar-track">
                  <div
                    className="bar-fill"
                    style={{ width: `${Math.round((item.count / maxCategory) * 100)}%` }}
                  />
                </div>
              </div>
            ))}
          </div>
        </section>

        <section className="card">
          <h3>Ageing Buckets (Working Days)</h3>
          <div className="bar-list">
            {bucketEntries.map(([bucket, count]) => (
              <div key={bucket} className="bar-row">
                <div className="bar-label">
                  <span>{bucket} working days</span>
                  <strong>{count}</strong>
                </div>
                <div className="bar-track">
                  <div
                    className={`bar-fill ${bucket === '30+' ? 'bar-danger' : bucket === '16-30' ? 'bar-warn' : ''}`}
                    style={{ width: `${Math.round((count / maxBucket) * 100)}%` }}
                  />
                </div>
              </div>
            ))}
          </div>
        </section>
      </div>

      <section className="card">
        <h3>Breach Rate per Officer</h3>
        {data.breachRatePerOfficer.length === 0 ? (
          <p className="empty-state">No officer assignments recorded yet.</p>
        ) : (
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Officer</th>
                  <th>Role</th>
                  <th>Handled</th>
                  <th>Ack Overdue</th>
                  <th>Escalated / Breached</th>
                  <th>Breach Rate</th>
                </tr>
              </thead>
              <tbody>
                {data.breachRatePerOfficer.map((o) => (
                  <tr key={o.officerId}>
                    <td>
                      <strong>{o.name}</strong>
                      <div className="muted small">{o.email}</div>
                    </td>
                    <td>{o.role.replace('_', ' ')}</td>
                    <td>{o.totalHandled}</td>
                    <td>{o.ackOverdue}</td>
                    <td>{o.breaches}</td>
                    <td>
                      <strong>{o.breachRate}%</strong>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
