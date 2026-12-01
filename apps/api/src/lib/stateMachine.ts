import { AppError } from '../middleware/errorHandler.js';
import type { GrievanceStatus, UserRole } from '../models/index.js';

export type TransitionActorRole = UserRole | 'system';

export interface TransitionRule {
  from: GrievanceStatus;
  to: GrievanceStatus;
  allowedRoles: readonly TransitionActorRole[];
}

const OFFICER_ROLES: readonly TransitionActorRole[] = ['l1_officer', 'l2_officer', 'l3_officer'];

/**
 * Single authoritative state-machine transition table for Grievances.
 */
export const TRANSITION_TABLE: readonly TransitionRule[] = [
  { from: 'Submitted', to: 'Acknowledged', allowedRoles: OFFICER_ROLES },
  { from: 'Acknowledged', to: 'Under review', allowedRoles: OFFICER_ROLES },
  { from: 'Under review', to: 'Awaiting contractor', allowedRoles: OFFICER_ROLES },
  { from: 'Awaiting contractor', to: 'Under review', allowedRoles: ['contractor'] },
  { from: 'Under review', to: 'Resolved', allowedRoles: OFFICER_ROLES },
  { from: 'Resolved', to: 'Closed', allowedRoles: ['contractor', 'admin', 'system'] },
  { from: 'Resolved', to: 'Reopened', allowedRoles: ['contractor'] },
  { from: 'Reopened', to: 'Under review', allowedRoles: OFFICER_ROLES },
  { from: 'Reopened', to: 'Awaiting contractor', allowedRoles: OFFICER_ROLES },
  { from: 'Reopened', to: 'Resolved', allowedRoles: OFFICER_ROLES },
] as const;

export function findTransitionRule(
  from: GrievanceStatus,
  to: GrievanceStatus,
): TransitionRule | undefined {
  return TRANSITION_TABLE.find((rule) => rule.from === from && rule.to === to);
}

export function assertTransitionAllowed(
  from: GrievanceStatus,
  to: GrievanceStatus,
  actorRole: TransitionActorRole,
): TransitionRule {
  const rule = findTransitionRule(from, to);
  if (!rule) {
    throw new AppError(
      400,
      'INVALID_TRANSITION',
      `Invalid status transition from '${from}' to '${to}'`,
    );
  }

  if (!rule.allowedRoles.includes(actorRole)) {
    throw new AppError(
      403,
      'FORBIDDEN_TRANSITION_ROLE',
      `Role '${actorRole}' is not allowed to transition grievance from '${from}' to '${to}'`,
    );
  }

  return rule;
}
