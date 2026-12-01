export const USER_ROLES = [
  'contractor',
  'l1_officer',
  'l2_officer',
  'l3_officer',
  'admin',
] as const;

export type UserRole = (typeof USER_ROLES)[number];

export const GRIEVANCE_CATEGORIES = [
  'payment delay',
  'RFI or inspection delay',
  'drawing approval delay',
  'land or site hindrance',
  'utility shifting',
  'extension of time',
  'other',
] as const;

export type GrievanceCategory = (typeof GRIEVANCE_CATEGORIES)[number];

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

export type GrievanceStatus = (typeof GRIEVANCE_STATUSES)[number];

export const ATTACHMENT_VISIBILITIES = ['public', 'internal'] as const;
export type AttachmentVisibility = (typeof ATTACHMENT_VISIBILITIES)[number];

export const NOTIFICATION_CHANNELS = ['email', 'in_app'] as const;
export type NotificationChannel = (typeof NOTIFICATION_CHANNELS)[number];
