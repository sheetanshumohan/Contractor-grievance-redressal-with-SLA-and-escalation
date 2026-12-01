import { useCallback, useEffect, useState, type FormEvent } from 'react';
import {
  GRIEVANCE_CATEGORIES,
  apiFetch,
  type AdminAuditEntry,
  type AdminUserItem,
  type HolidayItem,
  type PackageItem,
  type RoutingRuleItem,
} from '../api/client';
import { formatIstDateTime } from '../lib/formatIst';

type AdminSubTab = 'routing' | 'holidays' | 'clock' | 'audit' | 'users' | 'packages';

interface AdminPanelProps {
  devMode: boolean;
  clockIst: string;
  clockMode: string;
  onClockChanged: () => void;
  onToast: (message: string, kind?: 'success' | 'error') => void;
}

export function AdminPanel({
  devMode,
  clockIst,
  clockMode,
  onClockChanged,
  onToast,
}: AdminPanelProps) {
  const [subTab, setSubTab] = useState<AdminSubTab>('routing');

  const [users, setUsers] = useState<AdminUserItem[]>([]);
  const [packages, setPackages] = useState<PackageItem[]>([]);
  const [rules, setRules] = useState<RoutingRuleItem[]>([]);
  const [officers, setOfficers] = useState<AdminUserItem[]>([]);
  const [holidays, setHolidays] = useState<HolidayItem[]>([]);
  const [auditEntries, setAuditEntries] = useState<AdminAuditEntry[]>([]);
  const [verifyResult, setVerifyResult] = useState<{
    valid: boolean;
    totalEntries: number;
    reason?: string;
  } | null>(null);

  // Routing form
  const [editPkgCode, setEditPkgCode] = useState('PKG-1');
  const [editCategory, setEditCategory] = useState<string>(GRIEVANCE_CATEGORIES[0]);
  const [editL1, setEditL1] = useState('');
  const [editL2, setEditL2] = useState('');
  const [editL3, setEditL3] = useState('');

  // Holiday form
  const [newHolidayDate, setNewHolidayDate] = useState('');
  const [newHolidayName, setNewHolidayName] = useState('');

  // Clock form
  const [fixedDateInput, setFixedDateInput] = useState('2026-12-04T17:00:00+05:30');
  const [busy, setBusy] = useState(false);

  const loadAll = useCallback(async () => {
    try {
      const [uRes, pRes, rRes, oRes, hRes, aRes] = await Promise.all([
        apiFetch<{ users: AdminUserItem[] }>('/api/admin/users'),
        apiFetch<{ packages: PackageItem[] }>('/api/packages'),
        apiFetch<{ rules: RoutingRuleItem[] }>('/api/admin/routing-rules'),
        apiFetch<{ officers: AdminUserItem[] }>('/api/admin/officers'),
        apiFetch<{ holidays: HolidayItem[] }>('/api/admin/holidays'),
        apiFetch<{ entries: AdminAuditEntry[] }>('/api/admin/audit?limit=100'),
      ]);
      setUsers(uRes.users);
      setPackages(pRes.packages);
      setRules(rRes.rules);
      setOfficers(oRes.officers);
      setHolidays(hRes.holidays);
      setAuditEntries(aRes.entries);

      const firstL1 = oRes.officers.find((o) => o.role === 'l1_officer');
      const firstL2 = oRes.officers.find((o) => o.role === 'l2_officer');
      const firstL3 = oRes.officers.find((o) => o.role === 'l3_officer');
      if (firstL1 && !editL1) setEditL1(firstL1.id);
      if (firstL2 && !editL2) setEditL2(firstL2.id);
      if (firstL3 && !editL3) setEditL3(firstL3.id);
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Failed to load admin data', 'error');
    }
  }, [editL1, editL2, editL3, onToast]);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  const officerName = (id: string) => officers.find((o) => o.id === id)?.name ?? id;
  const packageCodeById = (id: string) => packages.find((p) => p.id === id)?.code ?? id;

  const handleSaveRouting = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try {
      const res = await apiFetch<{ rule: RoutingRuleItem }>('/api/admin/routing-rules', {
        method: 'PUT',
        body: JSON.stringify({
          packageCode: editPkgCode,
          category: editCategory,
          l1OfficerId: editL1,
          l2OfficerId: editL2,
          l3OfficerId: editL3,
        }),
      });
      onToast(
        `Routing rule updated to version ${res.rule.version} (applies to new grievances only).`,
        'success',
      );
      await loadAll();
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Failed to update routing rule', 'error');
    } finally {
      setBusy(false);
    }
  };

  const handleAddHoliday = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try {
      await apiFetch('/api/admin/holidays', {
        method: 'POST',
        body: JSON.stringify({ date: newHolidayDate, name: newHolidayName.trim() }),
      });
      setNewHolidayDate('');
      setNewHolidayName('');
      onToast('Holiday added.', 'success');
      await loadAll();
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Failed to add holiday', 'error');
    } finally {
      setBusy(false);
    }
  };

  const handleDeleteHoliday = async (id: string) => {
    setBusy(true);
    try {
      await apiFetch(`/api/admin/holidays/${id}`, { method: 'DELETE' });
      onToast('Holiday deleted.', 'success');
      await loadAll();
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Failed to delete holiday', 'error');
    } finally {
      setBusy(false);
    }
  };

  const handleClockSet = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try {
      await apiFetch('/api/admin/clock/set', {
        method: 'POST',
        body: JSON.stringify({ date: fixedDateInput.trim() }),
      });
      onClockChanged();
      onToast('Test clock set.', 'success');
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Failed to set clock', 'error');
    } finally {
      setBusy(false);
    }
  };

  const handleClockJump = async (payload: { days?: number; hours?: number }, label: string) => {
    setBusy(true);
    try {
      await apiFetch('/api/admin/clock/jump', {
        method: 'POST',
        body: JSON.stringify(payload),
      });
      onClockChanged();
      onToast(`Jumped clock ${label}.`, 'success');
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Failed to jump clock', 'error');
    } finally {
      setBusy(false);
    }
  };

  const handleClockReset = async () => {
    setBusy(true);
    try {
      await apiFetch('/api/admin/clock/reset', { method: 'POST' });
      onClockChanged();
      onToast('Test clock reset to real time.', 'success');
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Failed to reset clock', 'error');
    } finally {
      setBusy(false);
    }
  };

  const handleVerifyAudit = async () => {
    setBusy(true);
    try {
      const res = await apiFetch<{ valid: boolean; totalEntries: number; reason?: string }>(
        '/api/admin/audit/verify',
      );
      setVerifyResult(res);
      onToast(`Audit chain verified (${res.totalEntries} entries).`, 'success');
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Audit verification failed', 'error');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="stack">
      <div className="nav-tabs">
        <button
          type="button"
          className={subTab === 'routing' ? 'nav-btn active' : 'nav-btn'}
          onClick={() => setSubTab('routing')}
        >
          Routing Table
        </button>
        <button
          type="button"
          className={subTab === 'holidays' ? 'nav-btn active' : 'nav-btn'}
          onClick={() => setSubTab('holidays')}
        >
          Holidays
        </button>
        {devMode && (
          <button
            type="button"
            className={subTab === 'clock' ? 'nav-btn active' : 'nav-btn'}
            onClick={() => setSubTab('clock')}
          >
            Test Clock (DEV)
          </button>
        )}
        <button
          type="button"
          className={subTab === 'audit' ? 'nav-btn active' : 'nav-btn'}
          onClick={() => setSubTab('audit')}
        >
          Audit Log
        </button>
        <button
          type="button"
          className={subTab === 'users' ? 'nav-btn active' : 'nav-btn'}
          onClick={() => setSubTab('users')}
        >
          Users
        </button>
        <button
          type="button"
          className={subTab === 'packages' ? 'nav-btn active' : 'nav-btn'}
          onClick={() => setSubTab('packages')}
        >
          Packages
        </button>
      </div>

      {subTab === 'routing' && (
        <section className="card stack">
          <div>
            <h2>Routing Table Editor</h2>
            <p className="muted">
              Note: Editing a routing rule creates a new version and applies to{' '}
              <strong>new grievances only</strong>. Existing grievances keep their original officer
              snapshot.
            </p>
          </div>

          <form onSubmit={(e) => void handleSaveRouting(e)} className="form-grid">
            <label>
              <span>Package</span>
              <select value={editPkgCode} onChange={(e) => setEditPkgCode(e.target.value)}>
                {packages.map((p) => (
                  <option key={p.id} value={p.code}>
                    {p.code}
                  </option>
                ))}
              </select>
            </label>
            <label>
              <span>Category</span>
              <select value={editCategory} onChange={(e) => setEditCategory(e.target.value)}>
                {GRIEVANCE_CATEGORIES.map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>
            </label>
            <label>
              <span>Level 1 Officer</span>
              <select value={editL1} onChange={(e) => setEditL1(e.target.value)} required>
                {officers
                  .filter((o) => o.role === 'l1_officer')
                  .map((o) => (
                    <option key={o.id} value={o.id}>
                      {o.name}
                    </option>
                  ))}
              </select>
            </label>
            <label>
              <span>Level 2 Officer</span>
              <select value={editL2} onChange={(e) => setEditL2(e.target.value)} required>
                {officers
                  .filter((o) => o.role === 'l2_officer')
                  .map((o) => (
                    <option key={o.id} value={o.id}>
                      {o.name}
                    </option>
                  ))}
              </select>
            </label>
            <label>
              <span>Level 3 Officer</span>
              <select value={editL3} onChange={(e) => setEditL3(e.target.value)} required>
                {officers
                  .filter((o) => o.role === 'l3_officer')
                  .map((o) => (
                    <option key={o.id} value={o.id}>
                      {o.name}
                    </option>
                  ))}
              </select>
            </label>
            <div style={{ alignSelf: 'end' }}>
              <button type="submit" disabled={busy}>
                Save New Rule Version
              </button>
            </div>
          </form>

          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Package</th>
                  <th>Category</th>
                  <th>L1 Officer</th>
                  <th>L2 Officer</th>
                  <th>L3 Officer</th>
                  <th>Version</th>
                </tr>
              </thead>
              <tbody>
                {rules.map((r) => (
                  <tr key={r._id}>
                    <td>{packageCodeById(r.packageId)}</td>
                    <td>{r.category}</td>
                    <td>{officerName(r.l1OfficerId)}</td>
                    <td>{officerName(r.l2OfficerId)}</td>
                    <td>{officerName(r.l3OfficerId)}</td>
                    <td>v{r.version}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}

      {subTab === 'holidays' && (
        <section className="card stack">
          <h2>Holiday List Editor</h2>
          <form onSubmit={(e) => void handleAddHoliday(e)} className="filters-bar">
            <input
              type="date"
              required
              value={newHolidayDate}
              onChange={(e) => setNewHolidayDate(e.target.value)}
            />
            <input
              type="text"
              required
              placeholder="Holiday name (e.g. Republic Day)"
              value={newHolidayName}
              onChange={(e) => setNewHolidayName(e.target.value)}
            />
            <button type="submit" disabled={busy}>
              Add Holiday
            </button>
          </form>

          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Date (IST)</th>
                  <th>Name</th>
                  <th>Year</th>
                  <th>Action</th>
                </tr>
              </thead>
              <tbody>
                {holidays.map((h) => (
                  <tr key={h.id}>
                    <td>
                      <strong>{h.date}</strong>
                    </td>
                    <td>{h.name}</td>
                    <td>{h.year}</td>
                    <td>
                      <button
                        type="button"
                        className="btn-danger"
                        disabled={busy}
                        onClick={() => void handleDeleteHoliday(h.id)}
                      >
                        Delete
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}

      {subTab === 'clock' && devMode && (
        <section className="card stack">
          <h2>Test Clock (DEV_MODE)</h2>
          <p className="muted">
            Current server time: <strong>{clockIst}</strong> (mode: <strong>{clockMode}</strong>)
          </p>

          <form onSubmit={(e) => void handleClockSet(e)} className="filters-bar">
            <input
              type="text"
              required
              value={fixedDateInput}
              onChange={(e) => setFixedDateInput(e.target.value)}
              placeholder="2026-12-04T17:00:00+05:30"
            />
            <button type="submit" disabled={busy}>
              Set Absolute Time
            </button>
          </form>

          <div className="row-actions">
            <button
              type="button"
              className="btn-secondary"
              disabled={busy}
              onClick={() => void handleClockJump({ hours: 2 }, '+2 hours')}
            >
              Jump +2 Hours
            </button>
            <button
              type="button"
              className="btn-secondary"
              disabled={busy}
              onClick={() => void handleClockJump({ days: 1 }, '+1 day')}
            >
              Jump +1 Day
            </button>
            <button
              type="button"
              className="btn-secondary"
              disabled={busy}
              onClick={() => void handleClockJump({ days: 7 }, '+1 week')}
            >
              Jump +1 Week
            </button>
            <button
              type="button"
              className="btn-danger"
              disabled={busy}
              onClick={() => void handleClockReset()}
            >
              Reset to Real Time
            </button>
          </div>
        </section>
      )}

      {subTab === 'audit' && (
        <section className="card stack">
          <div className="card-header">
            <h2>Audit Log Viewer</h2>
            <button type="button" disabled={busy} onClick={() => void handleVerifyAudit()}>
              Verify Hash Chain
            </button>
          </div>

          {verifyResult && (
            <div className={`toast ${verifyResult.valid ? 'success' : 'error'}`}>
              <span>
                {verifyResult.valid
                  ? `Hash chain VALID (${verifyResult.totalEntries} entries)`
                  : `Hash chain BROKEN: ${verifyResult.reason ?? 'Tampering detected'}`}
              </span>
            </div>
          )}

          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Seq</th>
                  <th>Time (IST)</th>
                  <th>Actor</th>
                  <th>Action</th>
                  <th>Entity</th>
                  <th>Change</th>
                </tr>
              </thead>
              <tbody>
                {auditEntries.map((a) => (
                  <tr key={a._id}>
                    <td>#{a.seq}</td>
                    <td>{formatIstDateTime(a.occurredAt)}</td>
                    <td>
                      {a.actorName} <span className="muted small">({a.actorRole})</span>
                    </td>
                    <td>{a.action}</td>
                    <td>
                      {a.entityType}
                      {a.isInternal && <span className="internal-badge">INTERNAL</span>}
                    </td>
                    <td>
                      {a.field}: {a.oldValue !== null ? `${JSON.stringify(a.oldValue)} → ` : ''}
                      <strong>{JSON.stringify(a.newValue)}</strong>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}

      {subTab === 'users' && (
        <section className="card">
          <h2>Users</h2>
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Name</th>
                  <th>Email</th>
                  <th>Role</th>
                  <th>Status</th>
                </tr>
              </thead>
              <tbody>
                {users.map((u) => (
                  <tr key={u.id}>
                    <td>
                      <strong>{u.name}</strong>
                    </td>
                    <td>{u.email}</td>
                    <td>{u.role}</td>
                    <td>{u.isActive ? 'Active' : 'Inactive'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}

      {subTab === 'packages' && (
        <section className="card">
          <h2>Road Packages</h2>
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Code</th>
                  <th>Name</th>
                  <th>Description</th>
                </tr>
              </thead>
              <tbody>
                {packages.map((p) => (
                  <tr key={p.id}>
                    <td>
                      <strong>{p.code}</strong>
                    </td>
                    <td>{p.name}</td>
                    <td>{p.description}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}
    </div>
  );
}
