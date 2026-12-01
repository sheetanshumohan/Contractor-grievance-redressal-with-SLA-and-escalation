import mongoose, { Schema, type Model } from 'mongoose';

export interface IHoliday {
  _id: mongoose.Types.ObjectId;
  date: string; // YYYY-MM-DD in IST
  name: string;
  year: number;
  createdAt: Date;
}

const holidaySchema = new Schema<IHoliday>(
  {
    date: { type: String, required: true, unique: true, match: /^\d{4}-\d{2}-\d{2}$/ },
    name: { type: String, required: true, trim: true },
    year: { type: Number, required: true, index: true },
    createdAt: { type: Date, required: true },
  },
  { collection: 'holidays', versionKey: false },
);

export const HolidayModel: Model<IHoliday> =
  (mongoose.models.Holiday as Model<IHoliday> | undefined) ??
  mongoose.model<IHoliday>('Holiday', holidaySchema);
