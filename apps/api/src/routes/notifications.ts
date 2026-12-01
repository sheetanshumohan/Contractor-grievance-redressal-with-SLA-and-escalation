import { Router } from 'express';
import mongoose from 'mongoose';
import { requireAuth } from '../middleware/auth.js';
import { AppError } from '../middleware/errorHandler.js';
import { NotificationOutboxModel } from '../models/index.js';
import { clock } from '../services/clock.js';

export function createNotificationsRouter(): Router {
  const router = Router();

  router.get('/', requireAuth, async (req, res, next) => {
    try {
      const limit = Math.min(Number(req.query.limit ?? 100) || 100, 300);
      const items = await NotificationOutboxModel.find({
        recipientId: new mongoose.Types.ObjectId(req.user!.id),
      })
        .sort({ createdAt: -1 })
        .limit(limit)
        .lean();

      res.status(200).json({
        notifications: items.map((n) => ({
          id: n._id.toString(),
          grievanceId: n.grievanceId ? n.grievanceId.toString() : null,
          channel: n.channel,
          eventType: n.eventType,
          subject: n.subject,
          body: n.body,
          readAt: n.readAt ? n.readAt.toISOString() : null,
          createdAt: n.createdAt.toISOString(),
        })),
      });
    } catch (err) {
      next(err);
    }
  });

  router.post('/:id/read', requireAuth, async (req, res, next) => {
    try {
      const id = String(req.params.id);
      if (!mongoose.Types.ObjectId.isValid(id)) {
        throw new AppError(400, 'INVALID_ID', 'Invalid notification ID');
      }
      const now = await clock.now();
      const updated = await NotificationOutboxModel.findOneAndUpdate(
        {
          _id: new mongoose.Types.ObjectId(id),
          recipientId: new mongoose.Types.ObjectId(req.user!.id),
        },
        { $set: { readAt: now } },
        { new: true, lean: true },
      );
      if (!updated) {
        throw new AppError(404, 'NOTIFICATION_NOT_FOUND', 'Notification not found');
      }
      res.status(200).json({ ok: true, readAt: now.toISOString() });
    } catch (err) {
      next(err);
    }
  });

  return router;
}
