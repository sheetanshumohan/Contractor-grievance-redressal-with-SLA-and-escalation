import { Router } from 'express';
import { z } from 'zod';
import { requireAuth, requireRole } from '../middleware/auth.js';
import { clock } from '../services/clock.js';

const setFixedSchema = z.object({
  date: z.string().min(1),
});

const jumpSchema = z.object({
  ms: z.number().finite(),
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
      });
    } catch (err) {
      next(err);
    }
  });

  router.post('/set-fixed', requireAuth, requireRole('admin'), async (req, res, next) => {
    try {
      const { date } = setFixedSchema.parse(req.body);
      const now = await clock.setFixed(date);
      res.status(200).json({ mode: 'fixed', now: now.toISOString() });
    } catch (err) {
      next(err);
    }
  });

  router.post('/jump', requireAuth, requireRole('admin'), async (req, res, next) => {
    try {
      const { ms } = jumpSchema.parse(req.body);
      const now = await clock.jump(ms);
      res.status(200).json({ now: now.toISOString() });
    } catch (err) {
      next(err);
    }
  });

  router.post('/reset', requireAuth, requireRole('admin'), async (_req, res, next) => {
    try {
      const now = await clock.reset();
      res.status(200).json({ mode: 'real', now: now.toISOString() });
    } catch (err) {
      next(err);
    }
  });

  return router;
}
