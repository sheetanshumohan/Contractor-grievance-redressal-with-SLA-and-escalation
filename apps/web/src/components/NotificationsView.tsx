import { useCallback, useEffect, useState } from 'react';
import { apiFetch, type NotificationItem } from '../api/client';
import { formatIstDateTime } from '../lib/formatIst';

interface NotificationsViewProps {
  onCountChanged: () => void;
  onOpenGrievance: (grievanceId: string) => void;
  onError: (message: string) => void;
}

export function NotificationsView({
  onCountChanged,
  onOpenGrievance,
  onError,
}: NotificationsViewProps) {
  const [items, setItems] = useState<NotificationItem[]>([]);
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await apiFetch<{ notifications: NotificationItem[] }>(
        '/api/notifications?channel=in_app',
      );
      setItems(res.notifications);
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Failed to load notifications');
    } finally {
      setLoading(false);
    }
  }, [onError]);

  useEffect(() => {
    void load();
  }, [load]);

  const markRead = async (id: string) => {
    try {
      await apiFetch(`/api/notifications/${id}/read`, { method: 'POST' });
      onCountChanged();
      await load();
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Failed to mark notification read');
    }
  };

  const markAllRead = async () => {
    try {
      await apiFetch('/api/notifications/read-all', { method: 'POST' });
      onCountChanged();
      await load();
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Failed to mark all read');
    }
  };

  return (
    <section className="card">
      <div className="card-header">
        <h2>Notifications</h2>
        <button type="button" className="btn-secondary" onClick={() => void markAllRead()}>
          Mark all read
        </button>
      </div>

      {loading ? (
        <p className="muted">Loading notifications...</p>
      ) : items.length === 0 ? (
        <p className="empty-state">No notifications yet.</p>
      ) : (
        <ul className="timeline">
          {items.map((n) => (
            <li key={n.id} className={`timeline-item ${n.readAt ? '' : 'unread-item'}`}>
              <div className="timeline-head">
                <strong>{n.subject}</strong>
                <span className="muted small">{formatIstDateTime(n.createdAt)}</span>
              </div>
              <p>{n.body}</p>
              <div className="row-actions">
                {n.grievanceId && (
                  <button
                    type="button"
                    className="btn-ghost"
                    onClick={() => onOpenGrievance(n.grievanceId!)}
                  >
                    Open grievance
                  </button>
                )}
                {!n.readAt && (
                  <button
                    type="button"
                    className="btn-secondary"
                    onClick={() => void markRead(n.id)}
                  >
                    Mark read
                  </button>
                )}
              </div>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
