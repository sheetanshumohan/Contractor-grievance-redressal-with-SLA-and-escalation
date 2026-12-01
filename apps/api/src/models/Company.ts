import mongoose, { Schema, type Model } from 'mongoose';

export interface ICompany {
  _id: mongoose.Types.ObjectId;
  code: string;
  name: string;
  createdAt: Date;
}

const companySchema = new Schema<ICompany>(
  {
    code: { type: String, required: true, unique: true, trim: true, uppercase: true },
    name: { type: String, required: true, trim: true },
    createdAt: { type: Date, required: true },
  },
  { collection: 'companies', versionKey: false },
);

export const CompanyModel: Model<ICompany> =
  (mongoose.models.Company as Model<ICompany> | undefined) ??
  mongoose.model<ICompany>('Company', companySchema);
