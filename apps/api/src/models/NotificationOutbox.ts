import mongoose, { Schema, type Model } from 'mongoose';
import { NOTIFICATION_CHANNELS, type NotificationChannel } from './constants.js';

export interface INotificationOutbox {
  _id: mongoose.Types.ObjectId;
  grievanceId: mongoose.Types.ObjectId | null;
  recipientId: mongoose.Types.ObjectId;
  channel: NotificationChannel;
  eventType: string;
  subject: string;
  body: string;
  readAt: Date | null;
  createdAt: Date;
}

const notificationOutboxSchema = new Schema<INotificationOutbox>(
  {
    grievanceId: { type: Schema.Types.ObjectId, ref: 'Grievance', default: null, index: true },
    recipientId: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    channel: { type: String, enum: NOTIFICATION_CHANNELS, required: true },
    eventType: { type: String, required: true, trim: true },
    subject: { type: String, required: true, trim: true },
    body: { type: String, required: true, trim: true },
    readAt: { type: Date, default: null },
    createdAt: { type: Date, required: true },
  },
  { collection: 'notificationsOutbox', versionKey: false },
);

notificationOutboxSchema.index({ recipientId: 1, createdAt: -1 });

export const NotificationOutboxModel: Model<INotificationOutbox> =
  (mongoose.models.NotificationOutbox as Model<INotificationOutbox> | undefined) ??
  mongoose.model<INotificationOutbox>('NotificationOutbox', notificationOutboxSchema);
