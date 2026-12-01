import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { apiFetch, type AuthUser, type GrievanceDetailResponse } from '../api/client';
import { formatIstDateTime } from '../lib/formatIst';
import { StatusBadge } from './StatusBadge';

interface GrievanceDetailProps {
  grievanceId: string;
  user: AuthUser;
  onBack: () => void;
  onToast: (message: string, kind?: 'success' | 'error') => void;
}

export function GrievanceDetail({ grievanceId, user, onBack, onToast }: GrievanceDetailProps) {
  const [detail, setDetail] = useState<GrievanceDetailResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [replyText, setReplyText] = useState('');
  const [disputeReason, setDisputeReason] = useState('');
  const [showDisputeBox, setShowDisputeBox] = useState(false);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const data = await apiFetch<GrievanceDetailResponse>(`/api/grievances/${grievanceId}`);
      setDetail(data);
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Failed to load grievance detail', 'error');
    } finally {
      setLoading(false);
    }
  }, [grievanceId, onToast]);

  useEffect(() => {
    void load();
  }, [load]);

  const handleReply = async (e: FormEvent) => {
    e.preventDefault();
    if (!replyText.trim()) return;
    setBusy(true);
    try {
      await apiFetch(`/api/grievances/${grievanceId}/reply`, {
        method: 'POST',
        body: JSON.stringify({ message: replyText.trim() }),
      });
      setReplyText('');
      onToast('Reply submitted and SLA clock resumed.', 'success');
      await load();
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Failed to submit reply', 'error');
    } finally {
      setBusy(false);
    }
  };

  const handleAccept = async () => {
    setBusy(true);
    try {
      await apiFetch(`/api/grievances/${grievanceId}/accept`, { method: 'POST' });
      onToast('Resolution accepted and grievance closed.', 'success');
      await load();
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Failed to accept resolution', 'error');
    } finally {
      setBusy(false);
    }
  };

  const handleDispute = async (e: FormEvent) => {
    e.preventDefault();
    if (!disputeReason.trim()) return;
    setBusy(true);
    try {
      await apiFetch(`/api/grievances/${grievanceId}/dispute`, {
        method: 'POST',
        body: JSON.stringify({ reason: disputeReason.trim() }),
      });
      setDisputeReason('');
      setShowDisputeBox(false);
      onToast('Grievance disputed and reopened.', 'success');
      await load();
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Failed to dispute resolution', 'error');
    } finally {
      setBusy(false);
    }
  };

  const handleUploadPublicAttachment = async (file: File | undefined) => {
    if (!file) return;
    setBusy(true);
    try {
      const formData = new FormData();
      formData.append('visibility', 'public');
      formData.append('file', file);
      await apiFetch(`/api/grievances/${grievanceId}/attachments`, {
        method: 'POST',
        body: formData,
      });
      onToast(`Uploaded ${file.name}`, 'success');
      await load();
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Failed to upload attachment', 'error');
    } finally {
      setBusy(false);
    }
  };

  if (loading) {
    return (
      <section className="card">
        <p className="muted">Loading grievance details...</p>
      </section>
    );
  }

  if (!detail) {
    return (
      <section className="card">
        <button type="button" className="btn-secondary" onClick={onBack}>
          ← Back
        </button>
        <p className="empty-state">Grievance not found.</p>
      </section>
    );
  }

  const { grievance: g, messages, attachments, auditTrail } = detail;
  const isContractor = user.role === 'contractor';

  return (
    <div className="stack">
      <section className="card">
        <div className="card-header">
          <div>
            <button type="button" className="btn-ghost" onClick={onBack}>
              ← Back to list
            </button>
            <h2 style={{ marginTop: '0.5rem' }}>
              {g.number}: {g.subject}
            </h2>
          </div>
          <div className="row-actions">
            <span className="level-pill">Level {g.currentLevel}</span>
            <StatusBadge status={g.status} />
          </div>
        </div>

        <p>{g.description}</p>

        <dl className="meta-grid">
          <div>
            <dt>Category</dt>
            <dd>{g.category}</dd>
          </div>
          <div>
            <dt>Amount</dt>
            <dd>{g.amount !== null ? `₹${g.amount.toLocaleString('en-IN')}` : '—'}</dd>
          </div>
          <div>
            <dt>Reference</dt>
            <dd>{g.reference ?? '—'}</dd>
          </div>
          <div>
            <dt>Original Deadline</dt>
            <dd>{formatIstDateTime(g.originalDeadline)}</dd>
          </div>
          <div>
            <dt>Current Deadline</dt>
            <dd>
              <strong>{formatIstDateTime(g.currentDeadline)}</strong>
            </dd>
          </div>
          <div>
            <dt>Paused Working Days</dt>
            <dd>{g.totalPausedWorkingDays}</dd>
          </div>
          <div>
            <dt>Acknowledge Deadline</dt>
            <dd>{formatIstDateTime(g.ackDeadline)}</dd>
          </div>
          <div>
            <dt>Reopen Count</dt>
            <dd>{g.reopenCount}</dd>
          </div>
        </dl>
      </section>

      {isContractor && g.status === 'Awaiting contractor' && (
        <section className="card action-card">
          <h3>Officer Requested Information (Clock Paused)</h3>
          <form onSubmit={(e) => void handleReply(e)} className="stack">
            <textarea
              rows={3}
              required
              value={replyText}
              onChange={(e) => setReplyText(e.target.value)}
              placeholder="Enter your reply to resume review and restart the SLA clock..."
            />
            <div>
              <button type="submit" disabled={busy}>
                {busy ? 'Sending...' : 'Send Reply & Resume Clock'}
              </button>
            </div>
          </form>
        </section>
      )}

      {isContractor && g.status === 'Resolved' && (
        <section className="card action-card">
          <h3>Resolution Action Required</h3>
          <p className="muted">
            Accept to close this grievance, or dispute within 10 days to reopen it.
          </p>
          <div className="row-actions">
            <button type="button" disabled={busy} onClick={() => void handleAccept()}>
              Accept Resolution &amp; Close
            </button>
            <button
              type="button"
              className="btn-danger"
              disabled={busy}
              onClick={() => setShowDisputeBox((v) => !v)}
            >
              Dispute &amp; Reopen
            </button>
          </div>

          {showDisputeBox && (
            <form
              onSubmit={(e) => void handleDispute(e)}
              className="stack"
              style={{ marginTop: '1rem' }}
            >
              <textarea
                rows={3}
                required
                value={disputeReason}
                onChange={(e) => setDisputeReason(e.target.value)}
                placeholder="Explain why you are disputing the resolution..."
              />
              <div>
                <button type="submit" className="btn-danger" disabled={busy}>
                  Submit Dispute
                </button>
              </div>
            </form>
          )}
        </section>
      )}

      <section className="card">
        <h3>Public Thread</h3>
        {messages.length === 0 ? (
          <p className="empty-state">No messages yet.</p>
        ) : (
          <ul className="timeline">
            {messages.map((m) => (
              <li key={m.id} className="timeline-item">
                <div className="timeline-head">
                  <strong>{m.senderRole.replace('_', ' ')}</strong> ·{' '}
                  <span className="muted small">{m.kind}</span>
                  <span className="muted small">{formatIstDateTime(m.createdAt)}</span>
                </div>
                <p>{m.body}</p>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className="card">
        <div className="card-header">
          <h3>Attachments</h3>
          <label className="upload-btn">
            <span>Upload File</span>
            <input
              type="file"
              hidden
              accept=".pdf,.png,.jpg,.jpeg,.txt"
              onChange={(e) => void handleUploadPublicAttachment(e.target.files?.[0])}
            />
          </label>
        </div>
        {attachments.length === 0 ? (
          <p className="empty-state">No attachments.</p>
        ) : (
          <ul className="simple-list">
            {attachments.map((att) => (
              <li key={att.id}>
                <a
                  href={`/api/grievances/${g.id}/attachments/${att.id}`}
                  target="_blank"
                  rel="noreferrer"
                >
                  {att.filename}
                </a>{' '}
                <span className="muted small">
                  ({Math.ceil(att.sizeBytes / 1024)} KB · {formatIstDateTime(att.createdAt)})
                </span>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className="card">
        <h3>Status Timeline</h3>
        {auditTrail.length === 0 ? (
          <p className="empty-state">No audit events.</p>
        ) : (
          <ul className="timeline">
            {auditTrail.map((a) => (
              <li key={a.id} className="timeline-item">
                <div className="timeline-head">
                  <strong>{a.action}</strong> ({a.actorName})
                  <span className="muted small">{formatIstDateTime(a.occurredAt)}</span>
                </div>
                <div className="small">
                  {a.field}: {a.oldValue !== null ? `${String(a.oldValue)} → ` : ''}
                  <strong>{String(a.newValue)}</strong>
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
