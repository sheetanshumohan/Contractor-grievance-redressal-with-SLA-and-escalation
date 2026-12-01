import mongoose, { Schema, type Model } from 'mongoose';

export interface IEscalation {
  _id: mongoose.Types.ObjectId;
  grievanceId: mongoose.Types.ObjectId;
  fromLevel: 1 | 2 | 3;
  toLevel: 2 | 3 | null;
  fromOfficerId: mongoose.Types.ObjectId;
  toOfficerId: mongoose.Types.ObjectId | null;
  reason: 'ack_overdue' | 'resolve_overdue';
  previousDeadline: Date;
  newDeadline: Date | null;
  escalatedAt: Date;
}

const escalationSchema = new Schema<IEscalation>(
  {
    grievanceId: { type: Schema.Types.ObjectId, ref: 'Grievance', required: true },
    fromLevel: { type: Number, enum: [1, 2, 3], required: true },
    toLevel: { type: Number, enum: [2, 3, null], default: null },
    fromOfficerId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    toOfficerId: { type: Schema.Types.ObjectId, ref: 'User', default: null },
    reason: { type: String, enum: ['ack_overdue', 'resolve_overdue'], required: true },
    previousDeadline: { type: Date, required: true },
    newDeadline: { type: Date, default: null },
    escalatedAt: { type: Date, required: true },
  },
  { collection: 'escalations', versionKey: false },
);

// Guarantees at most one escalation per level per grievance across concurrent replicas
escalationSchema.index({ grievanceId: 1, fromLevel: 1 }, { unique: true });

export const EscalationModel: Model<IEscalation> =
  (mongoose.models.Escalation as Model<IEscalation> | undefined) ??
  mongoose.model<IEscalation>('Escalation', escalationSchema);
