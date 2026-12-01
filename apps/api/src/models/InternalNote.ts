import mongoose, { Schema, type Model } from 'mongoose';
import { USER_ROLES, type UserRole } from './constants.js';

export interface IInternalNote {
  _id: mongoose.Types.ObjectId;
  grievanceId: mongoose.Types.ObjectId;
  authorId: mongoose.Types.ObjectId;
  authorRole: UserRole;
  body: string;
  createdAt: Date;
}

const internalNoteSchema = new Schema<IInternalNote>(
  {
    grievanceId: { type: Schema.Types.ObjectId, ref: 'Grievance', required: true, index: true },
    authorId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    authorRole: { type: String, enum: USER_ROLES, required: true },
    body: { type: String, required: true, trim: true },
    createdAt: { type: Date, required: true },
  },
  { collection: 'internalNotes', versionKey: false },
);

internalNoteSchema.index({ grievanceId: 1, createdAt: 1 });

export const InternalNoteModel: Model<IInternalNote> =
  (mongoose.models.InternalNote as Model<IInternalNote> | undefined) ??
  mongoose.model<IInternalNote>('InternalNote', internalNoteSchema);
