import mongoose, { type Document, type Model, Schema } from "mongoose";

export interface ISiteSettings extends Document {
  key: string;
  officeAddress?: string;
  officePhone?: string;
  officeEmail?: string;
  bkashNumber?: string;
  nagadNumber?: string;
  updatedAt: Date;
}

const siteSettingsSchema = new Schema<ISiteSettings>(
  {
    key: {
      type: String,
      required: true,
      unique: true,
      default: "default",
    },
    officeAddress: {
      type: String,
      trim: true,
      default: undefined,
    },
    officePhone: {
      type: String,
      trim: true,
      default: undefined,
    },
    officeEmail: {
      type: String,
      trim: true,
      default: undefined,
    },
    bkashNumber: {
      type: String,
      trim: true,
      default: undefined,
    },
    nagadNumber: {
      type: String,
      trim: true,
      default: undefined,
    },
    updatedAt: {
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

export const SiteSettings: Model<ISiteSettings> =
  (mongoose.models.SiteSettings as Model<ISiteSettings> | undefined) ||
  mongoose.model<ISiteSettings>("SiteSettings", siteSettingsSchema);
