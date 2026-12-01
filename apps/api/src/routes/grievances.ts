import { Router } from 'express';
import mongoose from 'mongoose';
import { z } from 'zod';
import { SLA_CONFIG } from '../config/sla.js';
import { addWorkingDays, effectiveStartDate, getIstParts } from '../lib/workingCalendar.js';
import { requireAuth, requireRole } from '../middleware/auth.js';
import { AppError } from '../middleware/errorHandler.js';
import {
  GRIEVANCE_CATEGORIES,
  GRIEVANCE_STATUSES,
  GrievanceModel,
  HolidayModel,
  PackageModel,
  RoutingRuleModel,
  nextGrievanceNumber,
} from '../models/index.js';
import { auditService } from '../services/auditService.js';
import { clock } from '../services/clock.js';
import { transitionGrievanceStatus } from '../services/grievanceStateService.js';

const createGrievanceSchema = z.object({
  packageCode: z.string().trim().min(1),
  category: z.enum(GRIEVANCE_CATEGORIES),
  subject: z.string().trim().min(3).max(200),
  description: z.string().trim().min(5).max(5000),
  amount: z.number().nonnegative().nullable().optional(),
  reference: z.string().trim().max(120).nullable().optional(),
});

const transitionSchema = z.object({
  toStatus: z.enum(GRIEVANCE_STATUSES),
});

export function createGrievancesRouter(): Router {
  const router = Router();

  router.post('/', requireAuth, requireRole('contractor'), async (req, res, next) => {
    try {
      const input = createGrievanceSchema.parse(req.body);
      if (!req.user?.companyId) {
        throw new AppError(400, 'MISSING_COMPANY', 'Contractor must belong to a company');
      }

      const session = await mongoose.startSession();
      let created: unknown = null;

      try {
        await session.withTransaction(async () => {
          const pkg = await PackageModel.findOne({ code: input.packageCode.toUpperCase() })
            .session(session)
            .lean();
          if (!pkg) {
            throw new AppError(
              404,
              'PACKAGE_NOT_FOUND',
              `Package '${input.packageCode}' not found`,
            );
          }

          const rule = await RoutingRuleModel.findOne({
            packageId: pkg._id,
            category: input.category,
            isActive: true,
          })
            .session(session)
            .lean();
          if (!rule) {
            throw new AppError(
              400,
              'ROUTING_RULE_NOT_FOUND',
              `No active routing rule for ${pkg.code} / ${input.category}`,
            );
          }

          const now = await clock.now();
          const year = getIstParts(now).year;
          const number = await nextGrievanceNumber(year, session);
          const holidayDocs = await HolidayModel.find({}, { date: 1 }, { session }).lean();
          const holidays = new Set(holidayDocs.map((h) => h.date));

          const startDay = effectiveStartDate(now, holidays);
          const ackDeadline = addWorkingDays(
            startDay,
            SLA_CONFIG.L1_ACKNOWLEDGE_WORKING_DAYS,
            holidays,
          );
          const resolveDeadline = addWorkingDays(
            startDay,
            SLA_CONFIG.L1_RESOLVE_WORKING_DAYS,
            holidays,
          );

          const [doc] = await GrievanceModel.create(
            [
              {
                number,
                companyId: new mongoose.Types.ObjectId(req.user!.companyId!),
                packageId: pkg._id,
                createdBy: new mongoose.Types.ObjectId(req.user!.id),
                category: input.category,
                subject: input.subject,
                description: input.description,
                amount: input.amount ?? null,
                reference: input.reference ?? null,
                status: 'Submitted',
                currentLevel: 1,
                assignedOfficers: {
                  l1: rule.l1OfficerId,
                  l2: rule.l2OfficerId,
                  l3: rule.l3OfficerId,
                },
                ackDeadline,
                originalDeadline: resolveDeadline,
                currentDeadline: resolveDeadline,
                createdAt: now,
                updatedAt: now,
              },
            ],
            { session },
          );

          await auditService.record(
            {
              actor: { id: req.user!.id, name: req.user!.name, role: req.user!.role },
              action: 'CREATE',
              entity: 'Grievance',
              entityId: doc!._id.toString(),
              field: 'status',
              oldValue: null,
              newValue: 'Submitted',
              businessTime: now,
              isInternal: false,
            },
            session,
          );

          created = doc!.toObject();
        });
      } finally {
        await session.endSession();
      }

      res.status(201).json({ grievance: created });
    } catch (err) {
      next(err);
    }
  });

  router.post('/:id/transition', requireAuth, async (req, res, next) => {
    try {
      const { toStatus } = transitionSchema.parse(req.body);
      const id = String(req.params.id);
      if (!mongoose.Types.ObjectId.isValid(id)) {
        throw new AppError(400, 'INVALID_ID', 'Invalid grievance ID');
      }

      const updated = await transitionGrievanceStatus({
        grievanceId: id,
        toStatus,
        actor: {
          id: req.user!.id,
          name: req.user!.name,
          role: req.user!.role,
        },
      });

      res.status(200).json({ grievance: updated });
    } catch (err) {
      next(err);
    }
  });

  return router;
}
