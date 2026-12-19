import mongoose, { type Document, type Model, Schema } from "mongoose";

export interface IAdvisorItem {
  name: string;
  title: string;
  imageUrl?: string;
}

export interface ISiteSettings extends Document {
  key: string;
  officeAddress?: string;
  officePhone?: string;
  supportPhone?: string;
  officeEmail?: string;
  bkashNumber?: string;
  nagadNumber?: string;
  rocketNumber?: string;
  xUrl?: string;
  facebookUrl?: string;
  linkedinUrl?: string;
  youtubeUrl?: string;
  advisors?: IAdvisorItem[];
  partnerCenters?: string[];
  updatedAt: Date;
}

const advisorSchema = new Schema<IAdvisorItem>(
  {
    name: { type: String, required: true, trim: true },
    title: { type: String, required: true, trim: true },
    imageUrl: { type: String, trim: true, default: undefined },
  },
  { _id: false }
);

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
    supportPhone: {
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
    rocketNumber: {
      type: String,
      trim: true,
      default: undefined,
    },
    xUrl: {
      type: String,
      trim: true,
      default: undefined,
    },
    facebookUrl: {
      type: String,
      trim: true,
      default: undefined,
    },
    linkedinUrl: {
      type: String,
      trim: true,
      default: undefined,
    },
    youtubeUrl: {
      type: String,
      trim: true,
      default: undefined,
    },
    advisors: {
      type: [advisorSchema],
      default: [],
    },
    partnerCenters: {
      type: [String],
      default: [],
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
