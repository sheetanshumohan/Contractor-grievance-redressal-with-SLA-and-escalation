import mongoose, { Schema, type Model } from 'mongoose';

export interface IPackage {
  _id: mongoose.Types.ObjectId;
  code: string;
  name: string;
  description: string;
  createdAt: Date;
}

const packageSchema = new Schema<IPackage>(
  {
    code: { type: String, required: true, unique: true, trim: true, uppercase: true },
    name: { type: String, required: true, trim: true },
    description: { type: String, default: '' },
    createdAt: { type: Date, required: true },
  },
  { collection: 'packages', versionKey: false },
);

export const PackageModel: Model<IPackage> =
  (mongoose.models.Package as Model<IPackage> | undefined) ??
  mongoose.model<IPackage>('Package', packageSchema);
