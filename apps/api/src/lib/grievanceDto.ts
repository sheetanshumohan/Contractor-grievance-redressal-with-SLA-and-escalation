import type {
  AttachmentVisibility,
  GrievanceCategory,
  GrievanceStatus,
  IAttachment,
  IAuditLog,
  IGrievance,
  IGrievanceMessage,
  IInternalNote,
  UserRole,
} from '../models/index.js';

export interface GrievanceSummaryDto {
  id: string;
  number: string;
  companyId: string;
  packageId: string;
  createdBy: string;
  category: GrievanceCategory;
  subject: string;
  description: string;
  amount: number | null;
  reference: string | null;
  linkedGrievanceId: string | null;
  status: GrievanceStatus;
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

export interface GrievanceMessageDto {
  id: string;
  grievanceId: string;
  senderId: string;
  senderRole: UserRole;
  kind: string;
  body: string;
  createdAt: string;
}

export interface AttachmentDto {
  id: string;
  grievanceId: string;
  uploadedBy: string;
  visibility: AttachmentVisibility;
  filename: string;
  mimeType: string;
  sizeBytes: number;
  createdAt: string;
}

export interface InternalNoteDto {
  id: string;
  grievanceId: string;
  authorId: string;
  authorRole: UserRole;
  body: string;
  createdAt: string;
}

export interface AuditEntryDto {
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

export function toGrievanceDto(
  g: IGrievance,
  now: Date,
  slaRemainingWorkingDays?: number,
): GrievanceSummaryDto {
  const ackOverdue = g.status === 'Submitted' && now.getTime() > g.ackDeadline.getTime();
  return {
    id: g._id.toString(),
    number: g.number,
    companyId: g.companyId.toString(),
    packageId: g.packageId.toString(),
    createdBy: g.createdBy.toString(),
    category: g.category,
    subject: g.subject,
    description: g.description,
    amount: g.amount ?? null,
    reference: g.reference ?? null,
    linkedGrievanceId: g.linkedGrievanceId ? g.linkedGrievanceId.toString() : null,
    status: g.status,
    currentLevel: g.currentLevel,
    assignedOfficers: {
      l1: g.assignedOfficers.l1.toString(),
      l2: g.assignedOfficers.l2.toString(),
      l3: g.assignedOfficers.l3.toString(),
    },
    ackDeadline: g.ackDeadline.toISOString(),
    ackOverdue,
    acknowledgedAt: g.acknowledgedAt ? g.acknowledgedAt.toISOString() : null,
    originalDeadline: g.originalDeadline.toISOString(),
    currentDeadline: g.currentDeadline.toISOString(),
    pausedAt: g.pausedAt ? g.pausedAt.toISOString() : null,
    totalPausedWorkingDays: g.totalPausedWorkingDays,
    reopenCount: g.reopenCount,
    resolvedAt: g.resolvedAt ? g.resolvedAt.toISOString() : null,
    closedAt: g.closedAt ? g.closedAt.toISOString() : null,
    breached: g.breached,
    satisfactionRating: g.satisfactionRating
      ? {
          score: g.satisfactionRating.score,
          comment: g.satisfactionRating.comment ?? null,
          ratedAt: g.satisfactionRating.ratedAt.toISOString(),
        }
      : null,
    ...(slaRemainingWorkingDays !== undefined ? { slaRemainingWorkingDays } : {}),
    createdAt: g.createdAt.toISOString(),
    updatedAt: g.updatedAt.toISOString(),
  };
}

export function toMessageDto(m: IGrievanceMessage): GrievanceMessageDto {
  return {
    id: m._id.toString(),
    grievanceId: m.grievanceId.toString(),
    senderId: m.senderId.toString(),
    senderRole: m.senderRole,
    kind: m.kind,
    body: m.body,
    createdAt: m.createdAt.toISOString(),
  };
}

export function toAttachmentDto(a: IAttachment): AttachmentDto {
  return {
    id: a._id.toString(),
    grievanceId: a.grievanceId.toString(),
    uploadedBy: a.uploadedBy.toString(),
    visibility: a.visibility,
    filename: a.filename,
    mimeType: a.mimeType,
    sizeBytes: a.sizeBytes,
    createdAt: a.createdAt.toISOString(),
  };
}

export function toInternalNoteDto(n: IInternalNote): InternalNoteDto {
  return {
    id: n._id.toString(),
    grievanceId: n.grievanceId.toString(),
    authorId: n.authorId.toString(),
    authorRole: n.authorRole,
    body: n.body,
    createdAt: n.createdAt.toISOString(),
  };
}

export function toAuditDto(a: IAuditLog): AuditEntryDto {
  return {
    id: a._id.toString(),
    seq: a.seq,
    actorName: a.actorName,
    actorRole: a.actorRole,
    action: a.action,
    field: a.field,
    oldValue: a.oldValue ?? null,
    newValue: a.newValue ?? null,
    occurredAt: a.occurredAt.toISOString(),
  };
}
