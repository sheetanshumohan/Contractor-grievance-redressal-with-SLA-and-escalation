interface StatusBadgeProps {
  status: string;
}

const STATUS_CLASS_MAP: Record<string, string> = {
  Submitted: 'badge-submitted',
  Acknowledged: 'badge-acknowledged',
  'Under review': 'badge-review',
  'Awaiting contractor': 'badge-awaiting',
  Resolved: 'badge-resolved',
  Closed: 'badge-closed',
  Reopened: 'badge-reopened',
  Breached: 'badge-breached',
};

export function StatusBadge({ status }: StatusBadgeProps) {
  const cls = STATUS_CLASS_MAP[status] ?? 'badge-default';
  return <span className={`status-badge ${cls}`}>{status}</span>;
}
