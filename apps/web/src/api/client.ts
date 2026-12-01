export type UserRole = 'contractor' | 'l1_officer' | 'l2_officer' | 'l3_officer' | 'admin';

export const GRIEVANCE_CATEGORIES = [
  'payment delay',
  'RFI or inspection delay',
  'drawing approval delay',
  'land or site hindrance',
  'utility shifting',
  'extension of time',
  'other',
] as const;

export const GRIEVANCE_STATUSES = [
  'Submitted',
  'Acknowledged',
  'Under review',
  'Awaiting contractor',
  'Resolved',
  'Closed',
  'Reopened',
  'Breached',
] as const;

export interface AuthUser {
  id: string;
  email: string;
  name: string;
  role: UserRole;
  companyId: string | null;
}

export interface HealthInfo {
  status: 'ok' | 'degraded';
  replica: string;
  db: string;
  timezone: string;
  devMode?: boolean;
  clock: {
    mode: string;
    now: string;
    ist: string;
  };
}

export interface PackageItem {
  id: string;
  code: string;
  name: string;
  description: string;
}

export interface GrievanceItem {
  id: string;
  number: string;
  companyId: string;
  packageId: string;
  createdBy: string;
  category: string;
  subject: string;
  description: string;
  amount: number | null;
  reference: string | null;
  linkedGrievanceId: string | null;
  status: string;
  currentLevel: 1 | 2 | 3;
  assignedOfficers: {
    l1: string;
    l2: string;
    l3: string;
  };
  ackDeadline: string;
  ackOverdue: boolean;
  acknowledgedAt: string | null;
  originalDeadline: string;
  currentDeadline: string;
  pausedAt: string | null;
  totalPausedWorkingDays: number;
  reopenCount: number;
  resolvedAt: string | null;
  closedAt: string | null;
  breached: boolean;
  satisfactionRating: {
    score: number;
    comment: string | null;
    ratedAt: string;
  } | null;
  slaRemainingWorkingDays?: number;
  createdAt: string;
  updatedAt: string;
}

export interface GrievanceMessage {
  id: string;
  grievanceId: string;
  senderId: string;
  senderRole: UserRole;
  kind: string;
  body: string;
  createdAt: string;
}

export interface AttachmentItem {
  id: string;
  grievanceId: string;
  uploadedBy: string;
  visibility: 'public' | 'internal';
  filename: string;
  mimeType: string;
  sizeBytes: number;
  createdAt: string;
}

export interface AuditEntryItem {
  id: string;
  seq: number;
  actorName: string;
  actorRole: string;
  action: string;
  field: string;
  oldValue: unknown;
  newValue: unknown;
  occurredAt: string;
}

export interface InternalNoteItem {
  id: string;
  grievanceId: string;
  authorId: string;
  authorRole: UserRole;
  body: string;
  createdAt: string;
}

export interface GrievanceDetailResponse {
  grievance: GrievanceItem;
  messages: GrievanceMessage[];
  attachments: AttachmentItem[];
  auditTrail: AuditEntryItem[];
  internalNotes?: InternalNoteItem[];
}

export interface DashboardSummary {
  asOf: string;
  openByLevel: {
    level1: number;
    level2: number;
    level3: number;
    totalOpen: number;
  };
  openByCategory: Array<{ category: string; count: number }>;
  ageingBuckets: {
    '0-7': number;
    '8-15': number;
    '16-30': number;
    '30+': number;
  };
  breachRatePerOfficer: Array<{
    officerId: string;
    name: string;
    email: string;
    role: string;
    totalHandled: number;
    breaches: number;
    breachRate: number;
    ackOverdue: number;
  }>;
  averageResolutionTime: {
    resolvedCount: number;
    averageWorkingDays: number;
  };
  satisfactionSummary?: {
    ratedCount: number;
    averageScore: number;
  };
  breachedCount: number;
  ackOverdueCount: number;
}

export interface AdminUserItem {
  id: string;
  email: string;
  name: string;
  role: UserRole;
  companyId: string | null;
  isActive: boolean;
}

export interface RoutingRuleItem {
  _id: string;
  packageId: string;
  category: string;
  l1OfficerId: string;
  l2OfficerId: string;
  l3OfficerId: string;
  version: number;
  isActive: boolean;
  createdAt: string;
}

export interface HolidayItem {
  id: string;
  date: string;
  name: string;
  year: number;
}

export interface AdminAuditEntry {
  _id: string;
  seq: number;
  actorName: string;
  actorRole: string;
  action: string;
  entityType: string;
  entityId: string;
  field: string;
  oldValue: unknown;
  newValue: unknown;
  isInternal: boolean;
  occurredAt: string;
}

export interface DuplicateMatch {
  id: string;
  number: string;
  subject: string;
  status: string;
  createdAt: string;
  similarity: number;
}

export interface NotificationItem {
  id: string;
  grievanceId: string | null;
  channel: 'email' | 'in_app';
  eventType: string;
  subject: string;
  body: string;
  readAt: string | null;
  createdAt: string;
}

export class ApiError extends Error {
  public readonly status: number;
  public readonly code: string;

  constructor(status: number, code: string, message: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

export async function apiFetch<T>(url: string, options: RequestInit = {}): Promise<T> {
  const headers = new Headers(options.headers);
  if (!(options.body instanceof FormData) && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }

  const res = await fetch(url, {
    ...options,
    headers,
    credentials: 'include',
  });

  if (!res.ok) {
    let code = 'API_ERROR';
    let message = `Request failed (${res.status})`;
    try {
      const errBody = (await res.json()) as { error?: { code?: string; message?: string } };
      if (errBody.error?.code) code = errBody.error.code;
      if (errBody.error?.message) message = errBody.error.message;
    } catch {
      // ignore non-json error body
    }
    throw new ApiError(res.status, code, message);
  }

  return (await res.json()) as T;
}
