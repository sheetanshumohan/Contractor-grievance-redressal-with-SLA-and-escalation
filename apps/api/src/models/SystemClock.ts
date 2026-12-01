import mongoose, { Schema, type Model } from 'mongoose';

export type ClockMode = 'real' | 'fixed' | 'offset';

export interface ISystemClock {
  _id: string;
  mode: ClockMode;
  value: number | null;
  updatedAt: Date;
}

const systemClockSchema = new Schema<ISystemClock>(
  {
    _id: { type: String, required: true, default: 'singleton' },
    mode: {
      type: String,
      enum: ['real', 'fixed', 'offset'],
      required: true,
      default: 'real',
    },
    value: { type: Number, default: null },
    updatedAt: { type: Date, required: true },
  },
  {
    collection: 'systemClock',
    versionKey: false,
  },
);

export const SystemClockModel: Model<ISystemClock> =
  (mongoose.models.SystemClock as Model<ISystemClock> | undefined) ??
  mongoose.model<ISystemClock>('SystemClock', systemClockSchema);
