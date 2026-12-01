import mongoose from 'mongoose';
import { SLA_CONFIG } from '../config/sla.js';
import { assertTransitionAllowed, type TransitionActorRole } from '../lib/stateMachine.js';
import {
  addWorkingDays,
  countPausedWorkingDays,
  effectiveStartDate,
  type HolidayInput,
} from '../lib/workingCalendar.js';
import { AppError } from '../middleware/errorHandler.js';
import {
  GrievanceModel,
  HolidayModel,
  type GrievanceStatus,
  type IGrievance,
} from '../models/index.js';
import { auditService, type AuditActor } from './auditService.js';
import { clock } from './clock.js';

const MS_PER_DAY = 24 * 60 * 60 * 1000;

export function getLevelResolveWorkingDays(level: 1 | 2 | 3): number {
  if (level === 1) return SLA_CONFIG.L1_RESOLVE_WORKING_DAYS;
  if (level === 2) return SLA_CONFIG.L2_RESOLVE_WORKING_DAYS;
  return SLA_CONFIG.L3_RESOLVE_WORKING_DAYS;
}

async function loadHolidayKeys(session?: mongoose.ClientSession): Promise<Set<string>> {
  const docs = await HolidayModel.find({}, { date: 1 }, { session }).lean();
  return new Set(docs.map((d) => d.date));
}

export interface TransitionGrievanceParams {
  grievanceId: string;
  toStatus: GrievanceStatus;
  actor: AuditActor & { role: TransitionActorRole };
  holidays?: HolidayInput;
}

export async function transitionGrievanceStatus(
  params: TransitionGrievanceParams,
): Promise<IGrievance> {
  const session = await mongoose.startSession();
  let updatedGrievance: IGrievance | null = null;

  try {
    await session.withTransaction(async () => {
      const grievance = await GrievanceModel.findById(params.grievanceId).session(session);
      if (!grievance) {
        throw new AppError(404, 'GRIEVANCE_NOT_FOUND', 'Grievance not found');
      }

      const fromStatus = grievance.status;
      assertTransitionAllowed(fromStatus, params.toStatus, params.actor.role);

      const now = await clock.now();
      const holidays = params.holidays ?? (await loadHolidayKeys(session));

      if (params.toStatus === 'Acknowledged') {
        grievance.acknowledgedAt = now;
      } else if (params.toStatus === 'Awaiting contractor') {
        grievance.pausedAt = now;
      } else if (fromStatus === 'Awaiting contractor' && params.toStatus === 'Under review') {
        const pausedDays = grievance.pausedAt
          ? countPausedWorkingDays(grievance.pausedAt, now, holidays)
          : 0;
        grievance.totalPausedWorkingDays += pausedDays;
        grievance.currentDeadline = addWorkingDays(grievance.currentDeadline, pausedDays, holidays);
        grievance.pausedAt = null;
      } else if (params.toStatus === 'Resolved') {
        grievance.resolvedAt = now;
        grievance.pausedAt = null;
      } else if (params.toStatus === 'Closed') {
        grievance.closedAt = now;
      } else if (params.toStatus === 'Reopened') {
        if (!grievance.resolvedAt) {
          throw new AppError(400, 'INVALID_STATE', 'Grievance has no resolvedAt timestamp');
        }
        const elapsedMs = now.getTime() - grievance.resolvedAt.getTime();
        if (elapsedMs > SLA_CONFIG.REOPEN_WINDOW_DAYS * MS_PER_DAY) {
          throw new AppError(
            400,
            'REOPEN_WINDOW_EXPIRED',
            `Reopen window of ${SLA_CONFIG.REOPEN_WINDOW_DAYS} days from resolution has expired`,
          );
        }
        grievance.reopenCount += 1;
        grievance.resolvedAt = null;
        grievance.pausedAt = null;
        const startDay = effectiveStartDate(now, holidays);
        const slaDays = getLevelResolveWorkingDays(grievance.currentLevel);
        grievance.currentDeadline = addWorkingDays(startDay, slaDays, holidays);
      }

      grievance.status = params.toStatus;
      grievance.updatedAt = now;
      await grievance.save({ session });

      await auditService.record(
        {
          actor: params.actor,
          action: 'STATUS_TRANSITION',
          entity: 'Grievance',
          entityId: grievance._id.toString(),
          field: 'status',
          oldValue: fromStatus,
          newValue: params.toStatus,
          businessTime: now,
          isInternal: false,
        },
        session,
      );

      updatedGrievance = grievance.toObject();
    });
  } finally {
    await session.endSession();
  }

  if (!updatedGrievance) {
    throw new AppError(500, 'TRANSACTION_FAILED', 'Grievance transition transaction failed');
  }

  return updatedGrievance;
}
