import { useEffect, useState } from 'react';

interface HealthResponse {
  status: 'ok' | 'degraded';
  service: string;
  replica: string;
  db: string;
  timezone: string;
  clock: {
    mode: string;
    now: string;
    ist: string;
  };
}

export function App() {
  const [health, setHealth] = useState<HealthResponse | null>(null);
  const [error, setError] = useState<string | null>(null);

  const loadHealth = async () => {
    try {
      setError(null);
      const res = await fetch('/health', { credentials: 'include' });
      const data = (await res.json()) as HealthResponse;
      setHealth(data);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to fetch /health');
    }
  };

  useEffect(() => {
    void loadHealth();
  }, []);

  return (
    <main className="container">
      <header className="header">
        <h1>Contractor Grievance Redressal Portal</h1>
        <p className="subtitle">Highway Project SLA &amp; Escalation Management System</p>
      </header>

      <section className="card">
        <div className="card-header">
          <h2>System Health</h2>
          <button type="button" onClick={() => void loadHealth()}>
            Refresh
          </button>
        </div>

        {error && <p className="error">Error: {error}</p>}

        {health ? (
          <dl className="status-grid">
            <dt>Status</dt>
            <dd>
              <span className={`badge ${health.status}`}>{health.status.toUpperCase()}</span>
            </dd>
            <dt>Database</dt>
            <dd>{health.db}</dd>
            <dt>API Replica</dt>
            <dd>{health.replica}</dd>
            <dt>Timezone</dt>
            <dd>{health.timezone}</dd>
            <dt>Clock Mode</dt>
            <dd>{health.clock.mode}</dd>
            <dt>Server Time (IST)</dt>
            <dd>{health.clock.ist}</dd>
          </dl>
        ) : (
          !error && <p>Checking API status...</p>
        )}
      </section>
    </main>
  );
}
