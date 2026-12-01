import mongoose, { Schema, type Model } from 'mongoose';
import { ATTACHMENT_VISIBILITIES, type AttachmentVisibility } from './constants.js';

export interface IAttachment {
  _id: mongoose.Types.ObjectId;
  grievanceId: mongoose.Types.ObjectId;
  uploadedBy: mongoose.Types.ObjectId;
  visibility: AttachmentVisibility;
  filename: string;
  mimeType: string;
  sizeBytes: number;
  contentBase64: string;
  createdAt: Date;
}

const attachmentSchema = new Schema<IAttachment>(
  {
    grievanceId: { type: Schema.Types.ObjectId, ref: 'Grievance', required: true, index: true },
    uploadedBy: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    visibility: { type: String, enum: ATTACHMENT_VISIBILITIES, required: true, index: true },
    filename: { type: String, required: true, trim: true },
    mimeType: { type: String, required: true, trim: true },
    sizeBytes: { type: Number, required: true, min: 0 },
    contentBase64: { type: String, required: true },
    createdAt: { type: Date, required: true },
  },
  { collection: 'attachments', versionKey: false },
);

attachmentSchema.index({ grievanceId: 1, visibility: 1, createdAt: 1 });

export const AttachmentModel: Model<IAttachment> =
  (mongoose.models.Attachment as Model<IAttachment> | undefined) ??
  mongoose.model<IAttachment>('Attachment', attachmentSchema);
