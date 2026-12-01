import mongoose, { Schema, type Model } from 'mongoose';
import {
  GRIEVANCE_CATEGORIES,
  GRIEVANCE_STATUSES,
  type GrievanceCategory,
  type GrievanceStatus,
} from './constants.js';

export interface IAssignedOfficersSnapshot {
  l1: mongoose.Types.ObjectId;
  l2: mongoose.Types.ObjectId;
  l3: mongoose.Types.ObjectId;
}

export interface ISatisfactionRating {
  score: number;
  comment: string | null;
  ratedAt: Date;
}

export interface IGrievance {
  _id: mongoose.Types.ObjectId;
  number: string;
  companyId: mongoose.Types.ObjectId;
  packageId: mongoose.Types.ObjectId;
  createdBy: mongoose.Types.ObjectId;
  category: GrievanceCategory;
  subject: string;
  description: string;
  amount: number | null;
  reference: string | null;
  linkedGrievanceId: mongoose.Types.ObjectId | null;
  status: GrievanceStatus;
  currentLevel: 1 | 2 | 3;
  assignedOfficers: IAssignedOfficersSnapshot;
  ackDeadline: Date;
  acknowledgedAt: Date | null;
  originalDeadline: Date;
  currentDeadline: Date;
  pausedAt: Date | null;
  totalPausedWorkingDays: number;
  reopenCount: number;
  resolvedAt: Date | null;
  closedAt: Date | null;
  breached: boolean;
  satisfactionRating: ISatisfactionRating | null;
  createdAt: Date;
  updatedAt: Date;
}

const assignedOfficersSchema = new Schema<IAssignedOfficersSnapshot>(
  {
    l1: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    l2: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    l3: { type: Schema.Types.ObjectId, ref: 'User', required: true },
  },
  { _id: false },
);

const satisfactionRatingSchema = new Schema<ISatisfactionRating>(
  {
    score: { type: Number, required: true, min: 1, max: 5 },
    comment: { type: String, default: null, trim: true },
    ratedAt: { type: Date, required: true },
  },
  { _id: false },
);

const grievanceSchema = new Schema<IGrievance>(
  {
    number: { type: String, required: true, unique: true, trim: true },
    companyId: { type: Schema.Types.ObjectId, ref: 'Company', required: true, index: true },
    packageId: { type: Schema.Types.ObjectId, ref: 'Package', required: true, index: true },
    createdBy: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    category: { type: String, enum: GRIEVANCE_CATEGORIES, required: true, index: true },
    subject: { type: String, required: true, trim: true },
    description: { type: String, required: true, trim: true },
    amount: { type: Number, default: null },
    reference: { type: String, default: null, trim: true },
    linkedGrievanceId: { type: Schema.Types.ObjectId, ref: 'Grievance', default: null },
    status: { type: String, enum: GRIEVANCE_STATUSES, required: true, index: true },
    currentLevel: { type: Number, enum: [1, 2, 3], required: true, default: 1, index: true },
    assignedOfficers: { type: assignedOfficersSchema, required: true },
    ackDeadline: { type: Date, required: true },
    acknowledgedAt: { type: Date, default: null },
    originalDeadline: { type: Date, required: true },
    currentDeadline: { type: Date, required: true, index: true },
    pausedAt: { type: Date, default: null },
    totalPausedWorkingDays: { type: Number, required: true, default: 0 },
    reopenCount: { type: Number, required: true, default: 0 },
    resolvedAt: { type: Date, default: null },
    closedAt: { type: Date, default: null },
    breached: { type: Boolean, required: true, default: false, index: true },
    satisfactionRating: { type: satisfactionRatingSchema, default: null },
    createdAt: { type: Date, required: true },
    updatedAt: { type: Date, required: true },
  },
  { collection: 'grievances', versionKey: false },
);

grievanceSchema.index({ companyId: 1, packageId: 1, category: 1, createdAt: -1 });
grievanceSchema.index({ status: 1, currentLevel: 1, currentDeadline: 1 });

export const GrievanceModel: Model<IGrievance> =
  (mongoose.models.Grievance as Model<IGrievance> | undefined) ??
  mongoose.model<IGrievance>('Grievance', grievanceSchema);
