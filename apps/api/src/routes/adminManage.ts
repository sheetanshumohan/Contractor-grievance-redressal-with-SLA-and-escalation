import { Router } from 'express';
import mongoose from 'mongoose';
import { z } from 'zod';
import { requireAuth, requireRole } from '../middleware/auth.js';
import { AppError } from '../middleware/errorHandler.js';
import { HolidayModel, UserModel } from '../models/index.js';
import { auditService } from '../services/auditService.js';
import { clock } from '../services/clock.js';

const createHolidaySchema = z.object({
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Date must be YYYY-MM-DD'),
  name: z.string().trim().min(2).max(120),
});

export function createAdminManageRouter(): Router {
  const router = Router();

  router.get('/holidays', requireAuth, requireRole('admin'), async (_req, res, next) => {
    try {
      const holidays = await HolidayModel.find({}).sort({ date: 1 }).lean();
      res.status(200).json({
        holidays: holidays.map((h) => ({
          id: h._id.toString(),
          date: h.date,
          name: h.name,
          year: h.year,
        })),
      });
    } catch (err) {
      next(err);
    }
  });

  router.post('/holidays', requireAuth, requireRole('admin'), async (req, res, next) => {
    try {
      const input = createHolidaySchema.parse(req.body);
      const year = Number(input.date.slice(0, 4));
      const now = await clock.now();

      const existing = await HolidayModel.findOne({ date: input.date }).lean();
      if (existing) {
        throw new AppError(409, 'DUPLICATE_HOLIDAY', `Holiday on ${input.date} already exists`);
      }

      const [created] = await HolidayModel.create([
        { date: input.date, name: input.name, year, createdAt: now },
      ]);

      await auditService.record({
        actor: { id: req.user!.id, name: req.user!.name, role: req.user!.role },
        action: 'CREATE_HOLIDAY',
        entity: 'Holiday',
        entityId: created!._id.toString(),
        field: 'date',
        oldValue: null,
        newValue: `${input.date} (${input.name})`,
        businessTime: now,
        isInternal: false,
      });

      res.status(201).json({
        holiday: {
          id: created!._id.toString(),
          date: created!.date,
          name: created!.name,
          year: created!.year,
        },
      });
    } catch (err) {
      next(err);
    }
  });

  router.delete('/holidays/:id', requireAuth, requireRole('admin'), async (req, res, next) => {
    try {
      const id = String(req.params.id);
      if (!mongoose.Types.ObjectId.isValid(id)) {
        throw new AppError(400, 'INVALID_ID', 'Invalid holiday ID');
      }
      const deleted = await HolidayModel.findByIdAndDelete(id).lean();
      if (!deleted) {
        throw new AppError(404, 'HOLIDAY_NOT_FOUND', 'Holiday not found');
      }
      res.status(200).json({ ok: true });
    } catch (err) {
      next(err);
    }
  });

  router.get('/users', requireAuth, requireRole('admin'), async (_req, res, next) => {
    try {
      const users = await UserModel.find({}, { passwordHash: 0 }).sort({ role: 1, name: 1 }).lean();
      res.status(200).json({
        users: users.map((u) => ({
          id: u._id.toString(),
          email: u.email,
          name: u.name,
          role: u.role,
          companyId: u.companyId ? u.companyId.toString() : null,
          isActive: u.isActive,
        })),
      });
    } catch (err) {
      next(err);
    }
  });

  return router;
}
