import { Router } from 'express';
import { requireAuth } from '../middleware/auth.js';
import { PackageModel } from '../models/index.js';

export function createPackagesRouter(): Router {
  const router = Router();

  router.get('/', requireAuth, async (_req, res, next) => {
    try {
      const packages = await PackageModel.find({}).sort({ code: 1 }).lean();
      res.status(200).json({
        packages: packages.map((p) => ({
          id: p._id.toString(),
          code: p.code,
          name: p.name,
          description: p.description,
        })),
      });
    } catch (err) {
      next(err);
    }
  });

  return router;
}
