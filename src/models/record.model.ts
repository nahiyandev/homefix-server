import mongoose, { type Document, type Model, Schema } from "mongoose";

export const RECORD_CATEGORIES = [
  "Report",
  "Prescription",
  "Test Result",
  "Other",
] as const;
export type RecordCategory = (typeof RECORD_CATEGORIES)[number];

export interface IMedicalRecord extends Document {
  Customer: mongoose.Types.ObjectId;
  title: string;
  category: RecordCategory;
  fileUrl: string;
  fileName: string;
  mimeType: string;
  fileSize: number;
  notes?: string;
  createdAt: Date;
}

const medicalRecordSchema = new Schema<IMedicalRecord>(
  {
    Customer: {
      type: Schema.Types.ObjectId,
      ref: "User",
      required: [true, "Customer is required"],
    },
    title: {
      type: String,
      required: [true, "Record title is required"],
      trim: true,
    },
    category: {
      type: String,
      enum: RECORD_CATEGORIES,
      default: "Report",
    },
    fileUrl: {
      type: String,
      required: [true, "File URL is required"],
      trim: true,
    },
    fileName: {
      type: String,
      required: [true, "File name is required"],
      trim: true,
    },
    mimeType: {
      type: String,
      required: [true, "MIME type is required"],
      trim: true,
    },
    fileSize: {
      type: Number,
      required: true,
      min: 1,
    },
    notes: {
      type: String,
      trim: true,
      default: undefined,
    },
    createdAt: {
      type: Date,
      default: Date.now,
    },
  },
  {
    versionKey: false,
    toJSON: {
      transform: (_doc, ret: Record<string, unknown>) => {
        ret.id = String(ret._id);
        delete ret._id;
        return ret;
      },
    },
  }
);

medicalRecordSchema.index({ Customer: 1, createdAt: -1 });

export const MedicalRecord: Model<IMedicalRecord> =
  (mongoose.models.MedicalRecord as Model<IMedicalRecord> | undefined) ||
  mongoose.model<IMedicalRecord>("MedicalRecord", medicalRecordSchema);
