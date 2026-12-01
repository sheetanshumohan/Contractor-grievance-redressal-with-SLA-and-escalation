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

  // Officer action states
  const [infoRequestText, setInfoRequestText] = useState('');
  const [resolveReplyText, setResolveReplyText] = useState('');
  const [internalNoteText, setInternalNoteText] = useState('');
  const [ratingScore, setRatingScore] = useState(5);
  const [ratingComment, setRatingComment] = useState('');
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

  const handleOfficerSimpleAction = async (
    endpoint: 'acknowledge' | 'start-review',
    label: string,
  ) => {
    setBusy(true);
    try {
      await apiFetch(`/api/grievances/${grievanceId}/${endpoint}`, { method: 'POST' });
      onToast(`Grievance ${label}.`, 'success');
      await load();
    } catch (err) {
      onToast(err instanceof Error ? err.message : `Failed to ${label}`, 'error');
    } finally {
      setBusy(false);
    }
  };

  const handleRequestInfo = async (e: FormEvent) => {
    e.preventDefault();
    if (!infoRequestText.trim()) return;
    setBusy(true);
    try {
      await apiFetch(`/api/grievances/${grievanceId}/request-info`, {
        method: 'POST',
        body: JSON.stringify({ message: infoRequestText.trim() }),
      });
      setInfoRequestText('');
      onToast('Information requested; SLA clock paused.', 'success');
      await load();
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Failed to request info', 'error');
    } finally {
      setBusy(false);
    }
  };

  const handleResolve = async (e: FormEvent) => {
    e.preventDefault();
    if (!resolveReplyText.trim()) return;
    setBusy(true);
    try {
      await apiFetch(`/api/grievances/${grievanceId}/resolve`, {
        method: 'POST',
        body: JSON.stringify({ reply: resolveReplyText.trim() }),
      });
      setResolveReplyText('');
      onToast('Grievance resolved.', 'success');
      await load();
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Failed to resolve grievance', 'error');
    } finally {
      setBusy(false);
    }
  };

  const handleAddInternalNote = async (e: FormEvent) => {
    e.preventDefault();
    if (!internalNoteText.trim()) return;
    setBusy(true);
    try {
      await apiFetch(`/api/grievances/${grievanceId}/internal-notes`, {
        method: 'POST',
        body: JSON.stringify({ body: internalNoteText.trim() }),
      });
      setInternalNoteText('');
      onToast('Internal note saved.', 'success');
      await load();
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Failed to save internal note', 'error');
    } finally {
      setBusy(false);
    }
  };

  const handleUploadAttachment = async (
    file: File | undefined,
    visibility: 'public' | 'internal',
  ) => {
    if (!file) return;
    setBusy(true);
    try {
      const formData = new FormData();
      formData.append('visibility', visibility);
      formData.append('file', file);
      await apiFetch(`/api/grievances/${grievanceId}/attachments`, {
        method: 'POST',
        body: formData,
      });
      onToast(`Uploaded ${file.name} (${visibility})`, 'success');
      await load();
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Failed to upload attachment', 'error');
    } finally {
      setBusy(false);
    }
  };

  const handleSubmitRating = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try {
      await apiFetch(`/api/grievances/${grievanceId}/rate`, {
        method: 'POST',
        body: JSON.stringify({
          score: ratingScore,
          comment: ratingComment.trim() || undefined,
        }),
      });
      setRatingComment('');
      onToast('Thank you! Satisfaction rating saved.', 'success');
      await load();
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Failed to submit rating', 'error');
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

  const { grievance: g, messages, attachments, auditTrail, internalNotes } = detail;
  const isContractor = user.role === 'contractor';
  const isOfficer =
    user.role === 'l1_officer' || user.role === 'l2_officer' || user.role === 'l3_officer';
  const canSeeInternal = !isContractor;

  const publicAttachments = attachments.filter((a) => a.visibility === 'public');
  const internalAttachments = attachments.filter((a) => a.visibility === 'internal');

  const rem = g.slaRemainingWorkingDays;
  const isClosedOrResolved = g.status === 'Resolved' || g.status === 'Closed';
  const isPaused = g.status === 'Awaiting contractor';
  const isOverdue =
    !isClosedOrResolved && !isPaused && (g.breached || (typeof rem === 'number' && rem < 0));

  return (
    <div className="stack">
      <section className={`card ${isOverdue ? 'overdue-card' : ''}`}>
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
            <a
              href={`/api/grievances/${g.id}/acknowledgement.pdf`}
              className="upload-btn btn-secondary"
              target="_blank"
              rel="noreferrer"
            >
              Acknowledgement PDF
            </a>
            {!isClosedOrResolved && (
              <span
                className={`sla-pill ${
                  isPaused
                    ? 'sla-paused'
                    : isOverdue
                      ? 'sla-overdue'
                      : (rem ?? 0) <= 1
                        ? 'sla-warn'
                        : 'sla-ok'
                }`}
              >
                {isPaused
                  ? 'Clock Paused'
                  : isOverdue
                    ? `OVERDUE (${Math.abs(rem ?? 0)} WD)`
                    : `${rem ?? 0} working days left`}
              </span>
            )}
            <span className="level-pill">Level {g.currentLevel}</span>
            <StatusBadge status={g.status} />
            {g.ackOverdue && (
              <span className="status-badge badge-ack-overdue">Acknowledgement overdue</span>
            )}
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
          {g.satisfactionRating && (
            <div>
              <dt>Satisfaction Rating</dt>
              <dd>
                <strong>{g.satisfactionRating.score} / 5</strong>
                {g.satisfactionRating.comment ? ` — "${g.satisfactionRating.comment}"` : ''}
              </dd>
            </div>
          )}
        </dl>
      </section>

      {isOfficer &&
        (g.status === 'Submitted' ||
          g.status === 'Acknowledged' ||
          g.status === 'Under review' ||
          g.status === 'Reopened') && (
          <section className="card action-card">
            <h3>Officer Actions (Level {g.currentLevel})</h3>

            {g.status === 'Submitted' && (
              <div className="row-actions" style={{ marginTop: '0.75rem' }}>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void handleOfficerSimpleAction('acknowledge', 'acknowledged')}
                >
                  Acknowledge Grievance
                </button>
              </div>
            )}

            {(g.status === 'Acknowledged' || g.status === 'Reopened') && (
              <div className="row-actions" style={{ marginTop: '0.75rem' }}>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() =>
                    void handleOfficerSimpleAction('start-review', 'moved to Under review')
                  }
                >
                  Start Review
                </button>
              </div>
            )}

            {(g.status === 'Under review' || g.status === 'Reopened') && (
              <div className="officer-forms" style={{ marginTop: '0.85rem' }}>
                <form onSubmit={(e) => void handleRequestInfo(e)} className="stack sub-panel">
                  <strong>Request Information (Pauses SLA Clock)</strong>
                  <textarea
                    rows={2}
                    required
                    value={infoRequestText}
                    onChange={(e) => setInfoRequestText(e.target.value)}
                    placeholder="Specify what document or clarification is needed..."
                  />
                  <div>
                    <button type="submit" className="btn-secondary" disabled={busy}>
                      Request Info &amp; Pause Clock
                    </button>
                  </div>
                </form>

                <form onSubmit={(e) => void handleResolve(e)} className="stack sub-panel">
                  <strong>Resolve with Written Reply</strong>
                  <textarea
                    rows={2}
                    required
                    value={resolveReplyText}
                    onChange={(e) => setResolveReplyText(e.target.value)}
                    placeholder="Provide official resolution reply to contractor..."
                  />
                  <div>
                    <button type="submit" disabled={busy}>
                      Resolve Grievance
                    </button>
                  </div>
                </form>
              </div>
            )}
          </section>
        )}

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

      {isContractor && g.status === 'Closed' && !g.satisfactionRating && (
        <section className="card action-card">
          <h3>Rate Your Experience</h3>
          <form onSubmit={(e) => void handleSubmitRating(e)} className="stack">
            <label>
              <span>Satisfaction Score (1–5)</span>
              <select value={ratingScore} onChange={(e) => setRatingScore(Number(e.target.value))}>
                <option value={5}>5 — Very Satisfied</option>
                <option value={4}>4 — Satisfied</option>
                <option value={3}>3 — Neutral</option>
                <option value={2}>2 — Dissatisfied</option>
                <option value={1}>1 — Very Dissatisfied</option>
              </select>
            </label>
            <textarea
              rows={2}
              value={ratingComment}
              onChange={(e) => setRatingComment(e.target.value)}
              placeholder="Optional feedback comment..."
            />
            <div>
              <button type="submit" disabled={busy}>
                Submit Rating
              </button>
            </div>
          </form>
        </section>
      )}

      {canSeeInternal && (
        <section className="card internal-panel">
          <div className="card-header">
            <h3>Internal — not visible to contractor</h3>
            <span className="internal-badge">CONFIDENTIAL</span>
          </div>

          <div className="stack">
            <div>
              <strong>Internal Notes</strong>
              {!internalNotes || internalNotes.length === 0 ? (
                <p className="empty-state">No internal notes yet.</p>
              ) : (
                <ul className="timeline">
                  {internalNotes.map((n) => (
                    <li key={n.id} className="timeline-item internal-note-item">
                      <div className="timeline-head">
                        <strong>{n.authorRole.replace('_', ' ')}</strong>
                        <span className="muted small">{formatIstDateTime(n.createdAt)}</span>
                      </div>
                      <p>{n.body}</p>
                    </li>
                  ))}
                </ul>
              )}
              <form
                onSubmit={(e) => void handleAddInternalNote(e)}
                className="stack"
                style={{ marginTop: '0.75rem' }}
              >
                <textarea
                  rows={2}
                  required
                  value={internalNoteText}
                  onChange={(e) => setInternalNoteText(e.target.value)}
                  placeholder="Add an internal note (never visible to contractor)..."
                />
                <div>
                  <button type="submit" className="btn-secondary" disabled={busy}>
                    Save Internal Note
                  </button>
                </div>
              </form>
            </div>

            <div style={{ borderTop: '1px solid #fed7aa', paddingTop: '0.75rem' }}>
              <div className="card-header">
                <strong>Internal Attachments</strong>
                <label className="upload-btn btn-secondary">
                  <span>Upload Internal File</span>
                  <input
                    type="file"
                    hidden
                    accept=".pdf,.png,.jpg,.jpeg,.txt"
                    onChange={(e) => void handleUploadAttachment(e.target.files?.[0], 'internal')}
                  />
                </label>
              </div>
              {internalAttachments.length === 0 ? (
                <p className="empty-state">No internal attachments.</p>
              ) : (
                <ul className="simple-list">
                  {internalAttachments.map((att) => (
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
            </div>
          </div>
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
          <h3>Public Attachments</h3>
          <label className="upload-btn">
            <span>Upload Public File</span>
            <input
              type="file"
              hidden
              accept=".pdf,.png,.jpg,.jpeg,.txt"
              onChange={(e) => void handleUploadAttachment(e.target.files?.[0], 'public')}
            />
          </label>
        </div>
        {publicAttachments.length === 0 ? (
          <p className="empty-state">No public attachments.</p>
        ) : (
          <ul className="simple-list">
            {publicAttachments.map((att) => (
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
