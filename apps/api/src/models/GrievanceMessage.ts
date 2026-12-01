import mongoose, { Schema, type Model } from 'mongoose';
import { USER_ROLES, type UserRole } from './constants.js';

export const MESSAGE_KINDS = [
  'submission',
  'officer_request',
  'contractor_reply',
  'resolution',
  'reopen',
  'comment',
] as const;

export type MessageKind = (typeof MESSAGE_KINDS)[number];

export interface IGrievanceMessage {
  _id: mongoose.Types.ObjectId;
  grievanceId: mongoose.Types.ObjectId;
  senderId: mongoose.Types.ObjectId;
  senderRole: UserRole;
  kind: MessageKind;
  body: string;
  createdAt: Date;
}

const grievanceMessageSchema = new Schema<IGrievanceMessage>(
  {
    grievanceId: { type: Schema.Types.ObjectId, ref: 'Grievance', required: true, index: true },
    senderId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    senderRole: { type: String, enum: USER_ROLES, required: true },
    kind: { type: String, enum: MESSAGE_KINDS, required: true, default: 'comment' },
    body: { type: String, required: true, trim: true },
    createdAt: { type: Date, required: true },
  },
  { collection: 'grievanceMessages', versionKey: false },
);

grievanceMessageSchema.index({ grievanceId: 1, createdAt: 1 });

export const GrievanceMessageModel: Model<IGrievanceMessage> =
  (mongoose.models.GrievanceMessage as Model<IGrievanceMessage> | undefined) ??
  mongoose.model<IGrievanceMessage>('GrievanceMessage', grievanceMessageSchema);
