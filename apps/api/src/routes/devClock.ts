import { Router } from 'express';
import { z } from 'zod';
import { SLA_CONFIG } from '../config/sla.js';
import { requireAuth, requireRole } from '../middleware/auth.js';
import { AppError } from '../middleware/errorHandler.js';
import { clock } from '../services/clock.js';

const setFixedSchema = z.object({
  date: z.string().min(1),
});

const jumpSchema = z
  .object({
    ms: z.number().finite().optional(),
    hours: z.number().finite().optional(),
    days: z.number().finite().optional(),
  })
  .refine((data) => data.ms !== undefined || data.hours !== undefined || data.days !== undefined, {
    message: 'Provide at least one of ms, hours, or days',
  });

const istFormatter = new Intl.DateTimeFormat('en-IN', {
  timeZone: SLA_CONFIG.TIMEZONE,
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
  hour12: false,
});

export function createDevClockRouter(): Router {
  const router = Router();

  router.get('/', requireAuth, requireRole('admin'), async (_req, res, next) => {
    try {
      const state = await clock.getState();
      res.status(200).json({
        mode: state.mode,
        value: state.value,
        now: state.now.toISOString(),
        ist: istFormatter.format(state.now),
      });
    } catch (err) {
      next(err);
    }
  });

  router.post(['/set', '/set-fixed'], requireAuth, requireRole('admin'), async (req, res, next) => {
    try {
      const { date } = setFixedSchema.parse(req.body);
      const now = await clock.setFixed(date);
      res.status(200).json({
        mode: 'fixed',
        now: now.toISOString(),
        ist: istFormatter.format(now),
      });
    } catch (err) {
      next(err);
    }
  });

  router.post('/jump', requireAuth, requireRole('admin'), async (req, res, next) => {
    try {
      const parsed = jumpSchema.parse(req.body);
      const totalMs =
        (parsed.ms ?? 0) +
        (parsed.hours ?? 0) * 60 * 60 * 1000 +
        (parsed.days ?? 0) * 24 * 60 * 60 * 1000;

      if (!Number.isFinite(totalMs)) {
        throw new AppError(400, 'INVALID_DURATION', 'Invalid jump duration');
      }

      const now = await clock.jump(totalMs);
      res.status(200).json({
        now: now.toISOString(),
        ist: istFormatter.format(now),
      });
    } catch (err) {
      next(err);
    }
  });

  router.post('/reset', requireAuth, requireRole('admin'), async (_req, res, next) => {
    try {
      const now = await clock.reset();
      res.status(200).json({
        mode: 'real',
        now: now.toISOString(),
        ist: istFormatter.format(now),
      });
    } catch (err) {
      next(err);
    }
  });

  return router;
}
