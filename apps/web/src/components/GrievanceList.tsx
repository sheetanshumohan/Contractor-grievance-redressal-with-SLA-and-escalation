import { useCallback, useEffect, useState } from 'react';
import {
  GRIEVANCE_CATEGORIES,
  GRIEVANCE_STATUSES,
  apiFetch,
  type GrievanceItem,
} from '../api/client';
import { formatIstDateTime } from '../lib/formatIst';
import { StatusBadge } from './StatusBadge';

interface GrievanceListProps {
  title: string;
  isOfficer?: boolean;
  onSelect: (id: string) => void;
  onError: (message: string) => void;
}

export function GrievanceList({ title, isOfficer = false, onSelect, onError }: GrievanceListProps) {
  const [grievances, setGrievances] = useState<GrievanceItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [statusFilter, setStatusFilter] = useState('');
  const [categoryFilter, setCategoryFilter] = useState('');
  const [search, setSearch] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const params = new URLSearchParams();
      if (statusFilter) params.set('status', statusFilter);
      if (categoryFilter) params.set('category', categoryFilter);
      const query = params.toString() ? `?${params.toString()}` : '';
      const res = await apiFetch<{ grievances: GrievanceItem[] }>(`/api/grievances${query}`);
      setGrievances(res.grievances);
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Failed to load grievances');
    } finally {
      setLoading(false);
    }
  }, [statusFilter, categoryFilter, onError]);

  useEffect(() => {
    void load();
  }, [load]);

  const filtered = grievances.filter((g) => {
    if (!search.trim()) return true;
    const q = search.trim().toLowerCase();
    return g.number.toLowerCase().includes(q) || g.subject.toLowerCase().includes(q);
  });

  return (
    <section className="card">
      <div className="card-header">
        <h2>{title}</h2>
        <div className="row-actions">
          <a href="/api/grievances/export.xlsx" className="upload-btn btn-secondary">
            Export Excel (.xlsx)
          </a>
          <button type="button" className="btn-secondary" onClick={() => void load()}>
            Refresh
          </button>
        </div>
      </div>

      <div className="filters-bar">
        <input
          type="search"
          placeholder="Search number or subject..."
          value={search}
          onChange={(e) => setSearch(e.target.value)}
        />
        <select value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)}>
          <option value="">All Statuses</option>
          {GRIEVANCE_STATUSES.map((s) => (
            <option key={s} value={s}>
              {s}
            </option>
          ))}
        </select>
        <select value={categoryFilter} onChange={(e) => setCategoryFilter(e.target.value)}>
          <option value="">All Categories</option>
          {GRIEVANCE_CATEGORIES.map((c) => (
            <option key={c} value={c}>
              {c}
            </option>
          ))}
        </select>
      </div>

      {loading ? (
        <p className="muted">Loading grievances...</p>
      ) : filtered.length === 0 ? (
        <p className="empty-state">No grievances match the current filters.</p>
      ) : (
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Number</th>
                <th>Subject</th>
                <th>Category</th>
                <th>Level</th>
                <th>Status</th>
                <th>SLA</th>
                <th>Original Deadline</th>
                <th>Current Deadline</th>
              </tr>
            </thead>
            <tbody>
              {filtered.map((g) => {
                const isClosedOrResolved = g.status === 'Resolved' || g.status === 'Closed';
                const isPaused = g.status === 'Awaiting contractor';
                const rem = g.slaRemainingWorkingDays;
                const isOverdue =
                  !isClosedOrResolved &&
                  !isPaused &&
                  (g.breached || (typeof rem === 'number' && rem < 0));

                return (
                  <tr
                    key={g.id}
                    className={`clickable-row ${isOverdue ? 'overdue-row' : ''}`}
                    onClick={() => onSelect(g.id)}
                  >
                    <td>
                      <strong>{g.number}</strong>
                    </td>
                    <td>{g.subject}</td>
                    <td>{g.category}</td>
                    <td>L{g.currentLevel}</td>
                    <td>
                      <StatusBadge status={g.status} />
                      {isOfficer && g.ackOverdue && (
                        <span
                          className="status-badge badge-ack-overdue"
                          style={{ marginLeft: '0.35rem' }}
                        >
                          Acknowledgement overdue
                        </span>
                      )}
                    </td>
                    <td>
                      {isClosedOrResolved ? (
                        <span className="muted small">Done</span>
                      ) : isPaused ? (
                        <span className="sla-pill sla-paused">Paused</span>
                      ) : isOverdue ? (
                        <span className="sla-pill sla-overdue">OVERDUE</span>
                      ) : typeof rem === 'number' ? (
                        <span className={`sla-pill ${rem <= 1 ? 'sla-warn' : 'sla-ok'}`}>
                          {rem} WD left
                        </span>
                      ) : (
                        '—'
                      )}
                    </td>
                    <td>{formatIstDateTime(g.originalDeadline)}</td>
                    <td>{formatIstDateTime(g.currentDeadline)}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
