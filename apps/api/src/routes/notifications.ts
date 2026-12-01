import { Router } from 'express';
import mongoose from 'mongoose';
import { requireAuth } from '../middleware/auth.js';
import { AppError } from '../middleware/errorHandler.js';
import { NOTIFICATION_CHANNELS, NotificationOutboxModel } from '../models/index.js';
import { clock } from '../services/clock.js';

export function createNotificationsRouter(): Router {
  const router = Router();

  router.get('/', requireAuth, async (req, res, next) => {
    try {
      const limit = Math.min(Number(req.query.limit ?? 100) || 100, 300);
      const filter: Record<string, unknown> = {
        recipientId: new mongoose.Types.ObjectId(req.user!.id),
      };

      if (
        typeof req.query.channel === 'string' &&
        (NOTIFICATION_CHANNELS as readonly string[]).includes(req.query.channel)
      ) {
        filter.channel = req.query.channel;
      }

      if (req.query.unreadOnly === 'true') {
        filter.readAt = null;
      }

      const items = await NotificationOutboxModel.find(filter)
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

  router.get('/unread-count', requireAuth, async (req, res, next) => {
    try {
      const recipientId = new mongoose.Types.ObjectId(req.user!.id);
      const [inAppUnreadCount, emailUnreadCount] = await Promise.all([
        NotificationOutboxModel.countDocuments({
          recipientId,
          channel: 'in_app',
          readAt: null,
        }),
        NotificationOutboxModel.countDocuments({
          recipientId,
          channel: 'email',
          readAt: null,
        }),
      ]);

      res.status(200).json({
        unreadCount: inAppUnreadCount,
        inAppUnreadCount,
        emailUnreadCount,
        totalUnreadCount: inAppUnreadCount + emailUnreadCount,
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

  router.post('/read-all', requireAuth, async (req, res, next) => {
    try {
      const now = await clock.now();
      const result = await NotificationOutboxModel.updateMany(
        {
          recipientId: new mongoose.Types.ObjectId(req.user!.id),
          readAt: null,
        },
        { $set: { readAt: now } },
      );
      res.status(200).json({ ok: true, modifiedCount: result.modifiedCount });
    } catch (err) {
      next(err);
    }
  });

  return router;
}
