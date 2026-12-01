import { Router } from 'express';
import { requireAuth, requireRole } from '../middleware/auth.js';
import { AuditLogModel } from '../models/index.js';
import { auditService } from '../services/auditService.js';

export function createAuditRouter(): Router {
  const router = Router();

  router.get('/verify', requireAuth, requireRole('admin'), async (_req, res, next) => {
    try {
      const result = await auditService.verifyChain();
      res.status(result.valid ? 200 : 409).json(result);
    } catch (err) {
      next(err);
    }
  });

  router.get('/', requireAuth, requireRole('admin'), async (req, res, next) => {
    try {
      const limit = Math.min(Number(req.query.limit ?? 100) || 100, 500);
      const entries = await AuditLogModel.find({}).sort({ seq: -1 }).limit(limit).lean();
      res.status(200).json({ entries });
    } catch (err) {
      next(err);
    }
  });

  return router;
}
