import mongoose from 'mongoose';
import { SLA_CONFIG } from '../config/sla.js';
import { addWorkingDays, effectiveStartDate } from '../lib/workingCalendar.js';
import {
  EscalationModel,
  GrievanceModel,
  HolidayModel,
  type GrievanceStatus,
} from '../models/index.js';
import { auditService } from './auditService.js';
import { clock } from './clock.js';
import { notificationService } from './notificationService.js';

export const OPEN_ESCALATABLE_STATUSES: readonly GrievanceStatus[] = [
  'Submitted',
  'Acknowledged',
  'Under review',
  'Reopened',
];

const SYSTEM_ACTOR = {
  id: null,
  name: 'SLA Escalation Scheduler',
  role: 'system',
} as const;

function isRetryableOrDuplicateError(err: unknown): boolean {
  if (typeof err !== 'object' || err === null) {
    return false;
  }
  const code = (err as { code?: unknown }).code;
  const codeName = (err as { codeName?: unknown }).codeName;
  const labels = (err as { errorLabels?: unknown }).errorLabels;
  if (code === 11000 || code === 112 || codeName === 'WriteConflict') {
    return true;
  }
  if (Array.isArray(labels) && labels.includes('TransientTransactionError')) {
    return true;
  }
  return false;
}

async function loadHolidayKeys(): Promise<Set<string>> {
  const docs = await HolidayModel.find({}, { date: 1 }).lean();
  return new Set(docs.map((d) => d.date));
}

function getNextLevelDeadline(
  escalationMoment: Date,
  toLevel: 2 | 3,
  holidays: ReadonlySet<string>,
): Date {
  const days =
    toLevel === 2 ? SLA_CONFIG.L2_RESOLVE_WORKING_DAYS : SLA_CONFIG.L3_RESOLVE_WORKING_DAYS;
  // Base on the calendar day of the expired deadline so multi-level clock jumps
  // compute each level's exact 5-working-day deadline sequentially.
  return addWorkingDays(escalationMoment, days, holidays);
}

async function escalateOneLevel(
  grievanceId: mongoose.Types.ObjectId,
  expectedLevel: 1 | 2 | 3,
  now: Date,
  holidays: ReadonlySet<string>,
): Promise<boolean> {
  const session = await mongoose.startSession();
  let escalated = false;

  try {
    await session.withTransaction(async () => {
      const currentDoc = await GrievanceModel.findOne({
        _id: grievanceId,
        currentLevel: expectedLevel,
        status: { $in: OPEN_ESCALATABLE_STATUSES },
        breached: false,
        currentDeadline: { $lte: now },
      })
        .session(session)
        .lean();

      if (!currentDoc) {
        return;
      }

      const previousDeadline = currentDoc.currentDeadline;
      const isBreach = expectedLevel === 3;
      const toLevel: 2 | 3 | null = isBreach ? null : ((expectedLevel + 1) as 2 | 3);
      const newDeadline = toLevel
        ? getNextLevelDeadline(previousDeadline, toLevel, holidays)
        : null;

      const fromOfficerId =
        expectedLevel === 1
          ? currentDoc.assignedOfficers.l1
          : expectedLevel === 2
            ? currentDoc.assignedOfficers.l2
            : currentDoc.assignedOfficers.l3;

      const toOfficerId =
        toLevel === 2
          ? currentDoc.assignedOfficers.l2
          : toLevel === 3
            ? currentDoc.assignedOfficers.l3
            : null;

      const updateFields = isBreach
        ? { status: 'Breached' as GrievanceStatus, breached: true, updatedAt: now }
        : { currentLevel: toLevel!, currentDeadline: newDeadline!, updatedAt: now };

      const prevDoc = await GrievanceModel.findOneAndUpdate(
        {
          _id: grievanceId,
          currentLevel: expectedLevel,
          status: { $in: OPEN_ESCALATABLE_STATUSES },
          breached: false,
          currentDeadline: { $lte: now },
        },
        { $set: updateFields },
        { session, new: false },
      );

      if (!prevDoc) {
        return;
      }

      await EscalationModel.create(
        [
          {
            grievanceId,
            fromLevel: expectedLevel,
            toLevel,
            fromOfficerId,
            toOfficerId,
            reason: 'resolve_overdue',
            previousDeadline,
            newDeadline,
            escalatedAt: now,
          },
        ],
        { session },
      );

      await auditService.record(
        {
          actor: SYSTEM_ACTOR,
          action: isBreach ? 'SLA_BREACHED' : 'ESCALATED',
          entity: 'Grievance',
          entityId: grievanceId.toString(),
          field: isBreach ? 'status' : 'currentLevel',
          oldValue: isBreach ? prevDoc.status : expectedLevel,
          newValue: isBreach ? 'Breached' : toLevel,
          businessTime: now,
          isInternal: false,
        },
        session,
      );

      const subject = isBreach
        ? `Grievance ${prevDoc.number} marked Breached`
        : `Grievance ${prevDoc.number} escalated to Level ${toLevel}`;
      const body = isBreach
        ? `Grievance ${prevDoc.number} exceeded Level 3 SLA and is now Breached.`
        : `Grievance ${prevDoc.number} missed Level ${expectedLevel} SLA and escalated to Level ${toLevel}.`;

      await notificationService.enqueue(
        {
          grievanceId: grievanceId.toString(),
          recipientId: prevDoc.createdBy.toString(),
          eventType: isBreach ? 'GRIEVANCE_BREACHED' : 'GRIEVANCE_ESCALATED',
          subject,
          body,
          createdAt: now,
        },
        session,
      );

      await notificationService.enqueue(
        {
          grievanceId: grievanceId.toString(),
          recipientId: fromOfficerId.toString(),
          eventType: isBreach ? 'GRIEVANCE_BREACHED' : 'GRIEVANCE_ESCALATED',
          subject,
          body,
          createdAt: now,
        },
        session,
      );

      if (toOfficerId) {
        await notificationService.enqueue(
          {
            grievanceId: grievanceId.toString(),
            recipientId: toOfficerId.toString(),
            eventType: 'GRIEVANCE_ESCALATED',
            subject,
            body,
            createdAt: now,
          },
          session,
        );
      }

      escalated = true;
    });
  } catch (err) {
    if (isRetryableOrDuplicateError(err)) {
      return false;
    }
    throw err;
  } finally {
    await session.endSession();
  }

  return escalated;
}

async function autoCloseOne(grievanceId: mongoose.Types.ObjectId, now: Date): Promise<boolean> {
  const session = await mongoose.startSession();
  let closed = false;

  try {
    await session.withTransaction(async () => {
      const prevDoc = await GrievanceModel.findOneAndUpdate(
        {
          _id: grievanceId,
          status: 'Resolved',
        },
        {
          $set: {
            status: 'Closed' as GrievanceStatus,
            closedAt: now,
            updatedAt: now,
          },
        },
        { session, new: false },
      );

      if (!prevDoc) {
        return;
      }

      await auditService.record(
        {
          actor: SYSTEM_ACTOR,
          action: 'AUTO_CLOSE',
          entity: 'Grievance',
          entityId: grievanceId.toString(),
          field: 'status',
          oldValue: 'Resolved',
          newValue: 'Closed',
          businessTime: now,
          isInternal: false,
        },
        session,
      );

      await notificationService.enqueue(
        {
          grievanceId: grievanceId.toString(),
          recipientId: prevDoc.createdBy.toString(),
          eventType: 'GRIEVANCE_AUTO_CLOSED',
          subject: `Grievance ${prevDoc.number} auto-closed`,
          body: `Grievance ${prevDoc.number} was automatically closed after ${SLA_CONFIG.AUTO_CLOSE_WORKING_DAYS} working days with no reply.`,
          createdAt: now,
        },
        session,
      );

      closed = true;
    });
  } catch (err) {
    if (isRetryableOrDuplicateError(err)) {
      return false;
    }
    throw err;
  } finally {
    await session.endSession();
  }

  return closed;
}

export interface SweepSummary {
  escalations: number;
  breaches: number;
  autoClosed: number;
}

export async function runEscalationSweep(): Promise<SweepSummary> {
  const now = await clock.now();
  const holidays = await loadHolidayKeys();

  let escalations = 0;
  let breaches = 0;
  let autoClosed = 0;

  // 1. Overdue open grievances: loop so a large clock jump escalates each level in order
  const overdueGrievances = await GrievanceModel.find(
    {
      status: { $in: OPEN_ESCALATABLE_STATUSES },
      breached: false,
      currentDeadline: { $lte: now },
    },
    { _id: 1, currentLevel: 1 },
  ).lean();

  for (const candidate of overdueGrievances) {
    let keepChecking = true;
    while (keepChecking) {
      const fresh = await GrievanceModel.findById(candidate._id, {
        currentLevel: 1,
        status: 1,
        breached: 1,
        currentDeadline: 1,
      }).lean();

      if (
        !fresh ||
        fresh.breached ||
        !OPEN_ESCALATABLE_STATUSES.includes(fresh.status) ||
        fresh.currentDeadline.getTime() > now.getTime()
      ) {
        keepChecking = false;
        break;
      }

      const levelBefore = fresh.currentLevel;
      const didEscalate = await escalateOneLevel(candidate._id, levelBefore, now, holidays);
      if (!didEscalate) {
        // Another replica/sweep won the race; re-check once or exit
        keepChecking = false;
        break;
      }

      if (levelBefore === 3) {
        breaches += 1;
        keepChecking = false;
      } else {
        escalations += 1;
      }
    }
  }

  // 2. Auto-close Resolved grievances with no contractor reply for 10 working days
  const resolvedGrievances = await GrievanceModel.find(
    {
      status: 'Resolved',
      resolvedAt: { $ne: null },
    },
    { _id: 1, resolvedAt: 1 },
  ).lean();

  for (const g of resolvedGrievances) {
    if (!g.resolvedAt) continue;
    const startDay = effectiveStartDate(g.resolvedAt, holidays);
    const autoCloseAt = addWorkingDays(startDay, SLA_CONFIG.AUTO_CLOSE_WORKING_DAYS, holidays);
    if (now.getTime() >= autoCloseAt.getTime()) {
      const didClose = await autoCloseOne(g._id, now);
      if (didClose) {
        autoClosed += 1;
      }
    }
  }

  return { escalations, breaches, autoClosed };
}
