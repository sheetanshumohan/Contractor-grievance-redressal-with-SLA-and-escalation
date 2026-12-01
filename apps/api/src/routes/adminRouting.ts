import { Router } from 'express';
import mongoose from 'mongoose';
import { z } from 'zod';
import { requireAuth, requireRole } from '../middleware/auth.js';
import { AppError } from '../middleware/errorHandler.js';
import {
  GRIEVANCE_CATEGORIES,
  PackageModel,
  RoutingRuleModel,
  UserModel,
} from '../models/index.js';
import { auditService } from '../services/auditService.js';
import { clock } from '../services/clock.js';

const updateRoutingRuleSchema = z.object({
  packageId: z.string().optional(),
  packageCode: z.string().trim().optional(),
  category: z.enum(GRIEVANCE_CATEGORIES),
  l1OfficerId: z.string().min(1),
  l2OfficerId: z.string().min(1),
  l3OfficerId: z.string().min(1),
});

export function createAdminRoutingRouter(): Router {
  const router = Router();

  router.get('/routing-rules', requireAuth, requireRole('admin'), async (req, res, next) => {
    try {
      const includeInactive = req.query.includeInactive === 'true';
      const filter = includeInactive ? {} : { isActive: true };
      const rules = await RoutingRuleModel.find(filter)
        .sort({ packageId: 1, category: 1, version: -1 })
        .lean();
      res.status(200).json({ rules });
    } catch (err) {
      next(err);
    }
  });

  router.put('/routing-rules', requireAuth, requireRole('admin'), async (req, res, next) => {
    try {
      const input = updateRoutingRuleSchema.parse(req.body);
      if (!input.packageId && !input.packageCode) {
        throw new AppError(400, 'VALIDATION_ERROR', 'Either packageId or packageCode is required');
      }

      const pkg = input.packageId
        ? await PackageModel.findById(input.packageId).lean()
        : await PackageModel.findOne({ code: input.packageCode!.toUpperCase() }).lean();
      if (!pkg) {
        throw new AppError(404, 'PACKAGE_NOT_FOUND', 'Package not found');
      }

      const [l1, l2, l3] = await Promise.all([
        UserModel.findById(input.l1OfficerId).lean(),
        UserModel.findById(input.l2OfficerId).lean(),
        UserModel.findById(input.l3OfficerId).lean(),
      ]);

      if (!l1 || l1.role !== 'l1_officer') {
        throw new AppError(400, 'INVALID_OFFICER', 'l1OfficerId must belong to an l1_officer');
      }
      if (!l2 || l2.role !== 'l2_officer') {
        throw new AppError(400, 'INVALID_OFFICER', 'l2OfficerId must belong to an l2_officer');
      }
      if (!l3 || l3.role !== 'l3_officer') {
        throw new AppError(400, 'INVALID_OFFICER', 'l3OfficerId must belong to an l3_officer');
      }

      const session = await mongoose.startSession();
      let createdRule: unknown = null;

      try {
        await session.withTransaction(async () => {
          const now = await clock.now();
          const latest = await RoutingRuleModel.findOne({
            packageId: pkg._id,
            category: input.category,
          })
            .sort({ version: -1 })
            .session(session)
            .lean();

          const nextVersion = latest ? latest.version + 1 : 1;

          await RoutingRuleModel.updateMany(
            { packageId: pkg._id, category: input.category, isActive: true },
            { $set: { isActive: false } },
            { session },
          );

          const [newRule] = await RoutingRuleModel.create(
            [
              {
                packageId: pkg._id,
                category: input.category,
                l1OfficerId: l1._id,
                l2OfficerId: l2._id,
                l3OfficerId: l3._id,
                version: nextVersion,
                isActive: true,
                createdAt: now,
              },
            ],
            { session },
          );

          await auditService.record(
            {
              actor: { id: req.user!.id, name: req.user!.name, role: req.user!.role },
              action: 'UPDATE_ROUTING_RULE',
              entity: 'RoutingRule',
              entityId: newRule!._id.toString(),
              field: 'officers',
              oldValue: latest
                ? {
                    version: latest.version,
                    l1: latest.l1OfficerId.toString(),
                    l2: latest.l2OfficerId.toString(),
                    l3: latest.l3OfficerId.toString(),
                  }
                : null,
              newValue: {
                version: nextVersion,
                l1: l1._id.toString(),
                l2: l2._id.toString(),
                l3: l3._id.toString(),
              },
              businessTime: now,
              isInternal: false,
            },
            session,
          );

          createdRule = newRule!.toObject();
        });
      } finally {
        await session.endSession();
      }

      res.status(200).json({ rule: createdRule });
    } catch (err) {
      next(err);
    }
  });

  router.get('/officers', requireAuth, requireRole('admin'), async (_req, res, next) => {
    try {
      const officers = await UserModel.find(
        { role: { $in: ['l1_officer', 'l2_officer', 'l3_officer'] }, isActive: true },
        { passwordHash: 0 },
      )
        .sort({ role: 1, name: 1 })
        .lean();
      res.status(200).json({
        officers: officers.map((o) => ({
          id: o._id.toString(),
          email: o.email,
          name: o.name,
          role: o.role,
        })),
      });
    } catch (err) {
      next(err);
    }
  });

  return router;
}
