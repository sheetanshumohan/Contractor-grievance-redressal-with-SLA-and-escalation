import mongoose, { Schema, type Model } from 'mongoose';
import { AppError } from '../middleware/errorHandler.js';

export interface IAuditLog {
  _id: mongoose.Types.ObjectId;
  seq: number;
  prevHash: string;
  hash: string;
  entityType: string;
  entityId: string;
  actorId: mongoose.Types.ObjectId | null;
  actorName: string;
  actorRole: string;
  action: string;
  field: string;
  oldValue: unknown;
  newValue: unknown;
  isInternal: boolean;
  occurredAt: Date;
}

const auditLogSchema = new Schema<IAuditLog>(
  {
    seq: { type: Number, required: true, unique: true },
    prevHash: { type: String, required: true },
    hash: { type: String, required: true },
    entityType: { type: String, required: true, index: true },
    entityId: { type: String, required: true, index: true },
    actorId: { type: Schema.Types.ObjectId, ref: 'User', default: null },
    actorName: { type: String, required: true },
    actorRole: { type: String, required: true },
    action: { type: String, required: true },
    field: { type: String, required: true },
    oldValue: { type: Schema.Types.Mixed, default: null },
    newValue: { type: Schema.Types.Mixed, default: null },
    isInternal: { type: Boolean, required: true, default: false },
    occurredAt: { type: Date, required: true, index: true },
  },
  { collection: 'auditLog', versionKey: false },
);

auditLogSchema.index({ entityType: 1, entityId: 1, occurredAt: 1 });

function rejectMutation(): never {
  throw new AppError(403, 'AUDIT_LOG_IMMUTABLE', 'Audit log is append-only');
}

for (const hook of [
  'updateOne',
  'updateMany',
  'findOneAndUpdate',
  'replaceOne',
  'findOneAndReplace',
  'deleteOne',
  'deleteMany',
  'findOneAndDelete',
] as const) {
  auditLogSchema.pre(hook, function () {
    rejectMutation();
  });
}

export const AuditLogModel: Model<IAuditLog> =
  (mongoose.models.AuditLog as Model<IAuditLog> | undefined) ??
  mongoose.model<IAuditLog>('AuditLog', auditLogSchema);
