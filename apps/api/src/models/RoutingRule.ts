import mongoose, { Schema, type Model } from 'mongoose';
import { GRIEVANCE_CATEGORIES, type GrievanceCategory } from './constants.js';

export interface IRoutingRule {
  _id: mongoose.Types.ObjectId;
  packageId: mongoose.Types.ObjectId;
  category: GrievanceCategory;
  l1OfficerId: mongoose.Types.ObjectId;
  l2OfficerId: mongoose.Types.ObjectId;
  l3OfficerId: mongoose.Types.ObjectId;
  version: number;
  isActive: boolean;
  createdAt: Date;
}

const routingRuleSchema = new Schema<IRoutingRule>(
  {
    packageId: { type: Schema.Types.ObjectId, ref: 'Package', required: true },
    category: { type: String, enum: GRIEVANCE_CATEGORIES, required: true },
    l1OfficerId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    l2OfficerId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    l3OfficerId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    version: { type: Number, required: true, min: 1 },
    isActive: { type: Boolean, required: true, default: true },
    createdAt: { type: Date, required: true },
  },
  { collection: 'routingRules', versionKey: false },
);

routingRuleSchema.index({ packageId: 1, category: 1, version: 1 }, { unique: true });
routingRuleSchema.index({ packageId: 1, category: 1, isActive: 1 });

export const RoutingRuleModel: Model<IRoutingRule> =
  (mongoose.models.RoutingRule as Model<IRoutingRule> | undefined) ??
  mongoose.model<IRoutingRule>('RoutingRule', routingRuleSchema);
