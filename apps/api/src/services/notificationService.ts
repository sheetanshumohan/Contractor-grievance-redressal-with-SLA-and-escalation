import mongoose, { type ClientSession } from 'mongoose';
import { NotificationOutboxModel, type NotificationChannel } from '../models/index.js';
import { clock } from './clock.js';

export interface EnqueueNotificationParams {
  grievanceId: string | null;
  recipientId: string;
  eventType: string;
  subject: string;
  body: string;
  channels?: readonly NotificationChannel[];
  createdAt?: Date;
}

export const notificationService = {
  async enqueue(params: EnqueueNotificationParams, session?: ClientSession): Promise<void> {
    const now = params.createdAt ?? (await clock.now());
    const channels = params.channels ?? (['email', 'in_app'] as const);
    const grievanceObjId = params.grievanceId
      ? new mongoose.Types.ObjectId(params.grievanceId)
      : null;
    const recipientObjId = new mongoose.Types.ObjectId(params.recipientId);

    await NotificationOutboxModel.create(
      channels.map((channel) => ({
        grievanceId: grievanceObjId,
        recipientId: recipientObjId,
        channel,
        eventType: params.eventType,
        subject: params.subject,
        body: params.body,
        readAt: null,
        createdAt: now,
      })),
      { session, ordered: true },
    );
  },
};
