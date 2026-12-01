import mongoose, { Schema, type ClientSession, type Model } from 'mongoose';

export interface ICounter {
  _id: string;
  seq: number;
}

const counterSchema = new Schema<ICounter>(
  {
    _id: { type: String, required: true },
    seq: { type: Number, required: true, default: 0 },
  },
  { collection: 'counters', versionKey: false },
);

export const CounterModel: Model<ICounter> =
  (mongoose.models.Counter as Model<ICounter> | undefined) ??
  mongoose.model<ICounter>('Counter', counterSchema);

export async function nextGrievanceNumber(year: number, session?: ClientSession): Promise<string> {
  const doc = await CounterModel.findOneAndUpdate(
    { _id: `grievance-${year}` },
    { $inc: { seq: 1 } },
    { upsert: true, new: true, session },
  );
  const seqStr = String(doc.seq).padStart(4, '0');
  return `GRV-${year}-${seqStr}`;
}
