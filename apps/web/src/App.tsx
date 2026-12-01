import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { apiFetch, type AuthUser, type HealthInfo } from './api/client';
import { AdminPanel } from './components/AdminPanel';
import { DashboardView } from './components/DashboardView';
import { GrievanceDetail } from './components/GrievanceDetail';
import { GrievanceList } from './components/GrievanceList';
import { NotificationsView } from './components/NotificationsView';
import { RaiseGrievanceForm } from './components/RaiseGrievanceForm';

type NavTab = 'list' | 'raise' | 'notifications' | 'detail' | 'dashboard' | 'admin';

interface ToastState {
  message: string;
  kind: 'success' | 'error';
}

export function App() {
  const [user, setUser] = useState<AuthUser | null>(null);
  const [authLoading, setAuthLoading] = useState(true);
  const [health, setHealth] = useState<HealthInfo | null>(null);
  const [unreadCount, setUnreadCount] = useState(0);

  const [tab, setTab] = useState<NavTab>('list');
  const [selectedGrievanceId, setSelectedGrievanceId] = useState<string | null>(null);
  const [toast, setToast] = useState<ToastState | null>(null);

  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [loginBusy, setLoginBusy] = useState(false);

  const showToast = useCallback((message: string, kind: 'success' | 'error' = 'error') => {
    setToast({ message, kind });
  }, []);

  const refreshHealth = useCallback(async () => {
    try {
      const h = await apiFetch<HealthInfo>('/health');
      setHealth(h);
    } catch {
      // ignore transient health poll errors
    }
  }, []);

  const refreshUnread = useCallback(async () => {
    try {
      const res = await apiFetch<{ unreadCount: number }>('/api/notifications/unread-count');
      setUnreadCount(res.unreadCount);
    } catch {
      // ignore if logged out
    }
  }, []);

  useEffect(() => {
    void refreshHealth();
    const timer = window.setInterval(() => void refreshHealth(), 15_000);
    return () => window.clearInterval(timer);
  }, [refreshHealth]);

  useEffect(() => {
    void apiFetch<{ user: AuthUser }>('/api/auth/me')
      .then((res) => {
        setUser(res.user);
        void refreshUnread();
      })
      .catch(() => {
        setUser(null);
      })
      .finally(() => {
        setAuthLoading(false);
      });
  }, [refreshUnread]);

  const handleLogin = async (e: FormEvent) => {
    e.preventDefault();
    setLoginBusy(true);
    setToast(null);
    try {
      const res = await apiFetch<{ user: AuthUser }>('/api/auth/login', {
        method: 'POST',
        body: JSON.stringify({ email: email.trim(), password }),
      });
      setUser(res.user);
      setTab('list');
      setSelectedGrievanceId(null);
      setPassword('');
      void refreshUnread();
      showToast(`Signed in as ${res.user.name}`, 'success');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Login failed', 'error');
    } finally {
      setLoginBusy(false);
    }
  };

  const handleLogout = async () => {
    try {
      await apiFetch('/api/auth/logout', { method: 'POST' });
    } finally {
      setUser(null);
      setUnreadCount(0);
      setSelectedGrievanceId(null);
      setTab('list');
    }
  };

  const openGrievance = (id: string) => {
    setSelectedGrievanceId(id);
    setTab('detail');
  };

  return (
    <div className="app-shell">
      <header className="top-bar">
        <div className="top-bar-inner">
          <div>
            <h1 className="brand-title">Contractor Grievance Redressal Portal</h1>
            <p className="brand-sub">NH Road Project · SLA &amp; Automatic Escalation</p>
          </div>
          <div className="top-bar-right">
            {health && (
              <div className="clock-pill" title={`Clock mode: ${health.clock.mode}`}>
                <span className="clock-label">IST:</span> {health.clock.ist}
                {health.clock.mode !== 'real' && (
                  <span className="clock-mode">({health.clock.mode})</span>
                )}
              </div>
            )}
            {user && (
              <div className="user-pill">
                <span>
                  {user.name} <em className="role-tag">{user.role.replace('_', ' ')}</em>
                </span>
                <button type="button" className="btn-ghost" onClick={() => void handleLogout()}>
                  Logout
                </button>
              </div>
            )}
          </div>
        </div>
      </header>

      <main className="main-content">
        {toast && (
          <div className={`toast ${toast.kind}`} role="alert">
            <span>{toast.message}</span>
            <button type="button" className="toast-close" onClick={() => setToast(null)}>
              ×
            </button>
          </div>
        )}

        {authLoading ? (
          <section className="card">
            <p className="muted">Checking session...</p>
          </section>
        ) : !user ? (
          <section className="card login-card">
            <h2>Sign In</h2>
            <p className="muted">Enter your portal credentials to continue.</p>
            <form onSubmit={(e) => void handleLogin(e)} className="stack">
              <label>
                <span>Email</span>
                <input
                  type="email"
                  required
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="contractor1@apex.in"
                />
              </label>
              <label>
                <span>Password</span>
                <input
                  type="password"
                  required
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="••••••••"
                />
              </label>
              <button type="submit" disabled={loginBusy}>
                {loginBusy ? 'Signing in...' : 'Sign In'}
              </button>
            </form>
          </section>
        ) : (
          <>
            <nav className="nav-tabs" aria-label="Primary navigation">
              <button
                type="button"
                className={tab === 'list' || tab === 'detail' ? 'nav-btn active' : 'nav-btn'}
                onClick={() => setTab('list')}
              >
                {user.role === 'contractor'
                  ? 'My Grievances'
                  : user.role === 'admin'
                    ? 'All Grievances'
                    : 'Assigned Queue'}
              </button>

              {user.role === 'contractor' && (
                <button
                  type="button"
                  className={tab === 'raise' ? 'nav-btn active' : 'nav-btn'}
                  onClick={() => setTab('raise')}
                >
                  + Raise Grievance
                </button>
              )}

              {user.role !== 'contractor' && (
                <button
                  type="button"
                  className={tab === 'dashboard' ? 'nav-btn active' : 'nav-btn'}
                  onClick={() => setTab('dashboard')}
                >
                  Dashboard
                </button>
              )}

              {user.role === 'admin' && (
                <button
                  type="button"
                  className={tab === 'admin' ? 'nav-btn active' : 'nav-btn'}
                  onClick={() => setTab('admin')}
                >
                  Admin
                </button>
              )}

              <button
                type="button"
                className={tab === 'notifications' ? 'nav-btn active' : 'nav-btn'}
                onClick={() => setTab('notifications')}
              >
                Notifications {unreadCount > 0 && <span className="count-pill">{unreadCount}</span>}
              </button>
            </nav>

            {tab === 'list' && (
              <GrievanceList
                title={
                  user.role === 'contractor'
                    ? 'My Company Grievances'
                    : user.role === 'admin'
                      ? 'All Project Grievances'
                      : 'Assigned Grievances'
                }
                isOfficer={user.role !== 'contractor'}
                onSelect={openGrievance}
                onError={(msg) => showToast(msg, 'error')}
              />
            )}

            {tab === 'raise' && user.role === 'contractor' && (
              <RaiseGrievanceForm
                onSuccess={(g) => {
                  showToast(`Grievance ${g.number} created (Level ${g.currentLevel})`, 'success');
                  void refreshUnread();
                  openGrievance(g.id);
                }}
                onError={(msg) => showToast(msg, 'error')}
              />
            )}

            {tab === 'detail' && selectedGrievanceId && (
              <GrievanceDetail
                grievanceId={selectedGrievanceId}
                user={user}
                onBack={() => setTab('list')}
                onToast={showToast}
              />
            )}

            {tab === 'notifications' && (
              <NotificationsView
                onCountChanged={() => void refreshUnread()}
                onOpenGrievance={openGrievance}
                onError={(msg) => showToast(msg, 'error')}
              />
            )}

            {tab === 'dashboard' && user.role !== 'contractor' && (
              <DashboardView onError={(msg) => showToast(msg, 'error')} />
            )}

            {tab === 'admin' && user.role === 'admin' && (
              <AdminPanel
                devMode={Boolean(health?.devMode)}
                clockIst={health?.clock.ist ?? '—'}
                clockMode={health?.clock.mode ?? 'real'}
                onClockChanged={() => void refreshHealth()}
                onToast={showToast}
              />
            )}
          </>
        )}
      </main>
    </div>
  );
}
